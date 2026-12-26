# CollageFlow · Multi-panel figures for research papers

[简体中文](README.md) · English

Two plots can start with 8 pt labels and end up with different-sized text when you scale them to fit a manuscript. **CollageFlow calculates the size of editable SVG text at the final printed width of the whole figure.** Change the column widths or crop a panel and it recalculates the text size.

Arrange plots, micrographs and sample photos together. Drag panels to reorder them and the automatic labels follow. When switching journals, compare the proposed layout with your current one before applying changes. Images and processing stay on your computer. You can work offline.

![The CollageFlow editor with six mathematical examples, automatic panel labels and a magnified inset](docs/preview.png)

**Try the built-in example.** [Download the standalone HTML file](https://github.com/StephenQiu628/CollageFlow/releases/latest/download/index.html) and open it in Chrome. The interface is in Simplified Chinese. In an empty project, click **SVG 论文示例** (paper example). Open **SVG 文字** (SVG text), change 8 pt to 10 pt, then click **校对** (proof) to inspect the axes and legends. The three PNG field maps and three SVG plots use mathematical functions for demonstration.

## New in 1.1

- **Mix row lengths.** Under **排版 → 按行等高**, enter `1+3` for a full-width panel over a row of three, or try `2+3+4`. Each row takes one to six groups. A split counts as one group. The last count repeats for any remaining panels. With exactly five unsplit panels, **左 1 右 4** stacks two pairs beside the first panel. Interior seams can differ with the source aspect ratios.
- **Keep scientific notation legible.** Under **SVG 文字 → 层级**, the default matches body text while retaining relative script sizes. The proportional option scales around the most common size, preserving title and legend hierarchy. The last option forces all text to the same size, including scripts, as in 1.0. Review complex formulas at high zoom.
- **Measure directly on the original.** In **标注 → 显微标尺**, trace the instrument bar, zoom in and drag or nudge the endpoints. Enter its known length, unit and desired bar length. Use a reliable reference.
- **Review on smaller screens.** Dialog actions stay accessible. Drag a magnified proof to pan. The status bar shows physical size and output pixel dimensions.

## Choose a download

| Edition | Getting started |
| --- | --- |
| [Standalone HTML](https://github.com/StephenQiu628/CollageFlow/releases/latest/download/index.html) | Save the single file and open it in Chrome. No app installation needed. |
| [macOS universal DMG](https://github.com/StephenQiu628/CollageFlow/releases/latest/download/CollageFlow-1.1.0-macOS-universal.dmg) | For Apple silicon and Intel Macs with macOS 14 or later. Drag CollageFlow into Applications and launch it from there. This build has an ad hoc signature and has not been notarized by Apple. |
| [Windows x64 portable EXE](https://github.com/StephenQiu628/CollageFlow/releases/latest/download/CollageFlow-1.1.0-Windows-x64.exe) | Run the executable directly. Requires the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The executable is unsigned, so Windows may show an unknown publisher warning. The file structure and dependencies have been checked. This build still needs testing on Windows. |

**Switching editions or computers.** Each edition keeps its own autosaved project. Choose **保存副本** (save a copy) in the original editor, then **打开工程** (open project) in the new one and select the `.collageflow` file. Desktop editions use the system save dialog for projects and images.

## Prepare your first figure

1. **Import.** Drag PNG, JPEG, WebP or SVG files into **素材池** (asset library) on the left. You can also choose a folder or paste images. Preserve text objects when exporting SVGs from your plotting software.
2. **Arrange.** Drag images to the canvas and follow the blue insertion line. Alternatively, click **一键论文排版** (paper layout) to create a white grid with square corners and external labels. An empty canvas uses all files in library order. An existing layout uses only the panels already on the canvas.
3. **Set the final width.** Open **期刊排版** (journal layout). On small screens, use **排版 → 论文排版 → 期刊排版与评分**. Select a publisher, journal, width and artwork type. Compare **当前排版** (current layout) with **适配方案** (proposal). Click the preview to enlarge it. Choose **保留现有栏宽和分组** to preserve your column widths and groups.
4. **Check the text.** Set the font and point size under **SVG 文字**. Use **子图编号** (panel labels) to set numbering order, style and position. Add arrows, text or calibrated scale bars under **标注** (annotations).
5. **Save and export.** Save a `.collageflow` copy for future edits. Open **导出高清大图 → 校对成图** (export → proof), click any area to inspect it at 100%, then click **下载图片** to save the finished SVG, PNG, TIFF, JPG or WebP.

## Arrange panels and insets

| Task | Controls |
| --- | --- |
| Align rows or vary column widths | **网格对齐** (grid) keeps panel proportions in equal-width columns. **自由分栏** (free columns) lets you drag dividers. Double-click to equalize widths. Choose one to six columns. |
| Put two images in one slot | Select the first panel. Click **上下拆分** (stack) or **左右拆分** (side by side), then choose the second image from the library or disk. The pair moves together. The internal vertical divider is adjustable. |
| Reduce white space below short columns | In free columns, **一键齐底** adjusts nonempty column widths to align the bottom edges. Automatic widths have a 10% minimum and manual widths a 12% minimum. The editor warns if it cannot align the columns within those limits. |
| Reframe a panel | Drag its bottom edge to change the frame proportions. Double-click the edge to reset. Double-click the image, drag to pan and scroll to zoom. Press Esc or Enter to exit. Check axes, error bars and scale bars after cropping. |
| Magnify a region | Choose **局部放大** (linked close-up). Move the source box, drag the inset into position and resize from its bottom right. Set magnification and optionally show the source box and connecting line. |
| Add a separate photo | Choose **插入小图** (insert inset). **寻找空白** looks for space away from plot marks, text, annotations and other insets. Try **缩小再找** to shrink the inset and search again. Inspect the result for obscured data. |
| Revise a single panel | **替换图片** or **替换主图** replaces the main image. Keep the frame or show the complete replacement. **替换小图** replaces an independent inset. Recheck annotations and inset crops. Replacing a main image resets its SVG adjustments and scale bar. |

The same file can appear more than once. Thumbnail badges show usage counts. Click **+** to append an image to the shortest column or **自动分配** to place unused assets. Removing a panel keeps its source in the library. Removing half a split keeps its partner. The **清空工程** dialog also offers an option to clear only the canvas.

## Keep type and labels consistent

**Choose the final figure width first.** The default reference is 180 mm at 300 ppi. Insert the exported figure at the chosen width in your manuscript. Rescaling it there will also resize its text. Different fonts can look different at the same point size.

- **Keep SVG text editable.** For Matplotlib, set `plt.rcParams["svg.fonttype"] = "none"` before saving the SVG. Importing the first SVG with editable text enables 8 pt text by default. Keep the original fonts or choose Arial, Helvetica or Times New Roman. CollageFlow leaves the original files intact. Text converted to paths or baked into a bitmap cannot be resized independently.
- **Review exceptions.** Main panels and independent insets can keep their original typography. Under **SVG 文字**, click an entry under **字号例外** to locate it or reset all listed exceptions in one undoable step. Linked close-ups compensate for magnification by default. Enable **文字随图放大** to magnify their text as well.
- **Check for overlap.** For supported Matplotlib plots, try automatic spacing. Click a warning to locate a possible overlap or overflow, then use **微调 SVG 文字** to move text or add margins. Detection estimates text bounds in main panels. Review complex transforms, symbols, embedded images and font substitutions visually. You can sync the font and size to manual annotations and scale bars. Long annotations may shrink to fit, so check the warnings and add line breaks where needed.
- **Set panel labels separately.** Choose a sequence (`a`, `A`, `1`, `i`, `I`), a style (`a`, `(a)`, `[a]`, `a.`, `a)`), a starting value and row or column order. Manual labels take a position in the sequence. Skipped panels leave no gap. Drag a label to fine-tune its position or double-click to reset. Use external labels to avoid covering data. The default style is bold 9 pt `(a)`.

## Annotate images and calibrate scale bars

In **标注**, choose a line, single- or double-headed arrow, circle, ellipse, rectangle or text. Click to place or drag to draw. Move endpoints and adjust stroke width, color and line pattern. Double-click text to edit multiple lines. **上下标与单位** provides Unicode superscripts, subscripts and common units.

**随子图** anchors a mark to a panel frame when you start drawing inside it. Check the target after panning, rotating or cropping the image. Starting in a margin anchors the mark to the canvas. Use **整张画布** for arrows between panels and recheck the endpoints after rearranging. **选择标注** lets you select covered marks. Change **归属** to move a mark to another panel or the canvas. Layer order is local to each group, with canvas marks above panel marks.

**标尺** (scale bar) requires a calibrated raster main image with square pixels. Enter a known distance in original pixels, its physical length and the desired bar length in nm, μm, mm or cm. For example, if 100 source pixels represent 20 μm, a 10 μm bar spans 50 source pixels. Export ppi cannot establish the physical scale.

The horizontal bar follows the image zoom. Drag it to a clear area of the main panel, away from insets. If it does not fit, check the calibration and layout. Recalibrate after replacing the image.

## Journal presets and layout score

Choose from 21 journals, general Wiley or Elsevier guidance, or custom settings. Open **参数依据** to see the sources and manual checks. Presets combine journal instructions, publisher guidance and software defaults. Check the current instructions for your article type and any requirements from your editor.

| Publisher | Journals |
| --- | --- |
| ACS | Macromolecules, ACS Applied Polymer Materials, ACS Macro Letters, ACS Applied Materials & Interfaces, Biomacromolecules, ACS Polymers Au |
| Wiley | Journal of Polymer Science, Macromolecular Rapid Communications, Macromolecular Materials and Engineering, Macromolecular Chemistry and Physics, Macromolecular Bioscience, Advanced Materials, Advanced Functional Materials |
| Nature | Polymer Journal, Nature Communications, Nature (main-figure proofing) |
| Elsevier | Polymer, European Polymer Journal, Polymer Degradation and Stability, Carbohydrate Polymers, Composites Science and Technology |

The editor compares the current arrangement with grids of up to six columns. It considers figure height, crowded text, empty cells and changes to the original arrangement. Splits, crops, insets and individual exceptions are retained. You can fix the column count, keep existing groups or disable text and label changes. Applying the proposal takes one undo step.

**Reading the score.** The editor divides points earned by the maximum for applicable checks and rounds the percentage. The weights are figure dimensions (20), file and resolution (15), source detail (20), SVG type size (15), panel labels (15), manual annotations (10) and panel layout and text (15). The score covers measurable layout properties only. It cannot assess research quality, guarantee compliance or predict acceptance.

- **Confirm the artwork type.** A PNG or JPEG can contain line art. In mixed figures the editor estimates raster components as photographs. Check rasterized lines separately.
- **Inspect low-resolution warnings.** Click **查看明细** (details), then a filename to locate the affected panel or inset. Effective ppi depends on original pixels, cropping, zoom and printed size. The estimated source dimensions assume the same aspect ratio and framing. Use a higher-resolution original, reduce magnification or print the panel smaller. Raising export ppi alone cannot recover missing detail.
- **Check delivery requirements.** Use SVG for editable artwork or TIFF for single-channel grayscale. Keep your originals. Prepare PDF, CMYK or specific layered formats separately. Use the Nature preset for proofing. Confirm width and type size with the editor for Polymer Journal. Check any restrictions on combined panels and insets.

## Output and project files

**按版面** (print size) computes pixel width as `ceil(width in mm × ppi / 25.4)`. A 180 mm figure is 2,126 px wide at 300 ppi or 4,252 px at 600 ppi. PNG, JPG and TIFF include resolution metadata. WebP uses ppi to determine pixel dimensions only. **按像素** (pixel size) defaults to a 2,400 px PNG and also offers 1,200 px, 3,600 px and custom widths.

**SVG export.** Select SVG in **导出高清大图** and set the physical width in millimeters. This standalone file retains common static vector paths, editable text, labels, annotations, scale bars and inset guides. It embeds the original raster files, including hidden cropped areas and potentially camera metadata. Review before sharing. Fonts are not embedded. Complex styles, external resources, filters and dynamic elements have limited support. Check the result in your target editor. SVG applies to this export only. Journal scoring uses the raster preset.

PNG and TIFF use lossless encoding. TIFF offers 8-bit RGB per channel or single-channel 8-bit grayscale with Deflate or no compression. The proof uses a lossless preview of the same canvas. Check the contrast of colored lines and labels in grayscale. JPG and WebP have adjustable quality. The final image uses the originals and excludes editing handles and guides. The maximum side length is 32,767 px, or 16,383 px for WebP. A separate limit of about 100 megapixels applies. Reduce the width if memory is low.

The editor autosaves one current project, including source files and thumbnails, to local IndexedDB. Wait for **已保存到本机** (saved locally). Private browsing, a different profile or cleared site data can make the project unavailable. Avoid editing in multiple windows. Copying the HTML alone leaves your project behind. Save a copy before opening another project.

**保存副本** includes the whole library by default. Select **仅包含画布已用素材** (used assets only) to omit unused files while preserving all main panels, split panels and independent insets. Review the contents before sharing. Each included original still contains areas outside the visible crop.

| Action | Shortcut |
| --- | --- |
| Save a copy, open a project, paste an image | Cmd/Ctrl + S, O, V |
| Undo, redo | Cmd/Ctrl + Z, Cmd/Ctrl + Shift + Z |
| Zoom in, zoom out, fit window | Cmd/Ctrl with +, − or 0 |
| Pan the canvas | Space and drag, or drag with the middle mouse button |
| Swap two panels or split groups | Hold Option/Alt while dragging one onto the other |
| Move the selected panel | Option/Alt + arrow keys |
| Nudge a mark, move faster | Arrow keys, Shift + arrow keys |
| Duplicate a mark | Cmd/Ctrl + D |
| Delete selection | Delete or Backspace |
| Snap lines to 45° or constrain a square | Shift + drag |
| Cancel drawing or dragging | Esc |

Each continuous drag counts as one step. The latest 60 undo steps last for the current session. Reloading restores the project but clears undo history.

## Development

Use Node.js 22.13 or later. The project was tested with Node 24. The editor uses React, TypeScript, Vite, Tailwind CSS, Zustand, dnd-kit, IndexedDB and Canvas 2D. Preview, proof and export share the same layout calculations.

```sh
npm ci
npm test
npm run build
npm run dev
```

The development server listens on [127.0.0.1:5178](http://127.0.0.1:5178/). The build runs TypeScript checks and inlines styles, scripts and icons into `dist/index.html`. The development URL and the standalone file have separate local storage.

After building, run `npm run test:browser` with an existing Playwright and Chromium installation. Set `PLAYWRIGHT_PATH` to the Playwright `index.mjs` entry and `CHROMIUM_PATH` to the browser executable if needed. The suites use the standalone build by default. Set `TEST_URL` to test a development server or `SNAP_DIR` to keep screenshots.

### Package desktop builds on macOS

Install the Xcode Command Line Tools and stable Rust, then run `npm ci`. The script builds and embeds the standalone page and writes release files to `release/`. The first build downloads dependencies.

- **DMG** — Run `rustup target add aarch64-apple-darwin x86_64-apple-darwin`, then `npm run desktop -- mac`.
- **EXE** — Run `rustup target add x86_64-pc-windows-msvc`. Make `cargo-xwin`, `clang-cl`, `lld-link`, `llvm-lib` and `llvm-rc` available, then run `npm run desktop -- win`.
- **Both** — With both toolchains ready, run `npm run desktop`.

Journal names identify layout presets. Check the journal’s current instructions before submission. [Third-party notices](THIRD_PARTY_NOTICES.txt)
