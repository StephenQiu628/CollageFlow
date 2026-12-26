import { useEffect, useState } from 'react'
import { FolderInput, LoaderCircle, Save } from 'lucide-react'
import { useEditor } from '../state/editor.ts'
import { panels } from '../engine/panels.ts'
import { usage } from '../engine/document.ts'
import { downloadBlob } from '../engine/exportCanvas.ts'
import { originalBlob } from '../storage/assetStore.ts'
import { originalId } from '../storage/assetKeys.ts'
import { createProjectFile, readProjectFile } from '../storage/projectFile.ts'
import { importProject, useSession } from '../storage/projectStore.ts'
import { Dialog } from './Dialog.tsx'

function fileTitle() {
  const { library, status } = useSession.getState()
  if (status !== 'memory' && status !== 'conflict' && !/^未命名工程( \d+)?$/.test(library.current.name))
    return library.current.name
  const d = new Date()
  return 'CollageFlow-' + [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]
    .map(n => String(n).padStart(2, '0')).join('')
}

export function ProjectDialog({ file, close, done }: {
  file?: File; close: () => void; done: (message: string, loaded: boolean) => void
}) {
  const { doc, assets } = useEditor()
  const temporary = useSession(s => s.status === 'memory' || s.status === 'conflict')
  const [data, setData] = useState<Awaited<ReturnType<typeof readProjectFile>>>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [name, setName] = useState(fileTitle)
  const [usedOnly, setUsedOnly] = useState(false)
  const counts = usage(doc)
  const used = doc.poolAssetIds.filter(id => counts[id])
  const unused = doc.poolAssetIds.length - used.length
  const limited = usedOnly && !!used.length && !!unused
  const included = limited ? used : doc.poolAssetIds
  const title = name.trim().replace(/\.collageflow$/i, '').replace(/[\\/:*?"<>|]/g, '-').trim()
  useEffect(() => {
    if (!file) return
    let alive = true
    const timer = setTimeout(() => {
      void readProjectFile(file).then(result => {
        if (alive) setData(result)
      }).catch(e => { if (alive) setError(e instanceof Error ? e.message : '工程无法读取') })
    }, 0)
    return () => { alive = false; clearTimeout(timer) }
  }, [file])

  const submit = async () => {
    if (progress || (file ? !data : !title)) return
    setError('')
    try {
      if (data) {
        setProgress('正在恢复排版…')
        await importProject(data.doc, data.files, i => setProgress('恢复 ' + i + ' / ' + data.files.length),
          file!.name, data.choices)
        done(temporary ? '已临时打开工程，可撤销' : '已另存为本机工程「' + useSession.getState().library.current.name + '」', true)
      } else {
        let n = 0
        setProgress('正在整理原图…')
        const copy = limited ? { ...doc, poolAssetIds: included } : doc
        const originals = new Map<string, Blob>()
        const blob = await createProjectFile(copy, assets, async id => {
          setProgress('保存 ' + (++n) + ' / ' + included.length)
          const key = originalId(id)
          const source = originals.get(key) ?? await originalBlob(id)
          originals.set(key, source)
          return source
        })
        if (!await downloadBlob(blob, title + '.collageflow')) {
          setProgress('')
          return
        }
        done(limited ? '已保存画布和 ' + used.length + ' 个已用原件，本机素材池保持不变' : '已生成可重新编辑的工程副本', false)
      }
    } catch (e) {
      setProgress('')
      setError(e instanceof Error && e.name !== 'QuotaExceededError' ? e.message : '空间可能不足，请检查本机存储后重试')
    }
  }

  return <Dialog title={file ? '打开工程' : '保存工程副本'} close={close} busy={!!progress}>
    <div className="project-dialog">
      {file ? <>
        <strong className="block truncate" title={file.name}>{file.name}</strong>
        {data ? <>
          <p>{data.doc.settings.rowCounts ? '按行等高' : data.doc.columns.length + ' 栏'} · {panels(data.doc).length} 张子图 · {data.files.length} 个素材</p>
          <p>{temporary ? '此窗口只能临时打开，修改不会自动保存。' :
            '将作为新工程打开，当前工程仍保留在本机列表中。切换或关闭前可撤销导入。'}</p>
        </> : !error && <p role="status">正在校验工程与原图…</p>}
      </> : <>
        <label className="project-name">
          <input aria-label="工程文件名" value={name} disabled={!!progress} maxLength={92}
            onFocus={e => e.target.select()} onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit() }}/>
          <span>.collageflow</span>
        </label>
        {!!used.length && !!unused && <label className="archive-filter">
          <input type="checkbox" disabled={!!progress} checked={limited}
            onChange={e => setUsedOnly(e.currentTarget.checked)}/>仅包含画布已用素材
        </label>}
        <p aria-live="polite">副本包含排版和 {included.length} 个完整原文件。
          {limited ? '已排除 ' + unused + ' 个未用素材，本机素材池保持不变。' :
            unused ? '其中 ' + unused + ' 个未用于当前画布。' : ''}
          {included.length > 0 && '裁切外的图像内容也会保留。'}
          {included.some(id => assets[id]?.pdf || assets[id]?.tiff) && 'PDF / TIFF 会保存原文件中的全部页面。'}
        </p>
      </>}
      {error && <p role="alert" className="export-error">{error}。当前工程未更改。</p>}
      <div className="dialog-foot flex items-center justify-end gap-2">
        <button className="btn" onClick={close} disabled={!!progress}>取消</button>
        <button className="btn primary" onClick={submit} disabled={!!progress || (file ? !data : !title)}>
          {progress ? <><LoaderCircle className="spin"/>{progress}</> : file ?
            <><FolderInput/>打开此工程</> : <><Save/>下载副本</>}
        </button>
      </div>
    </div>
  </Dialog>
}
