import { useMemo, useState } from 'react'
import { Ruler } from 'lucide-react'
import { annotationGeometry } from '../engine/annotationInk.ts'
import { scaleMark, sourceScale, type PlacedMark } from '../engine/annotations.ts'
import { labelMap } from '../engine/labels.ts'
import { computeLayout } from '../engine/layout.ts'
import { panels } from '../engine/panels.ts'
import { useEditor } from '../state/editor.ts'
import type { Calibration } from '../types/collage.ts'
import { Dialog } from './Dialog.tsx'
import { ScaleMeasure } from './ScaleMeasure.tsx'
import './scaleDialog.css'

interface ScaleDialogProps {
  item?: PlacedMark
  close: () => void
  apply: (owner: string, calibration: Calibration) => void
}

const units: Calibration['unit'][] = ['nm', 'μm', 'mm', 'cm']
const display = (value: number) => String(Number(value.toPrecision(5)))
const fields = [['pixels', '标定像素数'], ['distance', '标定长度'], ['length', '标尺长度']] as const
const draftFor = (c?: Calibration) => ({
  pixels: c ? String(c.pixels) : '', distance: c ? String(c.distance) : '',
  length: c ? String(c.length) : '', unit: c?.unit ?? 'μm',
})

export function ScaleDialog({ item, close, apply }: ScaleDialogProps) {
  const { doc, assets, selected } = useEditor()
  const choices = useMemo(() => {
    const labels = labelMap(doc)
    return panels(doc, 'row').flatMap((tile, i) => {
      const asset = assets[tile.assetId]
      if (!asset || asset.pdf || asset.svg || asset.mimeType.split(';')[0].trim().toLowerCase() === 'image/svg+xml') return []
      const name = '子图 ' + (labels[tile.id] || (i + 1)) + ' · ' + asset.name
      return [{ tile, asset, name }]
    })
  }, [doc, assets])
  const existing = item?.mark.calibration
  const [owner, setOwner] = useState(() => existing ? item.owner
    : (choices.find(c => c.tile.id === selected) ?? choices[0])?.tile.id)
  const [draft, setDraft] = useState(() => draftFor(existing))
  const choice = choices.find(c => c.tile.id === owner)
  const diagonal = choice ? Math.hypot(choice.asset.naturalWidth, choice.asset.naturalHeight) : 0
  const calibration: Calibration = {
    pixels: Number(draft.pixels), distance: Number(draft.distance), length: Number(draft.length), unit: draft.unit,
  }
  const invalid = fields.find(([key]) => {
    const value = calibration[key]
    return draft[key] && (!Number.isFinite(value) || (key === 'pixels'
      ? value < 1 || value > diagonal : value < 1e-8 || value > 1e8))
  })
  const complete = fields.every(([key]) => draft[key] !== '')
  function preview() {
    if (!choice || invalid || !complete) return
    const { tile, asset } = choice
    const layout = computeLayout(doc, assets)
    const frame = layout.tiles[tile.id]
    const mark = existing ? { ...item.mark, calibration } : scaleMark(frame, doc.settings, calibration, 'preview')
    const { bar } = annotationGeometry(mark, frame, layout.totalWidth, doc.settings, sourceScale(tile, frame, asset))
    if (!bar) return
    const pixels = calibration.length / calibration.distance * calibration.pixels
    const fraction = bar.span / frame.width
    // Preserve a small overrun instead of reporting 100% beside a length warning.
    const percent = Number((fraction * 100).toPrecision(bar.error && Math.abs(fraction - 1) < 1e-5 ? 10 : 5))
    return { pixels, fraction, percent, error: bar.error }
  }
  const result = preview()
  const warning = invalid ? (invalid[0] === 'pixels'
    ? '标定像素数至少为 1 px，且不能超过原图对角线（约 ' + display(diagonal) + ' px）。'
    : invalid[1] + '须在 10⁻⁸ 到 10⁸ ' + draft.unit + ' 之间。') : result?.error
  const ready = !!result && !warning
  return <Dialog title="显微标尺标定" close={close}>
    <form className="scale-dialog" onSubmit={e => {
      e.preventDefault()
      if (ready && choice) apply(choice.tile.id, calibration)
    }}>
      {choice ? <div className="scale-workspace">
        <ScaleMeasure key={choice.tile.id} asset={choice.asset} value={draft.pixels}
          change={pixels => setDraft(old => ({ ...old, pixels }))}/>
        <div className="scale-form">
          <div className="scale-source">
            <label>标尺子图
              <select aria-label="标尺子图" value={choice.tile.id} disabled={!!existing}
                title={choice.name} onChange={existing ? undefined : e => {
                  setOwner(e.currentTarget.value)
                  setDraft(draftFor())
                }}>
                {choices.map(c => <option key={c.tile.id} value={c.tile.id}>{c.name}</option>)}
              </select>
            </label>
            <span>原图 {choice.asset.naturalWidth} × {choice.asset.naturalHeight} px</span>
          </div>
          <p>拉线或手动填写像素数，在「标定长度」输入这段距离的已知实际长度。再设置希望显示的标尺长度。</p>
          <div className="scale-values">
            {fields.map(([key, name]) => <div key={key}>
              <label>{name}
                <input aria-label={name} type="number" inputMode="decimal" required step="any"
                  min={key === 'pixels' ? 1 : 1e-8} max={key === 'pixels' ? diagonal : 1e8}
                  aria-invalid={invalid?.[0] === key} value={draft[key]}
                  onChange={e => setDraft({ ...draft, [key]: e.currentTarget.value })}/>
              </label>
              {key === 'distance' ? <select aria-label="标定单位" value={draft.unit}
                onChange={e => setDraft({ ...draft, unit: e.currentTarget.value as Calibration['unit'] })}>
                {units.map(unit => <option key={unit}>{unit}</option>)}
              </select> : <span>{key === 'pixels' ? 'px' : draft.unit}</span>}
            </div>)}
          </div>
          <div className="scale-readout" aria-live="polite">
            {result ? <>
              <div>水平标尺约合原图 <strong>{display(result.pixels)} px</strong>，占当前子图宽度的 <strong>{result.percent}%</strong>。</div>
              {!warning && <div className="scale-track" aria-hidden="true">
                <div style={{ width: result.fraction * 100 + '%' }}/>
              </div>}
            </> : !warning && '填写以上三项后，可预览水平标尺的长度。'}
            {warning && <div className="scale-warning" role="alert">{warning}</div>}
          </div>
          <p className="scale-note">假定原图为方形像素。导出 DPI 不能用于标定，标尺仅适用于主图，不用于局部放大图。</p>
        </div>
      </div> : <p role="status">{existing ? '这条标尺的原始子图不可用。'
        : '请先在画布中添加一张位图作为主图。SVG 和局部放大图无法标定。'}</p>}
      <div className="dialog-foot flex justify-end gap-2.5">
        <button type="button" className="btn" onClick={close}>取消</button>
        <button type="submit" className="btn primary" disabled={!ready}><Ruler/>{existing ? '更新标尺' : '添加标尺'}</button>
      </div>
    </form>
  </Dialog>
}
