import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, CircleAlert, X } from 'lucide-react'
import { newDocument } from './types/collage.ts'
import { autoFill, slotAt, swapAt, type Slot } from './engine/document.ts'
import { clearCanvas } from './engine/paperPreset.ts'
import { computeLayout } from './engine/layout.ts'
import { panels } from './engine/panels.ts'
import { useEditor } from './state/editor.ts'
import { useImport } from './hooks/useImport.ts'
import { acceptedSources } from './storage/dropFiles.ts'
import { storeAsset, useSession } from './storage/projectStore.ts'
import { useKeys } from './hooks/useKeys.ts'
import { TopBar } from './components/TopBar.tsx'
import { AssetPool } from './components/AssetPool.tsx'
import { CanvasWorkspace, useSize } from './components/CanvasWorkspace.tsx'
import { DragLayer, type Point } from './components/DragLayer.tsx'
import { Inspector } from './components/Inspector.tsx'
import { StatusBar } from './components/StatusBar.tsx'
import { ExportDialog } from './components/ExportDialog.tsx'
import { ProjectDialog } from './components/ProjectDialog.tsx'
import { LibraryDialog } from './components/LibraryDialog.tsx'
import { JournalDialog } from './components/JournalDialog.tsx'
import { Dialog } from './components/Dialog.tsx'
import { IconButton } from './components/Controls.tsx'
import notices from '../THIRD_PARTY_NOTICES.txt?raw'

type Modal = 'clear' | 'keys' | 'export' | 'proof' | 'project' | 'journal' | 'library' | null

function App() {
  const { doc, assets, initial, edit, select } = useEditor()
  const { status, notice, library } = useSession()
  const [modal, setModal] = useState<Modal>(null)
  const [project, setProject] = useState<File>()
  const projectInput = useRef<HTMLInputElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null)
  const [manualZoom, setZoom] = useState<number | null>(null)
  const [slot, setSlot] = useState<Slot | null>(null)
  const [dragging, setDragging] = useState(false)
  const [message, setMessage] = useState('')
  const [warning, setWarning] = useState(false)
  const [demoBusy, setDemoBusy] = useState(false)
  const timer = useRef<number>()
  const notifiedDoc = useRef<typeof doc | null>(null)
  useLayoutEffect(() => {
    if (notifiedDoc.current && notifiedDoc.current !== doc) {
      notifiedDoc.current = null
      setMessage('')
    }
  }, [doc])
  const notify = useCallback((text: string, warn = false) => {
    notifiedDoc.current = warn ? null : useEditor.getState().doc
    setWarning(warn)
    clearTimeout(timer.current)
    setMessage(text)
    timer.current = window.setTimeout(() => setMessage(''), 3200)
  }, [])
  const stageRef = useRef<HTMLDivElement>(null)
  const lastSettled = useRef(doc)
  useEffect(() => {
    if (initial || doc === lastSettled.current) return
    const before = lastSettled.current
    lastSettled.current = doc
    const annotated = panels(doc).filter(t => t.annotations?.length)
    if (!annotated.length) return
    const previous = new Map(panels(before).map(t => [t.id, t]))
    const changed = annotated.some(t => {
      const prev = previous.get(t.id)
      return prev && prev.assetId === t.assetId && (prev.aspectMode !== t.aspectMode ||
        prev.customAspectRatio !== t.customAspectRatio || JSON.stringify(prev.crop) !== JSON.stringify(t.crop))
    })
    if (changed) notify('构图已改变，标注仍按图框定位。请复查箭头、圈选和标尺。')
  }, [doc, initial, notify])
  const paperRef = useRef<HTMLDivElement>(null)
  const size = useSize(stageRef)
  const reference = useMemo(() => computeLayout(doc, assets), [doc, assets])
  // Fitting after every pointer move would change the scale under the handle.
  const frozen = useMemo(() => initial ? computeLayout(initial, assets) : null, [initial, assets])
  const ruler = frozen ?? reference
  const small = size.width < 560
  const pad = small ? 32 : 72
  const empty = !Object.keys(reference.tiles).length
  const emptyHeight = 804
  const fitHeight = Object.keys(ruler.tiles).length ? ruler.totalHeight : emptyHeight
  const fit = Math.max(0.025, Math.min(2, (size.width - pad) / ruler.totalWidth,
    (size.height - pad - (empty ? 52 : 0)) / fitHeight))
  const zoom = manualZoom ?? fit
  const layout = useMemo(() => computeLayout(doc, assets, reference.totalWidth * zoom), [doc, assets, reference, zoom])
  const height = empty ? emptyHeight * zoom : layout.totalHeight
  const anchorY = initial ? Math.max(0, (size.height - fitHeight * zoom) / 2 - (small ? 14 : 34)) : undefined
  const locate = useCallback(({ x, y, swapFrom }: Point) => {
    const bounds = paperRef.current?.getBoundingClientRect()
    const stage = stageRef.current?.getBoundingClientRect()
    if (!bounds || !stage || x < stage.left || x > stage.right || y < stage.top || y > stage.bottom) return null
    if (x < bounds.left - 6 || x > bounds.right + 6 || y < bounds.top - 6 || y > bounds.bottom + 6) return null
    return swapFrom ? swapAt(doc, layout, x - bounds.left, y - bounds.top, swapFrom)
      : slotAt(doc, layout, x - bounds.left, y - bounds.top)
  }, [doc, layout])
  const mark = useCallback((where: Slot | null) => {
    setSlot(old => old?.columnId === where?.columnId && old?.index === where?.index &&
      old?.after === where?.after && old?.swapId === where?.swapId ? old : where)
  }, [])
  const dismiss = useCallback(() => setDrawer(null), [])
  const imp = useImport({ locate, mark, notify, store: storeAsset, enabled: !modal })
  const busy = !!imp.progress || demoBusy
  useKeys(dragging, dismiss, zoom, setZoom, stageRef)

  useEffect(() => {
    function outside(e: PointerEvent) {
      const { cropping, selected, select } = useEditor.getState()
      if (!cropping) return
      const target = e.target as HTMLElement
      if (target.closest('[data-tile]')?.getAttribute('data-tile') === cropping
        || target.closest('[data-cropbar], [data-inspector]')) return
      select(selected)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [])
  const togglePool = () => {
    if (window.matchMedia('(max-width: 979px)').matches) setDrawer(drawer === 'left' ? null : 'left')
    else setCollapsed(!collapsed)
  }
  const open = useCallback((name: Modal) => {
    dismiss()
    const { cropping, selected, drawing } = useEditor.getState()
    if (cropping || drawing) select(selected)
    setMessage('')
    setModal(name)
  }, [dismiss, select])
  const close = () => { setModal(null); setProject(undefined) }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey ||
        document.querySelector('dialog[open]')) return
      const key = e.key.toLowerCase()
      if (!['o', 's'].includes(key)) return
      e.preventDefault()
      if (busy || dragging || initial) return
      if (key === 'o') projectInput.current?.click()
      else open('project')
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [busy, dragging, initial, open])
  async function example(paper: boolean) {
    if (busy) return
    setDemoBusy(true)
    try {
      const { exampleFiles, paperExample } = await import('./engine/example.ts')
      const files = await exampleFiles(paper)
      if (useEditor.getState().doc.poolAssetIds.length) return
      await imp.importFiles(files)
      edit(d => paper ? paperExample(d) : autoFill(d, useEditor.getState().assets))
      if (useEditor.getState().doc.poolAssetIds.length) {
        if (paper) useEditor.getState().setTab('svg')
        notify(paper ? '数学函数示例。下排曲线含可编辑文字，可调整字号。' : '示例为数学函数生成，可自由拖动或清空')
      }
    } catch { notify('示例加载失败，请直接导入本地图片', true) }
    finally { setDemoBusy(false) }
  }
  return <div className="app flex h-dvh flex-col">
    <input hidden type="file" multiple accept={acceptedSources} ref={imp.input}
      aria-label="选择图片" onChange={e => imp.pick(e.currentTarget)}/>
    <input hidden type="file" multiple {...{ webkitdirectory: '', directory: '' }} ref={imp.folderInput}
      aria-label="选择图片文件夹" onChange={e => imp.pick(e.currentTarget)}/>
    <input hidden type="file" accept=".collageflow" aria-label="选择工程文件" ref={projectInput}
      onChange={e => {
        const file = e.currentTarget.files?.[0]
        e.currentTarget.value = ''
        if (file) { setProject(file); open('project') }
      }}/>
    <TopBar zoom={zoom} setZoom={setZoom} fit={manualZoom === null} togglePool={togglePool}
      toggleInspector={() => setDrawer(drawer === 'right' ? null : 'right')} onExport={() => open('export')}
      onProof={() => open('proof')}
      onJournal={() => open('journal')}
      notify={notify} busy={busy}/>
    <DragLayer locate={locate} mark={mark} toggle={active => { setDragging(active); if (active) dismiss() }}>
      <div className="body-row relative flex min-h-0 flex-1">
        {drawer && <button className="drawer-shade absolute inset-0" aria-label="关闭侧栏" onClick={dismiss}/>}
        <AssetPool key={library.current.id} collapsed={collapsed} drawer={drawer === 'left'} toggle={togglePool} dismiss={dismiss}
          library={() => open('library')}
          saveCopy={() => open('project')} openFile={() => projectInput.current?.click()}
          upload={() => imp.upload()} folder={imp.folder} busy={busy} fileOver={imp.fileOver && !slot} clear={() => open('clear')}/>
        <CanvasWorkspace stageRef={stageRef} canvasRef={paperRef} upload={imp.upload}
          showInspector={() => { if (window.matchMedia('(max-width: 979px)').matches) setDrawer('right') }}
          layout={layout} height={height} anchorY={anchorY} slot={slot} dragging={dragging || imp.fileOver}
          zoomKey={manualZoom} onExample={example} busy={busy}/>
        <Inspector drawer={drawer === 'right'} dismiss={dismiss} busy={busy}
          onJournal={() => open('journal')}
          replacePhoto={imp.replacePhoto} addToTile={imp.addToTile} reviseSource={imp.reviseSource}/>
      </div>
    </DragLayer>
    {imp.dialog}
    <StatusBar layout={reference} status={status} progress={imp.progress} help={() => open('keys')}
      onJournal={() => open('journal')} paused={!!modal || busy || dragging}/>
    {notice && <div className="notice" role="alert">{notice}
      <IconButton label="关闭提示" onClick={() => useSession.setState({ notice: '' })}><X/></IconButton>
    </div>}
    {message && <div className="toast flex items-center gap-2" role="status">{warning ? <CircleAlert/> : <Check/>}{message}
      <IconButton label="关闭消息" onClick={() => setMessage('')}><X/></IconButton>
    </div>}
    {(modal === 'export' || modal === 'proof') && <ExportDialog close={close} notify={notify} direct={modal === 'proof'}/>}
    {modal === 'journal' && <JournalDialog close={close} done={text => {
      setZoom(null)
      close()
      notify(text)
    }}/>}
    {modal === 'library' && <LibraryDialog close={close} done={message => {
      setZoom(null)
      close()
      notify(message)
    }}/>}
    {modal === 'project' && <ProjectDialog file={project} close={close} done={(message, loaded) => {
      if (loaded) setZoom(null)
      close()
      notify(message)
    }}/>}
    {modal === 'clear' && <Dialog title="清空当前工程？" close={close}>
      <p>清空工程会移除画布和素材池中的图片，并重置设置。关闭前可撤销，原始文件不受影响。</p>
      {!empty && <button className="btn w-full mt-4" onClick={() => {
        edit(clearCanvas); setZoom(null); useEditor.getState().setTab('layout'); close(); notify('已清空画布，素材和设置已保留')
      }}>只清空画布，保留素材和设置</button>}
      <div className="dialog-foot flex justify-end gap-2.5">
        <button className="btn" onClick={close}>取消</button>
        <button className="btn destructive" onClick={() => {
          edit(() => newDocument()); setZoom(null); useEditor.getState().setTab('layout'); close(); notify('工程已清空，可撤销')
        }}>清空工程</button>
      </div>
    </Dialog>}
    {modal === 'keys' && <Dialog title="快捷键与操作" close={close}>
      <dl className="shortcut-list">
        {[
          ['粘贴图片到素材池', '⌘ / Ctrl + V'], ['撤销', '⌘ / Ctrl + Z'], ['重做', '⌘ / Ctrl + Shift + Z'],
          ['保存工程副本', '⌘ / Ctrl + S'], ['打开工程', '⌘ / Ctrl + O'],
          ['放大 / 缩小画布', '⌘ / Ctrl 与 + 或 −'], ['适应窗口', '⌘ / Ctrl + 0'],
          ['平移画布', '空格 + 拖动，或按住中键拖动'],
          ['校对成图', '单击切换缩放，100% 时拖动'],
          ['互换图块或拆分组', '按住 Option / Alt 再拖动'],
          ['移动选中图块', 'Alt + 方向键'], ['移除选中图块', 'Delete / Backspace'],
          ['进入构图', '双击图片'], ['移动 / 缩放构图', '拖动 / 滚轮'], ['结束构图', 'Esc / Enter'],
          ['恢复原图比例', '双击底边手柄'], ['相邻两栏等宽', '双击分隔线'],
          ['调整编号位置', '拖动编号或方向键'], ['恢复编号位置', '双击编号'],
          ['放大图调整取景', '拖动取景框'], ['小图调整大小', '拖动右下角'],
          ['标注锁定角度或正方形', 'Shift + 拖动'], ['编辑标注文字', '双击文字'],
          ['微调选中标注', '方向键，Shift 加速'], ['复制选中标注', '⌘ / Ctrl + D'],
          ['取消绘制或拖动', 'Esc'],
        ].map(([action, keys]) => <div key={action}><dt>{action}</dt><dd>{keys}</dd></div>)}
      </dl>
      <details className="mt-4 text-xs">
        <summary className="cursor-pointer">第三方组件与字体许可</summary>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all select-text" tabIndex={0}>{notices}</pre>
      </details>
    </Dialog>}
  </div>
}

export default App
