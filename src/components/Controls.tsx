import { useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { useEditor } from '../state/editor.ts'
import { clamp } from '../engine/cropMath.ts'
import { DEFAULT_PRINT } from '../engine/print.ts'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  children: ReactNode
}
export function IconButton({ label, children, className = '', ...props }: ButtonProps) {
  return <button type="button" title={label} aria-label={label} className={'icon-btn ' + className} {...props}>
    {children}
  </button>
}

interface SliderProps {
  name: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (value: number) => void
  compact?: boolean
  disabled?: boolean
}
export function Slider({ name, value, min, max, step = 1, unit = 'px', onChange, compact, disabled }: SliderProps) {
  const { begin, commit, cancel } = useEditor.getState()
  const mmPerUnit = useEditor(({ doc: { settings } }) =>
    (settings.print ?? DEFAULT_PRINT).widthMm / settings.canvasWidth)
  const [draft, setDraft] = useState<string | null>(null)
  const update = () => {
    if (draft !== null && draft.trim() && Number.isFinite(Number(draft))) {
      onChange(clamp(Number((Math.round(Number(draft) / step) * step).toFixed(5)), min, max))
    }
    setDraft(null)
  }
  const field = compact ? <output>{value}{unit}</output> : <span className="value-input">
    <input aria-label={name + '数值'} inputMode={step < 1 ? 'decimal' : 'numeric'} value={draft ?? value}
      disabled={disabled} onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)}
      onBlur={update} onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); e.currentTarget.value = String(value) }
      }} />
    <span>{unit}</span>
  </span>
  return <div className={compact ? 'slider-row compact' : 'slider-row'}>
    <div className="flex items-center justify-between gap-2">
      <span>{name}{unit === 'px' && !compact && <span className="physical-hint">
        {Number((value * mmPerUnit).toFixed(2))} mm
      </span>}</span>{field}
    </div>
    <input type="range" min={min} max={max} step={step} value={value}
      aria-label={name} aria-valuetext={value + ' ' + unit} disabled={disabled}
      style={{ '--fill': (value - min) / (max - min) * 100 + '%' } as CSSProperties}
      onPointerDown={e => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); begin() } }}
      onPointerUp={commit} onLostPointerCapture={commit} onPointerCancel={cancel}
      onBlur={commit}
      onChange={e => onChange(e.target.valueAsNumber)} />
  </div>
}
