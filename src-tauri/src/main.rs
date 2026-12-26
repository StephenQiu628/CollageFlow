#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{io::Write, path::PathBuf, sync::Mutex};
use tauri::{
    ipc::{InvokeBody, Request},
    webview::NewWindowResponse,
    State, WebviewWindow, WebviewWindowBuilder,
};
use tempfile::NamedTempFile;

// Only the system picker may supply a path. An incomplete save never replaces
// an earlier revision. There is only one editor window and one active export.
struct Save {
    file: NamedTempFile,
    path: PathBuf,
    remaining: u64,
}

impl Save {
    fn new(path: PathBuf, remaining: u64) -> Result<Self, String> {
        let folder = path.parent().ok_or("请选择保存位置")?;
        let file =
            NamedTempFile::new_in(folder).map_err(|_| "无法写入所选目录，请检查权限和空间")?;
        Ok(Self {
            file,
            path,
            remaining,
        })
    }

    fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.is_empty() || bytes.len() > 1024 * 1024 || bytes.len() as u64 > self.remaining {
            return Err("文件分块大小不正确".into());
        }
        self.file
            .write_all(bytes)
            .map_err(|_| "写入失败，请检查磁盘空间")?;
        self.remaining -= bytes.len() as u64;
        Ok(())
    }

    fn publish(self) -> Result<(), String> {
        if self.remaining != 0 {
            return Err("文件接收不完整，请重试".into());
        }
        self.file
            .as_file()
            .sync_all()
            .map_err(|_| "保存失败，请检查磁盘空间")?;
        self.file
            .persist(self.path)
            .map_err(|_| "无法保存文件，请检查权限或文件是否已被占用")?;
        Ok(())
    }
}

type Pending = Mutex<Option<Save>>;

fn extension(name: &str) -> Result<&str, String> {
    let ext = name.rsplit_once('.').map(|x| x.1).unwrap_or("");
    if name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
        || !matches!(
            ext,
            "collageflow" | "tif" | "png" | "jpg" | "webp" | "svg" | "pdf"
        )
    {
        return Err("文件名或类型无效".into());
    }
    Ok(ext)
}

#[tauri::command]
async fn begin_save(
    window: WebviewWindow,
    state: State<'_, Pending>,
    name: String,
    size: u64,
) -> Result<bool, String> {
    let ext = extension(&name)?;
    let selection = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("保存 CollageFlow 文件")
        .set_file_name(&name)
        .add_filter(ext.to_uppercase(), &[ext])
        .save_file()
        .await;
    let Some(file) = selection else {
        return Ok(false);
    };
    let path = file.path().to_owned();
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case(ext))
    {
        return Err(format!("请使用 .{ext} 扩展名保存"));
    }
    *state.lock().map_err(|_| "请重新打开应用")? = Some(Save::new(path, size)?);
    Ok(true)
}

#[tauri::command]
fn save_part(request: Request<'_>, state: State<'_, Pending>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("无法读取文件数据".into());
    };
    state
        .lock()
        .map_err(|_| "请重新打开应用")?
        .as_mut()
        .ok_or("未选择保存位置")?
        .append(bytes)
}

#[tauri::command]
async fn end_save(state: State<'_, Pending>, commit: bool) -> Result<(), String> {
    let save = state.lock().map_err(|_| "请重新打开应用")?.take();
    if commit {
        save.ok_or("未选择保存位置")?.publish()?;
    }
    Ok(())
}

// WKWebView returns PNG when asked for WebP. Only this fallback re-encodes
// the already rendered pixels. Windows uses its built-in Canvas WebP encoder.
#[cfg(target_os = "macos")]
#[tauri::command]
async fn encode_webp(request: Request<'_>) -> Result<tauri::ipc::Response, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("没有图像数据".into());
    };
    let (quality, png) = bytes.split_first().ok_or("没有图像数据")?;
    let mut reader = png::Decoder::new(std::io::Cursor::new(png))
        .read_info()
        .map_err(|_| "无法读取画布图像")?;
    let info = reader.info();
    if *quality > 100
        || info.width > 16383
        || info.height > 16383
        || info.width as u64 * info.height as u64 > 96 * 1024 * 1024
        || info.bit_depth != png::BitDepth::Eight
    {
        return Err("WebP 参数不受支持，请改用 PNG".into());
    }
    let len = reader.output_buffer_size().ok_or("画布过大")?;
    let mut buf = vec![0; len];
    let frame = reader
        .next_frame(&mut buf)
        .map_err(|_| "无法解码画布图像")?;
    let encoder = match frame.color_type {
        png::ColorType::Rgb => webp::Encoder::from_rgb(&buf, frame.width, frame.height),
        png::ColorType::Rgba => webp::Encoder::from_rgba(&buf, frame.width, frame.height),
        _ => return Err("无法转换该色彩模式，请改用 PNG".into()),
    };
    let out = encoder
        .encode_simple(false, *quality as f32)
        .map_err(|_| "WebP 编码失败，请降低输出尺寸")?;
    Ok(tauri::ipc::Response::new(out.to_vec()))
}

fn main() {
    let builder = tauri::Builder::default().manage(Pending::default());
    #[cfg(target_os = "macos")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        begin_save,
        save_part,
        end_save,
        encode_webp
    ]);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.invoke_handler(tauri::generate_handler![begin_save, save_part, end_save]);
    builder
        .setup(|app| {
            let config = &app.config().app.windows[0];
            WebviewWindowBuilder::from_config(app, config)?
                .on_navigation(|url| {
                    matches!(
                        (url.scheme(), url.host_str()),
                        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                    )
                })
                .on_new_window(|url, _| {
                    // Journal guides belong in the default browser, outside the editor.
                    if url.scheme() == "https"
                        && matches!(
                            url.host_str(),
                            Some(
                                "advanced.onlinelibrary.wiley.com"
                                    | "authors.wiley.com"
                                    | "onlinelibrary.wiley.com"
                                    | "researcher-resources.acs.org"
                                    | "pubs.acs.org"
                                    | "research-figure-guide.nature.com"
                                    | "www.nature.com"
                                    | "www.sciencedirect.com"
                                    | "www.elsevier.com"
                            )
                        )
                    {
                        let _ = open::that_detached(url.as_str());
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("无法启动 CollageFlow");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn replace_only_after_complete_transfer() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("组图.png");
        fs::write(&path, b"old").unwrap();
        let mut draft = Save::new(path.clone(), 4).unwrap();
        draft.append(&[20, 32]).unwrap();
        assert!(draft.append(&[1, 2, 3]).is_err());
        assert!(draft.publish().is_err());
        assert_eq!(fs::read(&path).unwrap(), b"old");
        let mut final_copy = Save::new(path.clone(), 4).unwrap();
        final_copy.append(&[0, 255]).unwrap();
        final_copy.append(&[128, 200]).unwrap();
        final_copy.publish().unwrap();
        assert_eq!(fs::read(&path).unwrap(), [0, 255, 128, 200]);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn picker_names_are_only_suggestions() {
        assert_eq!(extension("组图 (a).collageflow").unwrap(), "collageflow");
        assert_eq!(extension("图1.svg").unwrap(), "svg");
        assert_eq!(extension("图1.pdf").unwrap(), "pdf");
        assert!(extension("../test.png").is_err());
        assert!(extension("C:\\draft.png").is_err());
        assert!(extension("draft.png.exe").is_err());
    }
}
