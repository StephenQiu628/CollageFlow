import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { RotateCcw } from 'lucide-react'
import { useEditor } from '../state/editor.ts'
import type { PhotoTile, SvgAdjust } from '../types/collage.ts'
import { originalBlob } from '../storage/assetStore.ts'
import { useImageUrl } from '../hooks/useDetailPreview.ts'
import { buildSvg, svgStyle } from '../engine/svgText.ts'
import { reviewText } from '../engine/textReview.ts'
import { emptyAdjust, type TextTarget } from '../engine/svgAdjust.ts'
import { computeLayout } from '../engine/layout.ts'
import { clamp, computeImageDrawRect } from '../engine/cropMath.ts'
import { changeTile } from '../engine/document.ts'
import { Dialog } from './Dialog.tsx'

type Delta = SvgAdjust['offsets'][string]
interface Movement {
  id: string; pointer: number
  screenX: number; screenY: number; start: Delta
}

export function SvgAdjustDialog({ tile, initial, close }: { tile: PhotoTile; initial?: string; close: () => void }) {
  const { doc, assets, edit } = useEditor()
  const asset = assets[tile.assetId]
  const [draft, setDraft] = useState<SvgAdjust>(tile.svgAdjust ?? emptyAdjust)
  const [source, setSource] = useState('')
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState(initial ?? '')
  const area = useRef<HTMLDivElement>(null)
  const drag = useRef<Movement>()
  useEffect(() => {
    let live = true
    void originalBlob(asset.id).then(blob => blob.text()).then(text => { if (live) setSource(text) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [asset.id])
  const width = useMemo(() => {
    const r = computeLayout(doc, assets).tiles[tile.id]
    return computeImageDrawRect(r.width, r.height, asset.naturalWidth, asset.naturalHeight, tile.crop).imageWidth
  }, [doc, assets, asset, tile])
  const result = useMemo(() => {
    if (!source) return
    const style = svgStyle(asset, { ...tile, svgAdjust: draft }, width, doc.settings)
    try { return buildSvg(source, asset, style, true) } catch { return }
  }, [asset, source, tile, draft, doc.settings, width])
  const image = useImageUrl(result?.file)
  const targets = result?.targets ?? []
  const current = targets.find(t => t.id === selected) ?? targets[0]
  const { issues, summary, colliding } = reviewText(targets)
  function nextIssue() {
    if (!issues.length) return
    const index = issues.indexOf(current)
    const next = issues[(index + 1) % issues.length]
    setSelected(next.id)
    area.current?.querySelector<HTMLButtonElement>('[data-text-index="' + next.id + '"]')?.focus({ preventScroll: true })
  }
  const delta = (id: string): Delta => draft.offsets[id] ?? { x: 0, y: 0 }
  const setDelta = (id: string, x: number, y: number) => setDraft(d => {
    const offsets = { ...d.offsets }
    if (Math.abs(x) + Math.abs(y) < 1e-8) delete offsets[id]
    else offsets[id] = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) }
    return { ...d, offsets }
  })
  function start(e: PointerEvent<HTMLButtonElement>, id: string) {
    if (e.button || !e.isPrimary || drag.current) return
    e.preventDefault()
    e.currentTarget.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)
    setSelected(id)
    drag.current = { id, pointer: e.pointerId, screenX: e.clientX, screenY: e.clientY, start: delta(id) }
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    const box = area.current?.getBoundingClientRect()
    if (!d || d.pointer !== e.pointerId || !box) return
    setDelta(d.id, d.start.x + (e.clientX - d.screenX) / box.width, d.start.y + (e.clientY - d.screenY) / box.height)
  }
  function key(e: KeyboardEvent, t: TextTarget) {
    if (!e.key.startsWith('Arrow') || !area.current) return
    e.preventDefault()
    setSelected(t.id)
    const { x, y } = delta(t.id)
    const n = e.shiftKey ? 10 : 1
    const dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0
    const dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0
    setDelta(t.id, x + dx / area.current.clientWidth, y + dy / area.current.clientHeight)
  }
  function confirm() {
    if (JSON.stringify(draft) !== JSON.stringify(tile.svgAdjust ?? emptyAdjust)) {
      const svgAdjust = Object.keys(draft.offsets).length || draft.margin ? draft : undefined
      edit(d => changeTile(d, tile.id, { svgAdjust }))
    }
    close()
  }
  const ratio = asset.naturalWidth / asset.naturalHeight
  const error = failed || (!!source && !result)
  return <Dialog title="微调 SVG 文字" close={close}>
    <p className="source-note">显示旋转、裁切前的整张图。拖动文字或用方向键微调，只影响当前图块。</p>
    {error ? <p className="export-error" role="alert">无法读取文字位置，请检查 SVG 原图。</p> :
      !image ? <p>正在读取文字…</p> : <>
        <div className="source-preview">
          <div className="source-stage" ref={area} style={{ aspectRatio: ratio, width: 'min(100%, ' + ratio * 52 + 'dvh)' }}>
            <img alt={asset.name} draggable={false} src={image}/>
            {targets.map(t => <button key={t.id} className="text-target" aria-label={'移动文字 ' + (Number(t.id) + 1) + ' · ' + t.title}
              data-text-index={t.id} data-check={t.outside || colliding.has(t.id) ? 'review' : undefined}
              title={t.title} aria-pressed={t === current}
              style={{ left: t.x * 100 + '%', top: t.y * 100 + '%', width: t.width * 100 + '%', height: t.height * 100 + '%' }}
              onFocus={() => setSelected(t.id)} onPointerDown={e => start(e, t.id)} onPointerMove={move}
              onLostPointerCapture={() => { drag.current = undefined }} onKeyDown={e => key(e, t)}/>)}
          </div>
        </div>
        <div className="source-controls">
          {current && <div className="flex items-center gap-2">
            <select aria-label="选择 SVG 文字" value={current.id} className="paper-field"
              onChange={e => setSelected(e.target.value)}>
              {targets.map(t => <option key={t.id} value={t.id}>
                {Number(t.id) + 1} · {t.title}{t.outside ? '（可能越界）' : colliding.has(t.id) ? '（可能重叠）' : ''}
              </option>)}
            </select>
            <button className="btn small" disabled={!draft.offsets[current.id]} onClick={() => setDelta(current.id, 0, 0)}>
              <RotateCcw/>恢复位置</button>
          </div>}
          <label>图内留白<input type="range" aria-label="图内留白" min={0} max={30} value={draft.margin}
            onChange={e => setDraft({ ...draft, margin: e.target.valueAsNumber })}/><span>{draft.margin}%</span></label>
        </div>
        <div className="source-validation" role="status">
          {summary ? <p className="source-note warn">{summary}。可拖动文字或增加留白。
            {!!issues.length && <button className="text-action" onClick={nextIssue}>定位下一处</button>}
          </p> : <p className="source-note">{current ? '已检查 ' + targets.length + ' 处文字，未发现明显重叠或越界。'
            : '未识别出可单独移动的文字，可通过留白调整整图。'}</p>}
        </div>
      </>}
    <div className="dialog-foot flex items-center justify-end gap-2">
      <button className="link-btn mr-auto" onClick={() => setDraft(emptyAdjust)}><RotateCcw/>全部重置</button>
      <button className="btn" onClick={close}>取消</button>
      <button className="btn primary" disabled={error || !result} onClick={confirm}>应用调整</button>
    </div>
  </Dialog>
}
