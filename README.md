# CollageFlow · 论文组图

简体中文 · [English](README.en.md)

把几张图放进论文，明明原图都用 8 pt，缩到同一行后，坐标轴上的字却有大有小。**CollageFlow 按整张图在论文里的最终宽度，重新计算每张 SVG 中可编辑文字的字号。** 调整栏宽或裁切后，字号也会跟着重算。

你可以把曲线图、显微图和实物照片排在一起。拖动换位，子图编号自动更新。改投期刊时，先比较当前布局和推荐方案，再决定是否重排。图片和计算留在本机，组图可离线完成。

![CollageFlow 论文组图编辑器中的六幅数学示例图、子图编号和局部放大图](docs/preview.png)

**试一试**　下载[离线网页版](https://github.com/StephenQiu628/CollageFlow/releases/latest/download/index.html)，用 Chrome 打开文件。在空工程里点「SVG 论文示例」，把「SVG 文字」里的字号从 8 pt 调到 10 pt，再点「校对」，放大看看曲线图的坐标轴和图例。示例包含三幅 PNG 场图和三幅 SVG 曲线图，均由数学函数生成。

## 1.2 新增功能

- **直接排 PDF。** 从绘图软件导出 PDF 后拖入素材池。单页直接加入，多页可以预览、放大、逐页挑选或输入 `3, 1–2`，按指定顺序导入。每次最多 100 页。选中图块后可「更换 PDF 页面」，独立小图也能单独换页。
- **导出矢量 PDF。** 设好版宽，选「导出高清大图 → PDF → 校对成图」。校对会重新打开即将下载的 PDF，便于检查曲线、字体、放大区和标尺。原来是位图的照片仍是位图。
- **查看 16 位 TIFF。** 挑选显微图所在页，在直方图旁调整黑白点，可用自动拉伸或完整范围。点「调整 TIFF 显示」随时重调。工程保留原始采样值，组图使用线性映射后的 8 位图像。
- **管理一篇论文的多张图。** 从左侧「本机工程」新建、搜索、重命名、复制或切换 Figure 1、Figure 2 和补充图。「样式模板」可复用期刊方案、图宽、字号、编号、间距和导出设置，保留目标工程已有的分栏、裁切和标注。

### 其他常用功能

- **每行放不同数量的图。** 在「排版 → 按行等高」填 `1+3`，第一张通栏，下一行排三张。也可填 `2+3+4`。每行 1–6 组，拆分算一组，多出的图按最后一个数字继续排。恰好有五张未拆分主图时，「左 1 右 4」把右侧四张组成两列。各组保留原图比例，内部横缝可能错开。
- **保留化学式中的上下标。** 在「SVG 文字 → 层级」选择「统一正文，保留上下标」（默认）、「等比保留字号层级」或「全部强制同字号」。等比模式用最常见字号作基准，建议放大检查小字和复杂公式。旧工程如需恢复之前的字级效果，可选强制模式。
- **在显微原图上测距离。** 点「标注 → 显微标尺」，沿已知长度的仪器标尺拉线，放大后可拖端点或用方向键微调。填写这段线的真实长度、单位和希望显示的长度。没有可靠标定时请勿凭图估算。
- **小屏校对。** 导出对话框保留底部操作，校对放大后可以拖动画面。状态栏显示版宽、图高和位图输出尺寸。

## 选择版本

| 下载 | 使用方法 |
| --- | --- |
| [离线网页版 · HTML](https://github.com/StephenQiu628/CollageFlow/releases/latest/download/index.html) | 保存单个 HTML 文件后用 Chrome 打开，无需安装 CollageFlow。 |
| [macOS 通用版 · DMG](https://github.com/StephenQiu628/CollageFlow/releases/download/v1.2.0/CollageFlow-1.2.0-macOS-universal.dmg) | 适用于 macOS 14 及以上的 Apple 芯片和 Intel Mac。打开 DMG，将 CollageFlow 拖到「应用程序」，再从该处启动。本地临时签名，未经 Apple 公证。 |
| [Windows x64 便携版 · EXE](https://github.com/StephenQiu628/CollageFlow/releases/download/v1.2.0/CollageFlow-1.2.0-Windows-x64.exe) | 双击运行，需要 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。EXE 未签名，系统可能提示发布者未知。此版本已检查文件结构与依赖，尚未在 Windows 上实测。 |

**迁移已有组图**　网页版和桌面版各自保存当前进度。在同一存储环境中，旧版当前工程会自动迁入列表。切换设备或版本前，建议先在原版本中点「保存副本」得到包含原图的 `.collageflow` 文件，再在新版本中点「打开工程」选择该文件。桌面版保存工程或导出图片会弹出系统存储窗口，取消即可返回编辑器。

## 从素材到成图

1. **导入。** 将 PDF、SVG 图表、TIFF 显微图和 PNG、JPEG、WebP 实物照片拖进左侧素材池，或者选择文件夹、粘贴剪贴板图片。要统一图内字号，导出 SVG 时请保留文本对象。已转曲的文字和照片中的像素字无法自动调整。
2. **排版。** 如果已有顺序，逐张拖入任意栏，蓝线标出插入位置。也可直接点右侧「一键论文排版」，按素材顺序生成白底直角网格和图外编号。画布有图时只整理已放入的图片，未使用的素材继续留在左侧。
3. **选择期刊。** 点「期刊排版」，选出版社、期刊、最终版宽和图像类型。小屏可从「排版 → 论文排版 → 期刊排版与评分」进入。看「当前排版」和「适配方案」，点击缩略图放大，确认后再应用。希望维持已有布局时，选择「保留现有栏宽和分组」。
4. **核对文字。** 在「SVG 文字」设置最终字号和字体。看「子图编号」的顺序、字号与位置。用「标注」添加箭头、虚线圈、文字或显微标尺。调整版宽后再次检查轴标题、图例、上下标和小图。
5. **交付。** 「保存副本」得到可重新编辑的 `.collageflow` 工程。「导出高清大图 → 校对成图」可点击局部查看实际输出像素。确认后下载 PDF、SVG、PNG、TIFF、JPG 或 WebP。两种文件用途不同，建议保留工程和最后一份成图。

## 构图、拆分和实物照片

| 要做的事 | 操作 |
| --- | --- |
| 一栏放多张图 | 自由分栏下直接上下拖放。要将两张图作为同一组移动，先选第一张，点「上下拆分」或「左右拆分」，从素材池或本机选第二张。 |
| 对齐或微调 | 「网格对齐」等宽并按行排列，保留各图比例。「自由分栏」允许拖动栏缝调宽，双击等分。拆分内的左右分隔线可单独拖动。 |
| 减少底部空白 | 在自由分栏点「一键齐底」，仅调整非空栏宽。自动栏宽下限 10%，手动下限 12%。达到下限仍不能对齐时会提示。 |
| 重新取景 | 拖图块底边调比例，双击底边恢复原比例。双击图片后拖动平移，滚轮缩放，Esc 或 Enter 退出。请确认坐标轴、误差棒和标尺完整。 |
| 放大主图的一部分 | 选中主图点「局部放大」。拖取景框选区域，拖小图换位置，拖右下角改大小。可调倍率，选择显示取景框和引线。 |
| 插入另一张照片 | 点「插入小图」选另一张图片。「寻找空白」尝试避开图形、文字、标注和其他小图。必要时再点「缩小再找」。自动判断依据是图像像素，需人工确认未遮挡数据。 |
| 更新图件 | 「替换图片」或「替换主图」可保留图框或完整显示新图。「替换小图」单独更换小图。旧文件仍在素材池。更换主图后复查小图取景和标注，原 SVG 微调与显微标尺会重置。 |

同一素材可重复使用，缩略图角标显示使用次数。缩略图上的「+」快捷追加，「自动分配」只加入未使用素材。删除图块保留素材，删除拆分中的一张保留另一张。「清空工程」里还可以只清画布。

## 统一字号和子图编号

**老师要求所有图中文字一样大时**，先选期刊和最终版宽，再在「SVG 文字」中设同一字体和字号。检查「字号例外」并统一，已有文字和标尺时再点同步标注。编号可按期刊单独设定。最后用「校对成图」检查坐标轴、图例和放大图。插入论文后保持设定的整图宽度，避免单独缩放某一张组图。

- **先定版宽。** 默认纸面参考为 180 mm、300 ppi。字号以最终版宽下的 pt 表示。相同字号在不同字体上的视觉高度会不同，需要严格一致时选择统一字体，并在论文软件里按相同版宽插入。
- **保留 SVG 文本。** 首次导入包含可编辑文字的 SVG 时自动开启 8 pt 统一，默认保留原字体。可选 Arial、Helvetica 或 Times New Roman。需要在绘图软件导出时保留文本对象。例如 Matplotlib 可设置 `plt.rcParams["svg.fonttype"] = "none"`。工具不改写原始文件。
- **处理例外。** 换栏、调宽、旋转、裁切或放大时会按最终尺寸重算字级。关联放大图默认补偿文字倍率，勾选「文字随图放大」可取消补偿。单张主图或独立小图可保留原字号。已有手动文字或显微标尺时，可将 SVG 字号和字体同步到这些标注。
- **找出字号不同的图。** 「SVG 文字」会按画布上的位置列出字号例外。点击列表定位到对应主图或小图，也能一次恢复所有列出的统一字号和字体设置。此操作保留手动位置和图框，可一步撤销。过长的手动标注可能自动缩小，点击提示即可回到那条文字换行。
- **复查重叠。** 对可识别的 Matplotlib 图可开启自动留白。问题列表可定位可能重叠或越界的文字，用「微调 SVG 文字」移动或加留白。检测只估算主图文本范围。转为路径的文字和照片内的像素字无法直接统一。复杂变换、引用符号、内嵌位图及字体替换需要目视校对。
- **编号。** 支持 a、A、1、i、I 五种序列和 a、(a)、[a]、a.、a) 五种外框写法，可自定起点、按行或按栏。手动编号占一个序位，跳过的图不占位。拖动单个编号微调，双击恢复。图内拥挤时建议使用图外编号。通用默认样式为 9 pt 粗体 (a)。

## 标注与显微标尺

「标注」下选择直线、单向或双向箭头、圆形、椭圆、矩形、文字。在图上单击放置或拖动绘制，拖端点改尺寸。线条可切换实线、虚线、点线、点划线，调线宽和颜色。文字可多行输入，双击再次编辑。「上下标与单位」提供 Unicode 数字符号和常用单位。

- **随子图**适合圈出单张图里的细节。图内起笔就随该图框移动，留白处起笔归画布。标注按图框定位，旋转、平移或裁切底图后请重新确认指向。
- **整张画布**适合跨图箭头。它按整图比例定位，换栏后请检查端点。通过「选择标注」可找到遮挡在下方的元素，在「归属」转到另一子图或整张画布。置顶和置底作用于同一范围，整图标注位于子图标注上方。
- **标尺**仅用于有已知标定的位图主图。输入原图一段距离的像素数、实际长度和要显示的长度，单位可选 nm、μm、mm 或 cm。假设方形像素。例如仪器已确认 100 个原像素对应 20 μm，显示 10 μm 时标尺应覆盖 50 个原像素。以上仅为算例。没有标定数据时请勿使用导出 ppi 推测物理尺度。
- 标尺自动跟随主图缩放，水平显示，可拖动定位，不能自由拉长或转移给另一张照片。标尺与小图重叠时请移回主图。空间不足会提示修改标定或成图布局。换主图需重新标定。

## 期刊方案与评分

共 21 本具体期刊，另含 Wiley、Elsevier 通用参考和自定义参数。选择期刊后可从「参数依据」打开对应指南。预设区分具体期刊要求、出版社通用建议和软件提供的参考值。投稿时以该刊最新指南、稿件类别及编辑意见为准。

| 出版社 | 具体期刊 |
| --- | --- |
| ACS | [Macromolecules](https://researcher-resources.acs.org/publish/author_guidelines?coden=mamobx)、ACS Applied Polymer Materials、ACS Macro Letters、ACS Applied Materials & Interfaces、[Biomacromolecules](https://researcher-resources.acs.org/publish/author_guidelines?coden=bomaf6)、[ACS Polymers Au](https://researcher-resources.acs.org/publish/author_guidelines?coden=apaccd) |
| Wiley | [Journal of Polymer Science](https://onlinelibrary.wiley.com/page/journal/26424169/homepage/author-guidelines)、Macromolecular Rapid Communications、Macromolecular Materials and Engineering、Macromolecular Chemistry and Physics、Macromolecular Bioscience、Advanced Materials、[Advanced Functional Materials](https://advanced.onlinelibrary.wiley.com/hub/journal/16163028/author-guidelines) |
| Nature | [Polymer Journal](https://www.nature.com/documents/Instructions_for_Authors.pdf#page=15)、[Nature Communications](https://www.nature.com/ncomms/submit/how-to-submit)、[Nature 主刊正文图校样](https://research-figure-guide.nature.com/figures/building-and-exporting-figure-panels/) |
| Elsevier | [Polymer](https://www.sciencedirect.com/journal/polymer/publish/guide-for-authors)、European Polymer Journal、Polymer Degradation and Stability、Carbohydrate Polymers、Composites Science and Technology |

**如何选方案。** 自动比较已有版式与 1–6 栏网格，保留拆分、裁切、小图和单图例外。候选选择还考虑超高、图中文字拥挤、空位和改变原布局的代价。允许固定栏数或保留已有栏宽。不勾选字号同步或编号调整就保留相应样式。应用可以一步撤销。应用后点击底栏分数可重新比较。

**如何读分数。** 按「已得分 ÷ 适用项满分 × 100」取整。成图尺寸 20 分，文件与分辨率 15 分，原图清晰度 20 分，SVG 字号 15 分，子图编号 15 分，手动标注 10 分，图格与文字 15 分。没有对应内容时跳过该项。该分数只反映可检测的排版参数，不能判断实验质量、编辑合规或录用概率。

- 选择正确的图像类型。软件不能单靠后缀区分照片、黑白线稿和彩色图。混合图中的位图组件按照片估算，栅格化线稿请另核要求。参见 [Wiley 通用指南](https://authors.wiley.com/asset/photos/electronic_artwork_guidelines.pdf#page=4)、[Elsevier 版宽](https://www.elsevier.com/about/policies-and-standards/author/artwork-and-media-instructions/artwork-sizing)和[图像分类](https://www.elsevier.com/about/policies-and-standards/author/artwork-and-media-instructions/artwork-types)。
- 重点看分数旁的低清提醒。点「查看明细」再点图名，可在放大预览中框出具体主图或小图。有效 ppi 按原始像素、取景缩放和最终物理尺寸计算。提示的原件像素数假设长宽比和取景不变。可降低倍率、缩小实际占幅或换高分辨率原件。只提高导出 ppi 无法补回细节。
- 需要矢量图可选 PDF 或 SVG，需要单通道灰度可选 TIFF。请保留原件。CMYK 或特定分层格式仍须另外准备。PDF 内嵌位图的清晰度与原页文字需要人工复核，评分不使用预览图的像素数。Nature 主刊预设供版面校对，Polymer Journal 的版宽和字号请自行对照编辑要求填写。多图合并及小图限制见所选期刊的人工核对项。

## PDF 和显微图的导入边界

- PDF 在本机解码，按页面裁切框和旋转角度放置。位图输出从所选页重绘可见区域。请先将需要保留的交互批注和表单合并到静态页面。加密文档与 XFA 表单无法导入。EPS 需先在源软件转为 PDF 或 SVG。
- PDF 原页按整体缩放，不能用「SVG 文字」统一其内部字号。若导师要求各坐标轴严格一致，请优先从绘图软件导出保留文字的 SVG。PDF 链接的局部放大图会同步放大原页文字。
- 支持经典 TIFF 的 8/16 位无符号灰度、RGB 和声明了透明通道的图像，支持无压缩、LZW、Deflate 与 PackBits。支持主目录多页、条带与分块。BigTIFF、浮点、有符号通道及专有堆栈请先转换。单页最长边 32767 像素，约 6700 万像素，原始通道合计最多 256 MiB。
- 比较同批显微图的亮度时，请使用一致且有依据的显示范围。同一本机工程中，位深、灰度或 RGB 类型、反相设置相同的 TIFF 可点「沿用上次」，预览后再确认。刷新或重启会清空这一快捷记录，已导入图片的设置照常保留。对同页调整显示保留标尺，换页后请重新标定。原件供复查和定量分析，成图仅供展示。

## 导出与本机保存

「按版面」将版宽乘 ppi 再除以 25.4，像素宽度向上取整。180 mm 在 300 和 600 ppi 下分别为 2126 和 4252 px。PNG 写入 [pHYs](https://www.w3.org/TR/png-3/#11pHYs)，JPG 写入 [JFIF](https://www.itu.int/rec/T-REC-T.871/en)，TIFF 写入分辨率标签。WebP 只按目标分辨率计算像素。「按像素」默认 2400 px PNG，也可选 1200、3600 或自定义。

**PDF 导出。** 按毫米指定图幅。原 PDF 页及其放大图保留页面绘图指令，支持的 SVG、编号、标注和标尺以矢量形式写入。照片按原始像素嵌入。新生成的文字使用内置 Arimo、Tinos 和常用简体中文字体子集，原 PDF 内部仍用源页字体。复杂公式、文字转曲、源图字体替换和透明效果请在目标软件中校对。含可选图层的 PDF 请先合并可见图层，避免隐藏内容意外显示。如遇渐变描边、渐变透明度变化或复杂混合模式等暂时不能准确转换的 SVG 效果，软件会提示保留 SVG 或另存 TIFF。

**SVG 导出。** 在「导出高清大图」选择 SVG，按毫米设置版宽。导出的独立文件保留常见静态 SVG 曲线和文字、编号、标注、标尺和放大框。原生 PNG、JPEG、WebP 按原文件嵌入，TIFF 按显示范围映射为 PNG。PDF 页面按最大使用尺寸以 600 ppi 转为位图。如需保留源页矢量请选 PDF。字体未嵌入，复杂样式、外部资源、滤镜和动态元素支持有限。请在目标软件中校对。PDF 和 SVG 选项仅用于本次导出，期刊评分基于位图导出设置。

**分享前检查。** PDF 和 SVG 的裁切只改变可见区域。源文件元数据、裁切外内容或未展示的共享资源可能仍在文件里。如需只分享可见图像，可检查后导出 PNG 或 TIFF。

PNG 和 TIFF 无损编码。TIFF 可选每通道 8 位 RGB 或 8 位单通道灰度，支持 Deflate 和无压缩。灰度会作用于所有子图和标注，请检查不同颜色的曲线仍可区分。TIFF 校对使用同一画布的无损预览。JPG 和 WebP 可调质量。成图使用原件绘制，预览缩放、蓝色控制点和编辑辅助线不会进入成图。单边上限 32767 px，[WebP 上限](https://developers.google.com/speed/webp/faq)为 16383 px。另有约 1 亿像素的总量保护，内存不足时请减小输出宽度。

本机工程使用 IndexedDB 自动保存排版、原件和预览图。同次导入的多个 PDF 页面共用一份原件，换页或重调 TIFF 黑白点也不会重复保存原件。切换前会先保存，更换工程后清空撤销历史。打开外部副本会添加为新工程。请等待左下角显示「已保存到本机」。更换浏览器配置、清理网站数据或进入隐私模式可能使自动保存不可用。不要同时在两个窗口编辑。**复制 HTML 不会带走工程。** 1.1 及更早版本无法读取升级后的本机工程，请定期逐个保存工程副本。

「保存副本」默认包含当前工程的整个素材池。多页 PDF、TIFF 会保留入选原件的全部页面和当前页码、显示设置。有未使用的素材时，可勾选「仅包含画布已用素材」，保留主图、拆分子图和独立小图，排除未上画布的旧版文件。本机素材池不变。副本仍包含入选文件的完整原件和裁切外的内容，分享前请核对。

| 操作 | 快捷方式 |
| --- | --- |
| 保存副本、打开工程、粘贴图片 | ⌘ / Ctrl + S、O、V |
| 撤销、重做 | ⌘ / Ctrl + Z、⌘ / Ctrl + Shift + Z |
| 放大、缩小、适应窗口 | ⌘ / Ctrl 配合 +、−、0 |
| 平移画布 | 按住空格拖动，或用鼠标中键拖动 |
| 互换两个图块或拆分组 | 按住 Option / Alt 拖到目标图上 |
| 移动选中图块 | Alt / Option + 方向键 |
| 微调标注、加速移动 | 方向键、Shift + 方向键 |
| 复制标注 | ⌘ / Ctrl + D |
| 删除当前选中项 | Delete / Backspace |
| 线条按 45° 吸附、约束正方形 | 按 Shift 拖动 |
| 取消当前绘制或拖动 | Esc |

每次连续拖动记一步，当前会话保存最近 60 步。刷新会恢复工程，撤销历史只在当前会话保留。

## 开发与验证

使用 Node.js 22.13+，本次在 Node 24 上验证。React 18、TypeScript、Vite、Tailwind CSS、lucide-react、Zustand、dnd-kit、idb-keyval 和原生 Canvas 2D 构成应用。预览、校对与成图共享布局计算。

```sh
npm ci
npm test
npm run build
npm run dev
```

开发服务监听 [127.0.0.1:5178](http://127.0.0.1:5178/)。`npm run build` 先做 TypeScript 检查，再将样式、脚本、图标、PDF 解码资源和内置字体内联到 `dist/index.html`。开发地址和离线文件的本机存储相互独立。

构建后可用 `npm run test:browser` 运行独立浏览器回归。需要现成的 Playwright 和 Chromium，均未加入应用依赖。`PLAYWRIGHT_PATH` 可指向已安装的 `playwright/index.mjs`，`CHROMIUM_PATH` 指向浏览器可执行文件。默认测试离线成品，`TEST_URL` 可换成本地开发地址，`SNAP_DIR` 可选用于保留检查截图。

### 重新打包桌面版

在 macOS 上准备 Xcode 命令行工具和 Rust stable，先运行 `npm ci`。脚本会重新构建并内嵌离线页面，成品写入 `release/`。首次运行需要下载构建依赖。

- 仅打包 DMG 时，运行 `rustup target add aarch64-apple-darwin x86_64-apple-darwin`，再执行 `npm run desktop -- mac`。
- 仅打包 EXE 时，运行 `rustup target add x86_64-pc-windows-msvc`，准备 `cargo-xwin`、`clang-cl`、`lld-link`、`llvm-lib` 和 `llvm-rc`，再执行 `npm run desktop -- win`。
- 两套工具均已就绪时，执行 `npm run desktop` 一次生成两个文件。

本页的期刊名称用于标识排版预设。各刊投稿要求以其官方指南为准。[第三方软件声明](THIRD_PARTY_NOTICES.txt)
