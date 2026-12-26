import { useLayoutEffect, useRef, type PointerEvent } from 'react'
import { useEditor } from '../state/editor.ts'
import { useGesture } from '../hooks/useGestures.ts'
import {
  addMark, annotationNames, defaultMark, editMark, findMark, frameFor, placeMarks,
  stretch, translateMark, type PlacedMark,
} from '../engine/annotations.ts'
import { paintAnnotation, type AnnotationGeometry } from '../engine/annotationInk.ts'
import type { Layout } from '../engine/layout.ts'
import './annotationLayer.css'

// Each overlay paints the same clipped paths as the full-size download. A tight
// bitmap avoids allocating a full paper at 2x per arrow on tall collages.
function Ink({ ink }: { ink: AnnotationGeometry }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { x, y, width, height } = ink.bounds
  useLayoutEffect(() => {
    const canvas = ref.current!
    const scale = Math.min(Math.max(2, window.devicePixelRatio), 4096 / Math.max(width, height),
      Math.sqrt(4_000_000 / (width * height)))
    const w = Math.max(1, Math.ceil(scale * width)), h = Math.max(1, Math.ceil(scale * height))
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.resetTransform()
    ctx.clearRect(0, 0, w, h)
    ctx.scale(w / width, h / height)
    ctx.translate(-x, -y)
    paintAnnotation(ctx, ink)
  }, [ink, x, y, width, height])
  return <canvas aria-hidden="true" ref={ref} style={{ width, height, left: x, top: y }}/>
}

function Target({ ink }: { ink: AnnotationGeometry }) {
  const { mark, x1, y1, x2, y2 } = ink
  const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1)
  const solid = mark.fill !== 'none' || mark.kind === 'text' || !!ink.bar
  if (mark.kind === 'ellipse') return <ellipse cx={x + w / 2} cy={y + h / 2}
    rx={Math.max(1, w / 2)} ry={Math.max(1, h / 2)} pointerEvents={solid ? 'all' : 'stroke'}/>
  if (mark.kind === 'rect' || mark.kind === 'text' || ink.bar) return <rect x={x} y={y}
    width={Math.max(2, w)} height={Math.max(2, h)} pointerEvents={solid ? 'all' : 'stroke'}/>
  return <line x1={x1} y1={y1} x2={x2} y2={y2} strokeLinecap="round" pointerEvents="stroke"/>
}

function Handles({ item, drag }: { item: PlacedMark; drag: (e: PointerEvent, item: PlacedMark, end: 1 | 2) => void }) {
  const { ink } = item
  const { x, y, width, height } = ink.bounds
  return <>
    <div className="mark-selection" style={{ left: x - 2, top: y - 2, width: width + 4, height: height + 4 }}/>
    {!ink.text && !ink.bar && ([1, 2] as const).map(i => <button key={i} type="button"
      className="mark-handle" aria-label={i === 1 ? '调整标注起点' : '调整标注终点'}
      style={{ left: i === 1 ? ink.x1 : ink.x2, top: i === 1 ? ink.y1 : ink.y2 }}
      onPointerDown={e => drag(e, item, i)}/>)}
  </>
}

function finishField() {
  // A prevented pointerdown on the paper doesn't normally blur text inputs.
  // Commit that edit first so a drag always has its own undo entry.
  const field = document.activeElement
  if (field instanceof HTMLElement && field.closest('[data-inspector]')) field.blur()
}

export function DrawingGuide() {
  const { drawing, onPaper, startDrawing } = useEditor()
  if (!drawing) return null
  return <div className="drawing-guide" role="status">
    <span>{drawing === 'text' ? '点击放置文字' : '拖动绘制' + annotationNames[drawing]} · {onPaper ? '整张画布' : '图内起笔随子图'}</span>
    <button type="button" onClick={() => startDrawing(null)}>取消</button>
  </div>
}

export function AnnotationLayer({ layout, showInspector, locked }: {
  layout: Layout; showInspector: () => void; locked: boolean
}) {
  const { doc, assets, activeMark, drawing, onPaper, edit, selectMark } = useEditor()
  const gesture = useGesture()
  const items = placeMarks(doc, layout, assets)
  const active = items.find(m => m.mark.id === activeMark)
  function editText(id: string) {
    selectMark(id)
    showInspector()
    requestAnimationFrame(() => {
      if (useEditor.getState().activeMark !== id) return
      const field = document.querySelector<HTMLTextAreaElement>('[data-mark-text]')
      field?.focus()
      field?.select()
    })
  }
  function create(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary || !drawing) return
    finishField()
    if (useEditor.getState().initial) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left, y = e.clientY - rect.top
    const owner = onPaper ? null : Object.values(layout.tiles).find(t =>
      x >= t.x && x <= t.x + t.width && y >= t.y && y <= t.y + t.height)?.id ?? null
    const frame = frameFor(layout, owner)
    const mark = defaultMark(drawing, frame, { x, y }, doc.settings)
    gesture(e, {
      move: (dx, dy, ev) => {
        if (Math.hypot(dx, dy) < 3) return
        const at = { x: x + dx, y: y + dy }
        const patch = mark.kind === 'text' ? defaultMark('text', frame, at, doc.settings, mark.id)
          : stretch(mark, frame, at, 2, ev.shiftKey)
        edit(d => editMark(d, mark.id, patch))
      },
      finish: () => {
        if (!findMark(useEditor.getState().doc, mark.id)) selectMark(null)
        else if (mark.kind === 'text') editText(mark.id)
        else selectMark(mark.id)
      },
    })
    edit(d => addMark(d, owner, mark))
  }
  function drag(e: PointerEvent, item: PlacedMark, end?: 1 | 2) {
    if (e.button !== 0 || !e.isPrimary) return
    finishField()
    if (useEditor.getState().initial) return
    const { ink, frame, mark } = item
    selectMark(mark.id)
    const x = end === 1 ? ink.x1 : ink.x2, y = end === 1 ? ink.y1 : ink.y2
    gesture(e, {
      move: (dx, dy, ev) => {
        const patch = end ? stretch(ink.mark, frame, { x: x + dx, y: y + dy }, end, ev.shiftKey)
          : translateMark(item, dx, dy)
        edit(d => editMark(d, mark.id, patch))
      },
    })
  }
  if (!items.length && !drawing) return null
  return <div data-marks="" className="mark-layer">
    {items.map(({ ink, mark }) => <Ink key={mark.id} ink={ink}/>)}
    {items.map(({ ink, mark }) => ink.bar?.error && <span key={'warn-' + mark.id}
      className="scale-invalid" style={{ left: ink.x1, top: ink.y1 }}>标尺需调整</span>)}
    {!locked && !drawing && <svg width="100%" height="100%" className="mark-targets">
      {items.map((item, i) => {
        const { ink, mark } = item
        const activate = () => mark.kind === 'text' ? editText(mark.id) : selectMark(mark.id)
        return <g role="button" tabIndex={0} key={mark.id} data-annotation={mark.id} data-owner={item.owner ?? 'paper'}
          aria-label={'移动' + (ink.bar ? '标尺' : annotationNames[mark.circle ? 'circle' : mark.kind]) + ' ' + (i + 1)}
          aria-pressed={activeMark === mark.id} strokeWidth={Math.max(12, ink.weight + 8)}
          onPointerDown={e => drag(e, item)} onDoubleClick={activate}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate() } }}>
          <Target ink={ink}/>
        </g>
      })}
    </svg>}
    {!locked && active && <Handles item={active} drag={drag}/>}
    {!locked && drawing && <div className="mark-draw" data-drawing={drawing} onPointerDown={create}/>}
  </div>
}
