import { CircleAlert, HardDrive, Keyboard, LoaderCircle, Scan } from 'lucide-react'
import type { Layout } from '../engine/layout.ts'
import { useEditor } from '../state/editor.ts'
import { useJournalScore } from '../hooks/useJournal.ts'
import { useSvgReview } from '../hooks/useSvgReview.ts'
import { journalById } from '../engine/journals.ts'

import type { SaveStatus } from '../storage/projectStore.ts'
export function StatusBar({ layout, status, progress, help, onJournal, paused }: {
  layout: Layout; status: SaveStatus; progress: string; help: () => void; onJournal: () => void; paused: boolean
}) {
  const { doc, assets, initial } = useEditor()
  const count = Object.keys(layout.tiles).length
  const target = doc.settings.journal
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
    <span className="canvas-stats inline-flex items-center gap-1.5">
      <Scan/>{count ? Math.round(layout.totalWidth) + ' × ' + Math.round(layout.totalHeight) + ' px' : '画布宽 1200 px'}
      <span className="stat-detail"> · {doc.columns.length} 栏 · {count} 张图片</span>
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
