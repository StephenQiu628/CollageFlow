import type { Annotation, AnnotationTool, AssetsMap, Calibration, CollageDocument, PhotoAsset, PhotoTile, Settings, Typeface } from '../types/collage.ts'
import { clamp, computeImageDrawRect } from './cropMath.ts'
import { changeTile, findTile } from './document.ts'
import { panels } from './panels.ts'
import { insetGeometry } from './insets.ts'
import type { Layout } from './layout.ts'
import { annotationGeometry, type Frame } from './annotationInk.ts'

export type MarkRef = { mark: Annotation; owner: string | null }
export const annotationNames: Record<AnnotationTool, string> = {
  line: '直线', arrow: '箭头', double: '双向箭头', circle: '圆形', ellipse: '椭圆', rect: '矩形', text: '文字',
}
export function marks(doc: CollageDocument): MarkRef[] {
  return [
    ...panels(doc, 'row').flatMap(t => (t.annotations ?? []).map(mark => ({ owner: t.id, mark }))),
    ...(doc.annotations ?? []).map(mark => ({ owner: null, mark })),
  ]
}
export function findMark(doc: CollageDocument, id: string | null) {
  return id ? marks(doc).find(ref => ref.mark.id === id) : undefined
}

/** Batch typesetting is explicit. Leave each note's emphasis, wording,
 * placement, background and colour alone, including notes on split partners. */
export function typesetNotes(doc: CollageDocument, sizePt: number, font: Typeface | 'original') {
  function adjust(list?: Annotation[]) {
    return list?.map(m => m.kind === 'text' || m.calibration ? { ...m, sizePt, font: font === 'original' ? m.font : font } : m)
  }
  function panel(tile: PhotoTile): PhotoTile {
    const split = tile.split
    if (!tile.annotations && !split) return tile
    return { ...tile, ...(tile.annotations && { annotations: adjust(tile.annotations) }),
      ...(split && { split: { ...split, second: panel(split.second) } }) }
  }
  if (!marks(doc).some(({ mark: m }) => (m.kind === 'text' || m.calibration) &&
    (m.sizePt !== sizePt || (font !== 'original' && m.font !== font)))) return doc
  return { ...doc, ...(doc.annotations && { annotations: adjust(doc.annotations) }),
    columns: doc.columns.map(c => ({ ...c, tiles: c.tiles.map(panel) })) }
}

function list(doc: CollageDocument, owner: string | null) {
  return (owner ? findTile(doc, owner)?.annotations : doc.annotations) ?? []
}
function assign(doc: CollageDocument, owner: string | null, values: Annotation[]) {
  const annotations = values.length ? values : undefined
  return owner ? changeTile(doc, owner, { annotations }) : { ...doc, annotations }
}

export function addMark(doc: CollageDocument, owner: string | null, mark: Annotation) {
  if (findMark(doc, mark.id) || (owner && !findTile(doc, owner)) || (!owner && mark.calibration)) return doc
  return assign(doc, owner, [...list(doc, owner), mark])
}
export function editMark(doc: CollageDocument, id: string, patch: Partial<Annotation> | 'remove' | 'front' | 'back') {
  const ref = findMark(doc, id)
  if (!ref) return doc
  const { owner, mark } = ref
  const values = list(doc, owner)
  if (typeof patch !== 'string') {
    if (Object.entries(patch).every(([key, value]) => mark[key as keyof Annotation] === value)) return doc
    return assign(doc, owner, values.map(m => m === mark ? { ...m, ...patch, id } : m))
  }
  if ((patch === 'front' && values.at(-1) === mark) || (patch === 'back' && values[0] === mark)) return doc
  const rest = values.filter(m => m !== mark)
  if (patch === 'front') rest.push(mark)
  if (patch === 'back') rest.unshift(mark)
  return assign(doc, owner, rest)
}

const unit = (n: number) => clamp(n, 0, 1)
const isLine = (m: Annotation) => m.kind === 'line' || m.kind === 'arrow' || m.kind === 'double'
const normalizedX = (frame: Frame, x: number) => unit((x - frame.x) / frame.width)
const normalizedY = (frame: Frame, y: number) => unit((y - frame.y) / frame.height)
export type XY = { x: number; y: number }
export function frameFor(layout: Layout, owner: string | null): Frame {
  return owner ? layout.tiles[owner] : { x: 0, y: 0, width: layout.totalWidth, height: layout.totalHeight }
}

export function defaultMark(tool: AnnotationTool, frame: Frame, at: XY, settings: Settings, id = crypto.randomUUID() as string): Annotation {
  const x1 = normalizedX(frame, at.x), y1 = normalizedY(frame, at.y)
  const line = ['line','arrow','double'].includes(tool)
  const text = tool === 'text'
  const span = Math.min(frame.width, frame.height) * (line ? .32 : .23)
  const svg = settings.svgText
  return {
    id, kind: tool === 'circle' ? 'ellipse' : tool, ...(tool === 'circle' && { circle: true }),
    x1, y1, x2: text ? x1 : unit(x1 + (x1 > .65 ? -1 : 1) * span * (tool === 'ellipse' ? 1.35 : 1) / frame.width),
    y2: line || text ? y1 : unit(y1 + (y1 > .65 ? -1 : 1) * span / frame.height),
    color: text ? '#111111' : '#cb2b26', dash: 'solid', fill: 'none', weightPt: 1,
    text: text ? '文字' : '', font: svg?.enabled && svg.font !== 'original' ? svg.font : 'Arial',
    sizePt: svg?.enabled ? svg.sizePt : 8, bold: false, italic: false,
  }
}

export function scaleMark(frame: Frame, settings: Settings, calibration: Calibration, id = crypto.randomUUID() as string): Annotation {
  const at = { x: frame.x + .045 * frame.width, y: frame.y + .8 * frame.height }
  const mark = defaultMark('line', frame, at, settings, id)
  return { ...mark, x2: mark.x1, y2: mark.y1, color: '#111111', fill: 'white', weightPt: 1.5, calibration }
}

export function sourceScale(tile: PhotoTile, frame: Frame, asset: PhotoAsset) {
  const draw = computeImageDrawRect(frame.width, frame.height, asset.naturalWidth, asset.naturalHeight, tile.crop)
  return draw.imageWidth / asset.naturalWidth
}

/** A circle is stored relative to the panel but remains circular when its
 * supporting frame changes aspect ratio. */
export function resolved(mark: Annotation, frame: Frame) {
  if (!mark.circle) return mark
  const dx = (mark.x2 - mark.x1) * frame.width, dy = (mark.y2 - mark.y1) * frame.height
  const side = Math.min(Math.abs(dx), Math.abs(dy))
  const cx = (mark.x1 + mark.x2) / 2, cy = (mark.y1 + mark.y2) / 2
  const w = Math.sign(dx) * side / frame.width / 2, h = Math.sign(dy) * side / frame.height / 2
  return { ...mark, x1: unit(cx - w), y1: unit(cy - h), x2: unit(cx + w), y2: unit(cy + h) }
}
export function placeMarks(doc: CollageDocument, layout: Layout, assets?: AssetsMap) {
  return marks(doc).flatMap(({ owner, mark }) => {
    const frame = frameFor(layout, owner)
    if (!frame?.width || !frame.height) return []
    const tile = owner && mark.calibration ? findTile(doc, owner) : undefined
    const asset = tile && assets?.[tile.assetId]
    const scale = tile && asset && !asset.pdf && !asset.svg && asset.mimeType !== 'image/svg+xml' &&
      mark.calibration!.pixels <= Math.hypot(asset.naturalWidth, asset.naturalHeight)
      ? sourceScale(tile, frame, asset) : undefined
    const ink = annotationGeometry(resolved(mark, frame), frame, layout.totalWidth, doc.settings, scale)
    let overInset = false
    if (ink.bar && assets && asset && tile?.insets?.length && !ink.bar.error) {
      const draw = computeImageDrawRect(frame.width, frame.height, asset.naturalWidth, asset.naturalHeight, tile.crop)
      overInset = insetGeometry(tile, frame, draw, assets, layout.ratioScale).some(({ box: b }) =>
        ink.x1 < frame.x + b.x + b.width && ink.x2 > frame.x + b.x &&
        ink.y1 < frame.y + b.y + b.height && ink.y2 > frame.y + b.y)
    }
    return [{ owner, mark, frame, ink, overInset }]
  })
}
export type PlacedMark = ReturnType<typeof placeMarks>[number]

/** Pick a free corner without changing magnification, crop or calibration. */
export function addScale(doc: CollageDocument, layout: Layout, assets: AssetsMap, owner: string, mark: Annotation) {
  const frame = layout.tiles[owner]
  if (!frame || !mark.calibration) return doc
  const candidate = addMark(doc, owner, mark)
  const first = placeMarks(candidate, layout, assets).find(m => m.mark.id === mark.id)
  if (!first?.overInset) return candidate
  const { x1, x2, y1, y2 } = first.ink
  const right = unit(.955 - (x2 - x1) / frame.width), bottom = unit(.955 - (y2 - y1) / frame.height)
  for (const [x, y] of [[right, bottom], [.045, .045], [right, .045], [.045, bottom]]) {
    const next = addMark(doc, owner, { ...mark, x1: x, x2: x, y1: y, y2: y })
    if (!placeMarks(next, layout, assets).find(m => m.mark.id === mark.id)?.overInset) return next
  }
  return candidate
}

/** Endpoint coordinates use paper pixels. Shift constrains a line to a
 * multiple of 45 degrees or the corners of a rectangle to a square. */
export function stretch(mark: Annotation, frame: Frame, point: XY, end: 1 | 2, snap = false) {
  if (mark.calibration) return end === 1 ? { x1: mark.x1, y1: mark.y1 } : { x2: mark.x2, y2: mark.y2 }
  const x = end === 1 ? mark.x2 : mark.x1
  const y = end === 1 ? mark.y2 : mark.y1
  let dx = point.x - frame.x - x * frame.width
  let dy = point.y - frame.y - y * frame.height
  if (snap && isLine(mark)) {
    const distance = Math.hypot(dx, dy)
    const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4))
    // Use exact zeros for axial drags. Even a tiny outward component
    // on a frame edge would otherwise collapse the segment during clipping.
    const length = sector % 2 === 0 ? distance : distance * Math.SQRT1_2
    dx = Math.abs(sector) === 2 ? 0 : length * Math.sign(dx)
    dy = sector % 4 === 0 ? 0 : length * Math.sign(dy)
  } else if (mark.circle || (snap && !isLine(mark))) {
    const length = Math.max(Math.abs(dx), Math.abs(dy))
    dx = (dx < 0 || (!dx && x > .5) ? -1 : 1) * length
    dy = (dy < 0 || (!dy && y > .5) ? -1 : 1) * length
  }
  const k = Math.min(1, dx ? frame.width * (dx < 0 ? -x : 1 - x) / dx : 1,
    dy ? frame.height * (dy < 0 ? -y : 1 - y) / dy : 1)
  const a = unit(x + dx * k / frame.width), b = unit(y + dy * k / frame.height)
  return end === 1 ? { x1: a, y1: b } : { x2: a, y2: b }
}

export function translateMark(item: PlacedMark, dx: number, dy: number) {
  const { mark, frame, ink } = item
  const shape = resolved(mark, frame)
  if (mark.kind === 'text' || mark.calibration) {
    const x = normalizedX(frame, Math.min(frame.x + frame.width - (ink.x2 - ink.x1), ink.x1 + dx))
    const y = normalizedY(frame, Math.min(frame.y + frame.height - (ink.y2 - ink.y1), ink.y1 + dy))
    return { x1: x, y1: y, x2: x, y2: y }
  }
  const x = clamp(dx / frame.width, -Math.min(shape.x1, shape.x2), 1 - Math.max(shape.x1, shape.x2))
  const y = clamp(dy / frame.height, -Math.min(shape.y1, shape.y2), 1 - Math.max(shape.y1, shape.y2))
  return { x1: unit(shape.x1 + x), x2: unit(shape.x2 + x), y1: unit(shape.y1 + y), y2: unit(shape.y2 + y) }
}

export function duplicateMark(item: PlacedMark, id = crypto.randomUUID() as string) {
  const { frame, ink, mark } = item
  const dx = ink.bounds.x + ink.bounds.width + 12 > frame.x + frame.width ? -12 : 12
  const dy = ink.bounds.y + ink.bounds.height + 12 > frame.y + frame.height ? -12 : 12
  return { ...mark, ...translateMark(item, dx, dy), id }
}

/** Keep a mark in place when detaching from a panel. Between two panels
 * retain proportional positions. For a large paper-wide arrow, shrink and
 * translate the complete segment instead of clipping or flipping its ends. */
export function reparentMark(doc: CollageDocument, layout: Layout, id: string, owner: string | null) {
  const item = placeMarks(doc, layout).find(m => m.mark.id === id)
  if (!item || item.mark.calibration || owner === item.owner || (owner && !layout.tiles[owner])) return doc
  const next = editMark(doc, id, 'remove')
  const { mark, ink } = item
  if (owner && item.owner) return addMark(next, owner, mark)
  const frame = frameFor(layout, owner)
  const w = Math.abs(ink.x2 - ink.x1), h = Math.abs(ink.y2 - ink.y1)
  const scale = Math.min(1, frame.width / (w || 1), frame.height / (h || 1))
  const left = clamp(Math.min(ink.x1, ink.x2) - frame.x, 0, Math.max(0, frame.width - scale * w))
  const top = clamp(Math.min(ink.y1, ink.y2) - frame.y, 0, Math.max(0, frame.height - scale * h))
  const x1 = unit((left + (ink.x1 > ink.x2 ? scale * w : 0)) / frame.width)
  const y1 = unit((top + (ink.y1 > ink.y2 ? scale * h : 0)) / frame.height)
  const x2 = ink.text ? x1 : unit(x1 + (ink.x2 - ink.x1) * scale / frame.width)
  const y2 = ink.text ? y1 : unit(y1 + (ink.y2 - ink.y1) * scale / frame.height)
  return addMark(next, owner, { ...mark, x1, y1, x2, y2 })
}
