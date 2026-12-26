import { CircleAlert, HardDrive, Keyboard, LoaderCircle, Scan } from 'lucide-react'
import type { Layout } from '../engine/layout.ts'
import { useEditor } from '../state/editor.ts'
import { useJournalScore } from '../hooks/useJournal.ts'
import { useSvgReview } from '../hooks/useSvgReview.ts'
import { figureHeight, journalById } from '../engine/journals.ts'
import { DEFAULT_PRINT, toPixels } from '../engine/print.ts'

import type { SaveStatus } from '../storage/projectStore.ts'
export function StatusBar({ layout, status, progress, help, onJournal, paused }: {
  layout: Layout; status: SaveStatus; progress: string; help: () => void; onJournal: () => void; paused: boolean
}) {
  const { doc, assets, initial } = useEditor()
  const count = Object.keys(layout.tiles).length
  const target = doc.settings.journal
  const { print, exportMode, exportWidth, rowCounts } = doc.settings
  const { widthMm, ppi } = print ?? DEFAULT_PRINT
  const printing = exportMode ? exportMode === 'print' : !!print
  const pixelWidth = printing ? toPixels(widthMm, ppi) : exportWidth
  const ratio = layout.totalHeight / layout.totalWidth
  const height = ratio * widthMm
  const pixelHeight = Math.max(1, Math.round(ratio * pixelWidth + 1e-8))
  const heightLimit = target?.maxHeightMm ? figureHeight(target) : null
  const overHeight = heightLimit !== null && height > heightLimit + 1e-6
  const dimensions = widthMm + ' × ' + height.toFixed(1) + ' mm'
  const pixels = pixelWidth + ' × ' + pixelHeight + ' px'
  const resolution = (printing ? ppi : '约 ' + Math.round(pixelWidth * 25.4 / widthMm)) + ' ppi'
  const summary = (printing ? '版面 ' : '按此尺寸插入 ') + dimensions + ' · ' + pixels + ' · ' + resolution
  const active = target && count && !paused && !initial ? doc.settings : undefined
  const review = useSvgReview(doc, assets, active)
  const report = useJournalScore(doc, assets, active, review)
  const example = doc.poolAssetIds.some(id => useEditor.getState().assets[id]?.name.startsWith('示例-'))
  const label = {
    loading: '正在读取…', saving: '正在保存…', saved: '已保存到本机', error: '保存失败，请检查空间',
    memory: '仅本次可用，请及时导出', conflict: '另一窗口正在编辑，此处仅临时使用',
  }[status]
  const warning = ['error', 'memory', 'conflict'].includes(status)
  return <footer className="statusbar flex items-center">
    <span className={'save-state inline-flex items-center gap-1.5 ' + (warning ? 'warn' : '')} role="status">
      {progress || status === 'saving' || status === 'loading' ? <LoaderCircle className="spin"/>
        : warning ? <CircleAlert/> : <HardDrive/>}
      {progress || label}
    </span>
    <span className="canvas-stats inline-flex items-center gap-1.5" title={count ? summary : undefined}>
      <Scan/>{count ? <>
        {printing ? dimensions : pixels}
        {overHeight && <strong className="height-warning" title={'期刊图高上限 ' + heightLimit.toFixed(2) + ' mm'}>超出图高</strong>}
        <span className="stat-resolution"> · {printing ? pixels : '按 ' + dimensions} · {resolution}</span>
      </> : '版宽 ' + widthMm + ' mm'}
      <span className="stat-detail"> · {rowCounts ? '按行等高' : doc.columns.length + ' 栏'} · {count} 张图片</span>
    </span>
    {example && <span className="demo-warning">数学示例 · 非实验数据</span>}
    {target && !!count && <button className="status-score" onClick={onJournal} disabled={paused || !!initial}
      title={journalById(target.id).name + ' · 查看排版评分'} aria-label="查看当前排版评分">
      <span className="truncate">{journalById(target.id).name}</span>
      <strong>{report ? report.score + ' / 100' : '检查中…'}</strong>
    </button>}
    <button className="link-btn ml-auto" aria-label="快捷键与操作说明" onClick={help}><Keyboard/><span>快捷键</span></button>
  </footer>
}
