import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight, Bold, BringToFront, ChevronDown, Circle, Copy, Ellipse, Italic, MoveHorizontal, PencilRuler,
  Pipette, RectangleHorizontal, Ruler, SendToBack, Slash, Trash2, Type, X,
} from 'lucide-react'
import { addMark, addScale, annotationNames, duplicateMark, editMark, marks, placeMarks, reparentMark, scaleMark } from '../engine/annotations.ts'
import { labelMap } from '../engine/labels.ts'
import { computeLayout } from '../engine/layout.ts'
import { panels } from '../engine/panels.ts'
import { useEditor } from '../state/editor.ts'
import type { Annotation, AnnotationTool, CollageDocument, Typeface } from '../types/collage.ts'
import { IconButton, Slider } from './Controls.tsx'
import { ScaleDialog } from './ScaleDialog.tsx'
import './annotationSettings.css'

const tools = [
  ['line', Slash], ['arrow', ArrowUpRight], ['double', MoveHorizontal],
  ['circle', Circle], ['ellipse', Ellipse], ['rect', RectangleHorizontal], ['text', Type],
] as const
const dashes = [
  ['solid', '实线', ''], ['dash', '虚线', '6 4'], ['dot', '点线', '0 4'], ['dash-dot', '点划线', '6 4 0 4'],
] as const
const fills = [['none', '透明'], ['white', '白底'], ['tint', '浅色底']] as const
const colors = [['黑', '#111111'], ['白', '#ffffff'], ['红', '#cb2b26'], ['蓝', '#275ce7'], ['绿', '#087b58']]
const symbols = ['α', 'β', 'γ', 'Δ', 'μ', '±', '×', '°']
const extraSymbols = [
  ['下标数字', Array.from('₀₁₂₃₄₅₆₇₈₉')],
  ['上标数字', Array.from('⁰¹²³⁴⁵⁶⁷⁸⁹')],
  ['符号与单位', ['⁺', '⁻', '₊', '₋', '℃', '°C', '−', '·', '→', '⇌']],
] as const

function toolName(mark: Annotation) {
  if (mark.calibration) return '显微标尺'
  return annotationNames[mark.circle ? 'circle' : mark.kind]
}

function TextFields({ mark, set }: { mark: Annotation; set: (patch: Partial<Annotation>) => void }) {
  const composer = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const original = useRef(mark.text)
  const transaction = useRef<CollageDocument | null>(null)
  const [blank, setBlank] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  // Start on the first keystroke so merely focusing a label never opens a history group.
  function change(text: string) {
    const editor = useEditor.getState()
    if (!editor.initial) {
      transaction.current = editor.doc
      editor.begin()
    }
    const empty = !text.trim()
    setBlank(empty ? text : null)
    set({ text: empty ? original.current : text })
  }
  function finish() {
    const editor = useEditor.getState()
    if (transaction.current && editor.initial === transaction.current) editor.commit()
    transaction.current = null
  }
  useEffect(() => {
    // Sliders and canvas gestures open their own undo group on pointerdown, before normal blur.
    function outside(e: PointerEvent) {
      const active = document.activeElement
      if (!(active instanceof HTMLElement) || !composer.current?.contains(active)) return
      if (e.target instanceof Node && !composer.current.contains(e.target)) active.blur()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      finish()
    }
  }, [])
  function insert(symbol: string) {
    const el = field.current
    if (!el) return
    el.focus()
    if (el.value.length - (el.selectionEnd - el.selectionStart) + symbol.length > el.maxLength) return
    el.setRangeText(symbol, el.selectionStart, el.selectionEnd, 'end')
    change(el.value)
  }
  const symbolButton = (s: string) => <button key={s} type="button" title={'插入 ' + s}
    aria-label={'插入 ' + s} onClick={() => insert(s)}>{s}</button>
  return <>
    <div ref={composer} className="mark-composer" onFocus={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) original.current = mark.text
    }} onBlur={e => {
      if (e.currentTarget.contains(e.relatedTarget)) return
      finish()
      setBlank(null)
    }} onKeyDown={e => {
      if (e.key === 'Backspace' || e.key === 'Delete') e.stopPropagation()
    }}>
      <textarea ref={field} data-mark-text="" className="paper-field" aria-label="标注文字" rows={2}
        maxLength={400} placeholder={blank === null ? '输入文字，回车换行' : '留空将恢复原文'}
        value={blank ?? mark.text} onChange={e => change(e.currentTarget.value)}/>
      <div style={{ fontFamily: mark.font }} onMouseDown={e => e.preventDefault()}>
        <div className="mark-symbols" role="group" aria-label="常用符号">{symbols.map(symbolButton)}</div>
        <button type="button" className="link-btn mark-more" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>上下标与单位<ChevronDown/></button>
        {expanded && extraSymbols.map(([name, items]) => <div key={name} className="mark-symbols extra"
          role="group" aria-label={name}>{items.map(symbolButton)}</div>)}
      </div>
    </div>
    <div className="flex items-center gap-1.5">
      <select className="paper-field" aria-label="标注字体" value={mark.font}
        onChange={e => set({ font: e.target.value as Typeface })}>
        {['Arial', 'Times New Roman', 'Helvetica'].map(font => <option key={font}>{font}</option>)}
      </select>
      <IconButton label="标注加粗" aria-pressed={mark.bold} onClick={() => set({ bold: !mark.bold })}><Bold/></IconButton>
      <IconButton label="标注斜体" aria-pressed={mark.italic} onClick={() => set({ italic: !mark.italic })}><Italic/></IconButton>
    </div>
    <Slider name="标注字号" min={3} max={72} step={0.1} unit="pt" value={mark.sizePt} onChange={sizePt => set({ sizePt })}/>
  </>
}

export function AnnotationSettings({ dismiss }: { dismiss: () => void }) {
  const [calibrating, setCalibrating] = useState<'new' | 'edit' | null>(null)
  const { doc, assets, activeMark, drawing, onPaper, startDrawing, selectMark, edit } = useEditor()
  const empty = !doc.columns.some(c => c.tiles.length)
  const all = marks(doc)
  const current = all.find(m => m.mark.id === activeMark)
  const mark = current?.mark
  const siblings = all.filter(m => m.owner === current?.owner)
  const tiles = panels(doc, 'row')
  const names = labelMap(doc)
  const numbers = new Map(tiles.map((t, i) => [t.id, i + 1]))
  const placed = useMemo(() => activeMark && !empty
    ? placeMarks(doc, computeLayout(doc, assets), assets).find(item => item.mark.id === activeMark)
    : undefined, [doc, assets, activeMark, empty])
  function start(tool: AnnotationTool) {
    startDrawing(tool)
    dismiss()
  }
  function locate(id: string) {
    selectMark(id || null)
    if (id) requestAnimationFrame(() => {
      document.querySelector('[data-annotation="' + CSS.escape(id) + '"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  function set(patch: Parameters<typeof editMark>[2]) {
    if (activeMark) edit(d => editMark(d, activeMark, patch))
  }
  function duplicate() {
    if (!placed) return
    const copy = duplicateMark(placed)
    edit(d => addMark(d, placed.owner, copy))
    selectMark(copy.id)
  }
  return <>
    <section>
      <div className="side-heading flex items-center justify-between">
        <h2 className="flex items-center gap-2"><PencilRuler/>标注工具</h2>
        {drawing && <button className="link-btn" onClick={() => startDrawing(null)}>取消绘制</button>}
      </div>
      <div className="inspector-body mark-tools">
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="新标注范围">
          <button className="btn small" aria-pressed={!onPaper} onClick={() => useEditor.setState({ onPaper: false })}>随子图</button>
          <button className="btn small" aria-pressed={onPaper} onClick={() => useEditor.setState({ onPaper: true })}>整张画布</button>
        </div>
        <div className="mark-instruments" role="group" aria-label="绘制工具">
          {tools.map(([tool, Icon]) => {
            const label = (tool === 'text' ? '添加' : '绘制') + annotationNames[tool]
            return <button type="button" key={tool} aria-label={label} title={label} disabled={empty}
              aria-pressed={tool === drawing} className="btn small" onClick={() => start(tool)}>
              <Icon/>{annotationNames[tool]}
            </button>
          })}
          <button type="button" aria-label="显微标尺" className="btn small" disabled={empty} aria-haspopup="dialog"
            title="输入主图的原始标定，添加显微标尺" onClick={() => {
              if (drawing) startDrawing(null)
              setCalibrating('new')
            }}><Ruler/>标尺</button>
        </div>
        <p className="setting-hint">{empty ? '先在画布上放入图片，即可添加标注。' : <>
          {onPaper ? '可跨子图绘制，位置相对整张画布。' : '图内起笔随子图，留白处起笔属于画布。'}<br/>
          拖动绘制，单击放置。按住 Shift 限制角度或比例，按 Esc 取消。
        </>}</p>
      </div>
    </section>
    {!!all.length && <section>
      <div className="side-heading flex items-center justify-between">
        <h2>{mark ? toolName(mark) + '属性' : '图中标注'}</h2>
        {mark && <IconButton label="取消选择标注" onClick={() => selectMark(null)}><X/></IconButton>}
      </div>
      <div className="inspector-body mark-properties">
        <select className="paper-field" aria-label="选择标注" value={activeMark ?? ''} onChange={e => locate(e.target.value)}>
          <option value="">选择标注（{all.length}）</option>
          {all.map(({ mark: m, owner }, i) => {
            const title = m.calibration ? '标尺 ' + m.calibration.length + ' ' + m.calibration.unit :
              m.kind === 'text' ? m.text.replace(/\s+/g, ' ').trim().slice(0, 16) : ''
            return <option value={m.id} key={m.id}>{i + 1}. {owner ? '子图 ' + numbers.get(owner) : '画布'} · {title || toolName(m)}</option>
          })}
        </select>
        {mark && <div key={mark.id} className="mark-fields">
          {mark.calibration ? <>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs">{mark.calibration.pixels} px = {mark.calibration.distance} {mark.calibration.unit}</span>
              <button className="link-btn shrink-0" aria-haspopup="dialog" onClick={() => setCalibrating('edit')}>修改标定</button>
            </div>
            {placed?.ink.bar?.error && <p className="setting-hint warn" role="alert">{placed.ink.bar.error}</p>}
            <Slider name="标尺字号" min={3} max={36} step={0.1} unit="pt" value={mark.sizePt} onChange={sizePt => set({ sizePt })}/>
            {placed?.overInset ? <p className="setting-hint warn" role="alert">标尺与小图重叠，请将标尺拖回主图。</p>
              : <p className="setting-hint">按主图标定换算。拖动可移位，勿盖在放大图上。</p>}
          </> : <label className="flex items-center gap-2 text-xs">
            <span>归属</span>
            <select className="paper-field min-w-0" aria-label="标注归属" value={current.owner ?? ''}
              onChange={e => {
                const owner = e.currentTarget.value || null
                edit(d => reparentMark(d, computeLayout(d, assets), mark.id, owner))
                locate(mark.id)
              }}>
              <option value="">整张画布</option>
              {tiles.map((t, i) => <option key={t.id} value={t.id}>
                {names[t.id] ? '子图 ' + names[t.id] : '子图 ' + (i + 1)} · {assets[t.assetId].name}
              </option>)}
            </select>
          </label>}
          {mark.kind === 'text' ? <>
            <TextFields mark={mark} set={set}/>
            {placed?.ink.fitted && <p className="setting-hint warn" role="status">文字已缩小以适应范围，可换行或减小字号。</p>}
          </> : <>
            <Slider name="标注线宽" min={0.25} max={12} step={0.25} unit="pt" value={mark.weightPt}
              onChange={weightPt => set({ weightPt })}/>
            {!mark.calibration && <div className="mark-dashes grid grid-cols-4 gap-1.5" role="group" aria-label="标注线型">
              {dashes.map(([dash, title, pattern]) => <button key={dash} className="btn small" title={title}
                aria-label={title} aria-pressed={mark.dash === dash} onClick={() => set({ dash })}>
                <svg viewBox="0 0 36 8" aria-hidden="true">
                  <path d="M2 4h32" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={pattern || undefined}/>
                </svg>
              </button>)}
            </div>}
          </>}
          <div className="mark-colors flex items-center justify-between" role="group" aria-label="标注配色">
            {colors.map(([name, color]) => <button key={color} className="swatch" title={name + '色'} aria-label={name + '色'}
              style={{ background: color }} aria-pressed={mark.color.toLowerCase() === color} onClick={() => set({ color })}/>)}
            <label className="custom-color" title={'自定义标注颜色 ' + mark.color.toUpperCase()}
              style={{ boxShadow: 'inset 0 -4px 0 ' + mark.color }}>
              <Pipette/><input type="color" aria-label="标注颜色" value={mark.color} onChange={e => set({ color: e.target.value })}/>
            </label>
          </div>
          {(mark.calibration || ['text', 'rect', 'ellipse'].includes(mark.kind)) && <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="标注底色">
            {fills.map(([fill, name]) => <button key={fill} className="btn small" aria-pressed={mark.fill === fill}
              onClick={() => set({ fill })}>{name}</button>)}
          </div>}
          {(mark.calibration || mark.kind === 'text') && mark.fill === 'white' && mark.color.toLowerCase() === '#ffffff' &&
            <p className="setting-hint warn mark-contrast" role="alert">白底白字无法辨认。
              <button type="button" className="text-action" onClick={() => set({ color: '#111111' })}>改为黑字</button>
            </p>}
          <div className="mark-actions grid grid-cols-2 gap-1.5">
            <button className="btn small" aria-label="标注置顶" title="在同一范围内置顶"
              disabled={siblings.at(-1)?.mark === mark} onClick={() => set('front')}><BringToFront/>置顶</button>
            <button className="btn small" aria-label="标注置底" title="在同一范围内置底"
              disabled={siblings[0]?.mark === mark} onClick={() => set('back')}><SendToBack/>置底</button>
            <button className="btn small" aria-label="复制标注" disabled={!placed} onClick={duplicate}><Copy/>复制</button>
            <button className="btn small danger-text" aria-label="删除标注" onClick={() => set('remove')}><Trash2/>删除</button>
          </div>
        </div>}
      </div>
    </section>}
    {calibrating && createPortal(<ScaleDialog item={calibrating === 'edit' ? placed : undefined}
      close={() => setCalibrating(null)} apply={(owner, calibration) => {
        if (calibrating === 'edit' && mark?.calibration) set({ calibration })
        else {
          const layout = computeLayout(doc, assets)
          const frame = layout.tiles[owner]
          if (!frame) return
          const next = scaleMark(frame, doc.settings, calibration)
          edit(d => addScale(d, layout, assets, owner, next))
          locate(next.id)
        }
        setCalibrating(null)
        dismiss()
      }}/>, document.body)}
  </>
}
