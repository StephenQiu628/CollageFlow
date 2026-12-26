import { useLayoutEffect, useRef } from 'react'
import { paintLabel, placeLabel } from '../engine/labels.ts'
import { changeTile } from '../engine/document.ts'
import { clamp } from '../engine/cropMath.ts'
import type { TileRect } from '../engine/layout.ts'
import { useGesture } from '../hooks/useGestures.ts'
import { useEditor } from '../state/editor.ts'
import type { PhotoTile } from '../types/collage.ts'

export function PanelNumber({ tile, rect, text, scale, cropping }: {
  tile: PhotoTile; rect: TileRect; text: string; scale: number; cropping: boolean
}) {
  const { doc, edit, select, setTab } = useEditor()
  const start = useGesture()
  const ref = useRef<HTMLCanvasElement>(null)
  const box = placeLabel(doc.settings, tile, rect, doc.settings.canvasWidth * scale, text)
  const { width, height, localX, localY, dx, dy } = box
  const focus = () => { select(tile.id); setTab('labels') }
  const move = (x: number, y: number) => {
    const position = {
      x: dx ? clamp((localX + x) / dx, 0, 1) : 0,
      y: dy && !box.style.outside ? clamp((localY + y) / dy, 0, 1) : tile.label?.position?.y ?? 0,
    }
    edit(d => changeTile(d, tile.id, { label: { ...tile.label, position } }))
  }
  useLayoutEffect(() => {
    const canvas = ref.current!
    const density = Math.min(4, Math.max(2, window.devicePixelRatio))
    canvas.width = Math.min(4096, Math.max(1, Math.ceil(width * density)))
    canvas.height = Math.min(1024, Math.max(1, Math.ceil(height * density)))
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.scale(canvas.width / width, canvas.height / height)
      paintLabel(ctx, box)
    }
  }, [width, height, box.style, box.size, text])
  return <button type="button" className="panel-number" data-label={text} aria-label={'编辑子图编号 ' + text}
    disabled={cropping} aria-pressed={!!tile.label?.position}
    title={box.style.outside ? '左右拖动编号，双击恢复默认位置' : '拖动编号，双击恢复默认位置'}
    style={{ left: box.x - rect.x, top: box.y - rect.y, width, height }}
    onClick={focus} onPointerDown={e => {
      if (e.button !== 0) return
      focus()
      e.currentTarget.focus({ preventScroll: true })
      start(e, { move })
    }}
    onDoubleClick={() => {
      if (tile.label?.position) edit(d => changeTile(d, tile.id, { label: { ...tile.label, position: undefined } }))
    }}
    onKeyDown={e => {
      const step = e.shiftKey ? 10 : 1
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        edit(d => changeTile(d, tile.id, { label: { ...tile.label, hidden: true } }))
        return
      }
      if (e.key.startsWith('Arrow')) {
        e.preventDefault()
        focus()
        move(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0)
      }
    }}>
    <canvas ref={ref} style={{ width, height }} aria-hidden="true"/>
  </button>
}
