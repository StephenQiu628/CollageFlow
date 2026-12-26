import {
  AlignEndHorizontal, BookOpenCheck, Columns3, Download, Eye, Maximize, Minus, PanelLeft, PanelRight,
  Plus, Redo2, Undo2, WandSparkles,
} from 'lucide-react'
import { autoFill, setColumnCount, unusedIds } from '../engine/document.ts'
import { balanceColumns } from '../engine/balanceColumns.ts'
import { computeLayout } from '../engine/layout.ts'
import { useEditor } from '../state/editor.ts'
import { IconButton } from './Controls.tsx'

interface Props {
  fit: boolean
  zoom: number
  setZoom: (zoom: number | null) => void
  togglePool: () => void
  toggleInspector: () => void
  onExport: () => void
  onProof: () => void
  onJournal: () => void
  notify: (text: string, warn?: boolean) => void
  busy: boolean
}
export function TopBar({ zoom, fit, setZoom, togglePool, toggleInspector, onExport, onProof, onJournal, notify, busy }: Props) {
  const { doc, assets, undo, redo, edit, undoStack, redoStack, initial } = useEditor()
  const filled = doc.columns.filter(c => c.tiles.length)
  const count = doc.columns.length
  const available = unusedIds(doc).length
  function balance() {
    const columns = balanceColumns(doc, assets)
    const next = { ...doc, columns }
    const heights = computeLayout(next, assets).columns.filter(c => c.height > 0).map(c => c.height)
    if (columns.some((c, i) => Math.abs(c.widthWeight - doc.columns[i].widthWeight) > 1e-8)) edit(() => next)
    const limited = Math.max(...heights) - Math.min(...heights) >= 0.001
    notify(limited ? '部分栏已达最小宽度，无法完全齐底' : '已对齐栏底，保留各图比例', limited)
  }
  function zoomBy(direction: number) {
    const steps = [50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200]
    const z = Math.round(zoom * 100)
    const next = direction > 0 ? steps.find(n => n > z) : [...steps].reverse().find(n => n < z)
    setZoom((next ?? (direction > 0 ? 200 : 50)) / 100)
  }
  return <header className="topbar flex shrink-0 items-center">
    <div className="brand flex shrink-0 items-center gap-2.5">
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <rect x="1" y="2" width="12.5" height="17" rx="3" fill="#275ce7"/>
        <rect x="16" y="2" width="13" height="9" rx="3" fill="#6ca4ff"/>
        <rect x="1" y="21.5" width="12.5" height="6.5" rx="2.5" fill="#6ca4ff"/>
        <rect x="16" y="13.5" width="13" height="14.5" rx="3" fill="#275ce7"/>
      </svg>
      <h1>CollageFlow</h1>
    </div>
    <div className="bar-tools flex items-center">
      <IconButton label="显示素材池" className="mobile-toggle left-toggle" onClick={togglePool}><PanelLeft/></IconButton>
      <div className="history-group flex">
        <IconButton label="撤销 (⌘/Ctrl + Z)" disabled={!undoStack.length || !!initial} onClick={undo}><Undo2/></IconButton>
        <IconButton label="重做 (⌘/Ctrl + Shift + Z)" disabled={!redoStack.length || !!initial} onClick={redo}><Redo2/></IconButton>
      </div>
      <span className="divider"/>
      <div className="column-control flex items-center gap-2">
        <span className="tool-caption">栏数</span>
        <div className="column-pills flex" role="group" aria-label="栏数">
          {[1, 2, 3, 4, 5, 6].map(n => <button type="button" key={n} aria-label={n + ' 栏'}
            aria-pressed={count === n} title={n + ' 栏'}
            onClick={() => edit(d => setColumnCount(d, assets, n))}>{n}</button>)}
        </div>
      </div>
      <span className="divider"/>
      <div className="layout-tools flex items-center">
        <button type="button" className="tool-btn" title={doc.settings.grid ? '网格已等宽对齐，切换到自由分栏后可齐底' : '一键齐底 · 只调整栏宽'} aria-label="一键齐底"
          disabled={filled.length < 2 || doc.settings.grid} onClick={balance}>
          <AlignEndHorizontal/><span>一键齐底</span>
        </button>
        <button type="button" className="tool-btn" title="等宽重置" aria-label="等宽重置"
          disabled={doc.settings.grid || doc.columns.every(c => c.widthWeight === 1)} onClick={() =>
            edit(d => ({ ...d, columns: d.columns.map(c => ({ ...c, widthWeight: 1 })) }))}>
          <Columns3/><span>等宽重置</span>
        </button>
        <button type="button" className="tool-btn" aria-label="自动分配素材池" disabled={!available}
          title="自动分配素材池中未使用的图片" onClick={() => {
            edit(d => autoFill(d, assets))
            notify('已分配 ' + available + ' 张未使用的图片')
          }}>
          <WandSparkles/><span>自动分配</span>
        </button>
        <button type="button" className="tool-btn journal-shortcut" title="选择出版商和期刊，比较排版与评分"
          aria-label="期刊排版" aria-haspopup="dialog" onClick={onJournal} disabled={!doc.poolAssetIds.length || busy}>
          <BookOpenCheck/><span>期刊排版</span>
        </button>
      </div>
      <div className="zoom-tools flex items-center">
        <IconButton label="缩小" disabled={zoom <= 0.50001} onClick={() => zoomBy(-1)}><Minus/></IconButton>
        <div className="zoom-value">
          <span>{Math.round(zoom * 100)}%</span>
          <select value={fit ? 'fit' : String(zoom)} aria-label="预览缩放" title="预览缩放"
            onChange={e => setZoom(e.target.value === 'fit' ? null : Number(e.target.value))}>
            <option value="fit">适应窗口</option>
            {[0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map(v =>
              <option key={v} value={v}>{Math.round(v * 100)}%</option>)}
          </select>
        </div>
        <IconButton label="放大" disabled={zoom >= 2} onClick={() => zoomBy(1)}><Plus/></IconButton>
        <IconButton label="适应窗口" aria-pressed={fit} onClick={() => setZoom(null)}><Maximize/></IconButton>
      </div>
      <IconButton label="显示属性面板" className="mobile-toggle right-toggle" onClick={toggleInspector}><PanelRight/></IconButton>
    </div>
    <button className="btn quick-proof" aria-label="直接校对成图" onClick={onProof}
      disabled={!filled.length || busy} title="按当前导出设置查看成图"><Eye/>校对</button>
    <button className="btn primary export-btn" aria-label="导出高清大图" onClick={onExport}
      disabled={!filled.length || busy} title={filled.length ? '设置尺寸、校对成图并导出' : '请先将图片放到画布上'}>
      <Download/><span>导出<span className="export-long">高清大图</span></span>
    </button>
  </header>
}
