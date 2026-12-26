import type { Annotation, Settings } from '../types/collage.ts'
import { clamp } from './cropMath.ts'
import { DEFAULT_PRINT, ptToUnits } from './print.ts'

export interface Frame { x: number; y: number; width: number; height: number }

// Measure and paint at the same reference size to avoid small-font rounding across surfaces.
const reference = 200
let measure: CanvasRenderingContext2D | null = null

function textLayout(mark: Annotation, frame: Frame, em: number, caption?: string) {
  const font = (mark.italic ? 'italic ' : '') + (mark.bold ? 'bold ' : '') +
    reference + 'px "' + mark.font + '", ' + (mark.font === 'Times New Roman' ? 'serif' : 'sans-serif')
  const lines = caption === undefined ? mark.text.split(/\r\n?|\n/) : [caption]
  if (typeof document !== 'undefined') measure ??= document.createElement('canvas').getContext('2d')
  if (measure) measure.font = font
  let left = 0, right = 0, top = 0.84, bottom = 0.24
  for (const line of lines) {
    const m = measure?.measureText(line)
    if (!m) {
      let width = 0
      for (const char of line) width += char.charCodeAt(0) >= 0x2e80 ? 1 : 0.65
      right = Math.max(right, width)
      continue
    }
    left = Math.max(left, m.actualBoundingBoxLeft / reference)
    right = Math.max(right, Math.max(m.width, m.actualBoundingBoxRight) / reference)
    top = Math.max(top, m.actualBoundingBoxAscent / reference)
    bottom = Math.max(bottom, m.actualBoundingBoxDescent / reference)
  }
  const pad = mark.fill === 'none' ? 0.05 : 0.14
  const advance = top + bottom + 0.14
  const w = left + right + 2 * pad
  const h = top + bottom + 2 * pad + (lines.length - 1) * advance
  // A scale caption must fit at the selected point size or report an error.
  const size = caption === undefined ? Math.min(em, frame.width / w, frame.height / h) : em
  return {
    font, lines, size, width: size * w, height: size * h, fitted: size < em * 0.99999,
    origin: (left + pad) * reference, baseline: (top + pad) * reference, advance: advance * reference,
  }
}

function scaleLayout(mark: Annotation, frame: Frame, em: number, weight: number, sourceScale?: number) {
  const { pixels, distance, length, unit } = mark.calibration!
  const label = length + ' ' + unit
  const caption = textLayout(mark, frame, em, label)
  const raw = length / distance * pixels * (sourceScale ?? 0)
  const valid = mark.kind === 'line' && ['nm', 'μm', 'mm', 'cm'].includes(unit) &&
    [pixels, distance, length, raw].every(v => Number.isFinite(v) && v > 0)
  const span = valid ? raw : 0
  const gap = 0.1 * em
  const contentHeight = caption.height + gap + weight
  let error: string | undefined
  if (!valid) error = '缺少有效的原图比例或标尺校准'
  // Ignore last-bit noise for exact fits (e.g. 0.1 / 0.3 × 900 = 300).
  else if (span - frame.width > 1e-9 * frame.width) error = '标尺过长，请减小标示长度'
  else if (caption.fitted || caption.width > frame.width || contentHeight > frame.height) error = '标尺文字或线宽超出图框'
  // Only spare padding can collapse. Bounds stay selectable even on errors.
  const width = Math.min(frame.width, Math.max(span, caption.width) + 2 * gap)
  const height = Math.min(frame.height, contentHeight + 2 * gap)
  return { label, span, error, width, height, caption, gap, padY: Math.max(0, (height - contentHeight) / 2) }
}

/** All coordinates, including clipped preview bounds, live in the output canvas. */
export function annotationGeometry(
  mark: Annotation, frame: Frame, canvasWidth: number, settings: Settings, sourceScale?: number,
) {
  const mm = (settings.print ?? DEFAULT_PRINT).widthMm
  const weight = ptToUnits(mark.weightPt, mm, canvasWidth)
  const scale = mark.calibration ? scaleLayout(mark, frame, ptToUnits(mark.sizePt, mm, canvasWidth), weight, sourceScale) : null
  const text = !scale && mark.kind === 'text' ? textLayout(mark, frame, ptToUnits(mark.sizePt, mm, canvasWidth)) : null
  const box = scale ?? text
  const right = frame.x + frame.width, bottom = frame.y + frame.height
  const x1 = frame.x + clamp(mark.x1 * frame.width, 0, Math.max(0, frame.width - (box?.width ?? 0)))
  const y1 = frame.y + clamp(mark.y1 * frame.height, 0, Math.max(0, frame.height - (box?.height ?? 0)))
  const x2 = box ? x1 + box.width : frame.x + clamp(mark.x2, 0, 1) * frame.width
  const y2 = box ? y1 + box.height : frame.y + clamp(mark.y2, 0, 1) * frame.height
  const bar = scale && {
    ...scale, x: x1 + Math.max(0, (scale.width - scale.span) / 2),
    y: y1 + scale.padY + scale.caption.height + scale.gap,
  }

  const count = mark.kind === 'double' ? 2 : mark.kind === 'arrow' ? 1 : 0
  const distance = Math.hypot(x2 - x1, y2 - y1)
  const ux = (x2 - x1) / (distance || 1), uy = (y2 - y1) / (distance || 1)
  const length = count ? Math.min(weight * 4.5, distance / count) : 0
  const radius = length * 0.45
  function head(x: number, y: number, direction: number) {
    return { x, y, bx: x - direction * length * ux, by: y - direction * length * uy }
  }
  const start = count === 2 ? head(x1, y1, -1) : null
  const end = count ? head(x2, y2, 1) : null

  // The triangular base extends perpendicular to the shaft. Leave one pixel for antialiasing.
  const dx = 1 + (box ? 0 : Math.max(weight / 2, Math.abs(uy) * radius))
  const dy = 1 + (box ? 0 : Math.max(weight / 2, Math.abs(ux) * radius))
  const x = Math.max(frame.x, Math.min(x1, x2) - dx)
  const y = Math.max(frame.y, Math.min(y1, y2) - dy)
  const bounds = {
    x, y, width: Math.min(right, Math.max(x1, x2) + dx) - x,
    height: Math.min(bottom, Math.max(y1, y2) + dy) - y,
  }
  return {
    mark, frame, bounds, x1, y1, x2, y2, weight, text, bar, fitted: text?.fitted ?? false,
    start, end, shaft: !count || distance > count * length,
    wingX: -uy * radius, wingY: ux * radius,
  }
}
export type AnnotationGeometry = ReturnType<typeof annotationGeometry>

export const patterns = { solid: [], dash: [4, 2.5], dot: [0, 2.5], 'dash-dot': [4, 2.5, 0, 2.5] }

export function paintAnnotation(ctx: CanvasRenderingContext2D, g: AnnotationGeometry): void {
  const { mark, frame, x1, y1, x2, y2, weight, bar, start, end, wingX, wingY } = g
  if (bar?.error) return
  const { kind, color, fill } = mark
  ctx.save()
  try {
    ctx.beginPath()
    ctx.rect(frame.x, frame.y, frame.width, frame.height)
    ctx.clip()
    ctx.fillStyle = fill === 'white' ? '#ffffff' : color + '26'
    const text = bar?.caption ?? g.text
    if (text) {
      const box = bar ?? text
      if (fill !== 'none') ctx.fillRect(x1, y1, box.width, box.height)
      ctx.fillStyle = color
      // Stroke caps and snapping would change the calibrated length.
      if (bar) ctx.fillRect(bar.x, bar.y, bar.span, weight)
      ctx.translate(x1 + (box.width - text.width) / 2, y1 + (bar?.padY ?? 0))
      ctx.scale(text.size / reference, text.size / reference)
      ctx.font = text.font
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      text.lines.forEach((line, i) => ctx.fillText(line, text.origin, text.baseline + i * text.advance))
      return
    }
    ctx.lineWidth = weight
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = color
    ctx.setLineDash(patterns[mark.dash].map(n => n * weight))
    ctx.lineDashOffset = 0
    ctx.beginPath()
    if (kind === 'rect' || kind === 'ellipse') {
      if (kind === 'rect') ctx.rect(x1, y1, x2 - x1, y2 - y1)
      else ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, 2 * Math.PI)
      if (fill !== 'none') ctx.fill()
      ctx.stroke()
      return
    }
    // A zero-length shaft with round caps would hide short arrowheads under a dot.
    if (g.shaft) {
      ctx.moveTo(start?.bx ?? x1, start?.by ?? y1)
      ctx.lineTo(end?.bx ?? x2, end?.by ?? y2)
      ctx.stroke()
    }
    ctx.fillStyle = color
    for (const tip of [start, end]) {
      if (!tip) continue
      ctx.beginPath()
      ctx.moveTo(tip.x, tip.y)
      ctx.lineTo(tip.bx + wingX, tip.by + wingY)
      ctx.lineTo(tip.bx - wingX, tip.by - wingY)
      ctx.closePath()
      ctx.fill()
    }
  } finally {
    ctx.restore()
  }
}
