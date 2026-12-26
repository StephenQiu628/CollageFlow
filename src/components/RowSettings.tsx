import { useState } from 'react'
import { arrangeRows, mosaicRows, parseRowCounts, tallLeft } from '../engine/rows.ts'
import { autoFill } from '../engine/document.ts'
import { useEditor } from '../state/editor.ts'
import './rowSettings.css'

export function RowSettings() {
  const { doc, edit, assets } = useEditor()
  const value = doc.settings.rowCounts!.join('+')
  const [draft, setDraft] = useState<string | null>(null)
  const parsed = parseRowCounts(draft ?? value)
  const rows = mosaicRows(doc)
  const cells = rows.flat()
  function apply(counts: number[]) {
    setDraft(null)
    edit(d => arrangeRows(d, counts))
  }
  return <div className="row-settings">
    <label htmlFor="rows-per-line">每行图数</label>
    <div className="flex gap-1.5 mt-1.5">
      <input id="rows-per-line" className="paper-field flex-1" placeholder="例如 1+3" value={draft ?? value}
        onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); e.currentTarget.blur() }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && parsed) { apply(parsed); e.currentTarget.blur() }
        }}/>
      <button className="btn small" disabled={!parsed || draft === null}
        onClick={() => parsed && apply(parsed)}>应用</button>
    </div>
    {!parsed && <p className="setting-hint warn mt-1" role="alert">每行填 1–6，用 + 分隔，最多 256 行。</p>}
    <div className="row-presets grid grid-cols-3 gap-1.5 my-2">
      {[[1,3], [2,3], [2,3,4]].map(pattern => <button type="button" className="btn small"
        key={pattern.join()} aria-pressed={value === pattern.join('+')} onClick={() => apply(pattern)}>
        {pattern.join('+')}
      </button>)}
    </div>
    {cells.length === 5 && cells.every(t => !t.split) &&
      <button className="btn small w-full mb-2" title="左侧保留第一张，右侧四张分为两组上下拆分，可撤销"
        onClick={() => { setDraft(null); edit(tallLeft) }}>左 1 右 4</button>}
    <p className="setting-hint">每行 1–6 组，拆分算一组。多出的图片按最后一行的数量继续排。</p>
    {rows.length ? <p className="row-result setting-hint" role="status">
      当前 {rows.length} 行 · {rows.slice(0, 10).map(r => r.length).join(' + ')}{rows.length > 10 && ' …'}
    </p> : doc.poolAssetIds.length > 0 &&
      <button className="btn small w-full mt-2" onClick={() => edit(d => autoFill(d, assets))}>将素材排入画布</button>}
  </div>
}
