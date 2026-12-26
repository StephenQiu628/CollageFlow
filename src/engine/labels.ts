import type { CollageDocument, PanelLabels, PhotoTile, Settings } from '../types/collage.ts'
import type { TileRect } from './layout.ts'
import { panels } from './panels.ts'
import { DEFAULT_PRINT, ptToUnits } from './print.ts'
import { clamp } from './cropMath.ts'

export const defaultLabels: PanelLabels = {
  enabled: false, series: 'lower', wrapper: 'round', start: 1, order: 'row',
  sizePt: 9, font: 'Arial', bold: true, italic: false, corner: 'tl',
  outside: true, inset: 8, color: '#000000', backing: 'none',
}

const numerals = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
  [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
] as const

export function sequence(n: number, series: PanelLabels['series']) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('序号必须为正整数')
  let s = ''
  if (series === 'number') return String(n)
  if (series === 'roman' || series === 'roman-upper') {
    if (n > 3999) return String(n)
    for (const [v, digit] of numerals) {
      while (n >= v) { s += digit; n -= v }
    }
    return series === 'roman' ? s : s.toUpperCase()
  }
  while (n) {
    n--
    s = String.fromCharCode(97 + n % 26) + s
    n = Math.floor(n / 26)
  }
  return series === 'lower' ? s : s.toUpperCase()
}

export function formatLabel(n: number, series: PanelLabels['series'], wrapper: PanelLabels['wrapper']) {
  const s = sequence(n, series)
  return { none: s, round: '(' + s + ')', square: '[' + s + ']', dot: s + '.', right: s + ')' }[wrapper]
}

/** Manual labels occupy their own position. Skipped panels leave no gaps. */
export function labelMap(doc: CollageDocument) {
  const settings = doc.settings.labels
  const result: Record<string, string> = Object.create(null)
  if (settings?.enabled) {
    let n = settings.start
    for (const t of panels(doc, settings.order)) {
      if (t.label?.hidden) continue
      result[t.id] = t.label?.text || formatLabel(n, settings.series, settings.wrapper)
      n++
    }
  }
  return result
}

export function labelBand(settings: Settings, width = settings.canvasWidth) {
  const l = settings.labels
  if (!l?.enabled || !l.outside) return 0
  return ptToUnits(l.sizePt, (settings.print ?? DEFAULT_PRINT).widthMm, width) * 1.45
}

export function fontName(l: PanelLabels, size: number) {
  return (l.italic ? 'italic ' : '') + (l.bold ? 'bold ' : '') + size + 'px "' + l.font +
    '", ' + (l.font === 'Times New Roman' ? 'serif' : 'sans-serif')
}

interface Ink { left: number; right: number; top: number; bottom: number }
const measurements = new Map<string, Ink>()
let context: CanvasRenderingContext2D | null
function metrics(l: PanelLabels, text: string): Ink {
  const font = fontName(l, 200)
  const key = font + '\n' + text
  const cached = measurements.get(key)
  if (cached) return cached
  if (typeof document !== 'undefined') context ??= document.createElement('canvas').getContext('2d')
  if (!context) return { left: 0, right: text.length * 0.65, top: 0.84, bottom: 0.23 }
  context.font = font
  const m = context.measureText(text)
  // A common baseline keeps (a), (b) and (g) aligned independently of descenders.
  const ink = {
    left: Math.max(0, m.actualBoundingBoxLeft / 200),
    right: Math.max(m.width, m.actualBoundingBoxRight) / 200,
    top: Math.max(0.84, m.actualBoundingBoxAscent / 200),
    bottom: Math.max(0.24, m.actualBoundingBoxDescent / 200),
  }
  if (measurements.size > 512) measurements.clear()
  measurements.set(key, ink)
  return ink
}

/** Absolute layout coordinates. A manual position lives in the available travel, so
 * even labels moved to an edge stay inside after a resize, rotation or format change. */
export function placeLabel(
  settings: Settings, tile: PhotoTile, rect: TileRect, width: number, text: string,
) {
  const l = settings.labels ?? defaultLabels
  const em = ptToUnits(l.sizePt, (settings.print ?? DEFAULT_PRINT).widthMm, width)
  const areaHeight = l.outside ? labelBand(settings, width) : rect.height
  const areaY = l.outside ? (rect.slotY ?? rect.y - areaHeight) : rect.y
  const ink = metrics(l, text)
  const px = l.backing === 'none' ? 0.04 : 0.20
  const py = l.backing === 'none' ? 0.04 : 0.08
  const w = ink.left + ink.right + px * 2
  const h = ink.top + ink.bottom + py * 2
  const size = Math.min(em, rect.width / w, areaHeight / h)
  const boxWidth = w * size
  const boxHeight = h * size
  const dx = Math.max(0, rect.width - boxWidth)
  const dy = Math.max(0, areaHeight - boxHeight)
  const inset = l.inset * width / settings.canvasWidth
  const position = tile.label?.position
  const right = l.corner.endsWith('r')
  const bottom = l.corner.startsWith('b')
  const x = position ? dx * clamp(position.x, 0, 1) :
    right ? dx - Math.min(inset, dx / 2) : Math.min(inset, dx / 2)
  const y = l.outside ? dy / 2 : position ? dy * clamp(position.y, 0, 1) :
    bottom ? dy - Math.min(inset, dy / 2) : Math.min(inset, dy / 2)
  return {
    text, x: rect.x + x, y: areaY + y, width: boxWidth, height: boxHeight, dx, dy, localX: x, localY: y,
    originX: (ink.left + px) * size, baseline: (ink.top + py) * size, size,
    fitted: size < em * 0.99999, style: l,
  }
}
export type LabelBox = ReturnType<typeof placeLabel>

export function paintLabel(ctx: CanvasRenderingContext2D, box: LabelBox) {
  ctx.save()
  const { style, width, height, size } = box
  if (style.backing !== 'none') {
    ctx.fillStyle = style.backing === 'white' ? '#ffffff' : '#000000'
    ctx.fillRect(0, 0, width, height)
  }
  // Use a constant font size on both surfaces to avoid small-font rounding.
  ctx.scale(size / 200, size / 200)
  ctx.font = fontName(style, 200)
  ctx.fillStyle = style.color
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(box.text, box.originX * 200 / size, box.baseline * 200 / size)
  ctx.restore()
}
