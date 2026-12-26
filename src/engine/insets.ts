import type { AssetsMap, CropState, Inset, PhotoAsset, PhotoTile } from '../types/collage.ts'
import { clamp, type DrawRect } from './cropMath.ts'

type Size = { width: number; height: number }
export type InsetBox = Size & { x: number; y: number }
type Connector = { x1: number; y1: number; x2: number; y2: number }

/** All positions, including the image centre, are relative to the visible parent.
 * Only displayWidth uses the document's logical units, for consistent SVG text. */
export interface InsetGeometry {
  inset: Inset
  asset: PhotoAsset
  box: InsetBox
  draw: Pick<DrawRect, 'centerX' | 'centerY' | 'imageWidth' | 'imageHeight'>
  rotation: CropState['rotation']
  source: InsetBox | null
  line: Connector | null
  weight: number
  guideWeight: number
  displayWidth: number
}

const positions = [
  [0.95, 0.95], [0.05, 0.95], [0.95, 0.05], [0.05, 0.05], [0.5, 0.95],
  [0.5, 0.05], [0.95, 0.5], [0.05, 0.5], [0.5, 0.5],
]

export function newInset(index: number, id: string, assetId?: string, existing?: Inset[]): Inset {
  const empty = existing && positions.find(([x, y]) => existing.every(i => Math.hypot(i.x - x, i.y - y) > 0.2))
  const [x, y] = empty ?? positions[index % positions.length]
  return {
    id, ...(assetId ? { assetId } : {}), size: 0.34, zoom: assetId ? 1 : 3,
    x, y, focusX: assetId ? 0.5 : x >= 0.5 ? 0.3 : 0.7,
    focusY: assetId ? 0.5 : y >= 0.5 ? 0.35 : 0.65,
    stroke: '#222222', weight: 1.5, guide: !assetId,
  }
}

const unit = (value: number) => clamp(value, 0, 1)

function place(parent: Size, width: number, height: number, x: number, y: number): InsetBox {
  return { width, height, x: (parent.width - width) * unit(x), y: (parent.height - height) * unit(y) }
}

/** Find the intersections of the centre line with the two outlines.
 * Overlapping rectangles need no line, and drawing through them would obscure data. */
function connector(a: InsetBox, b: InsetBox): Connector | null {
  const ax = a.x + a.width / 2, ay = a.y + a.height / 2
  const bx = b.x + b.width / 2, by = b.y + b.height / 2
  const dx = bx - ax, dy = by - ay
  if (2 * Math.abs(dx) <= a.width + b.width && 2 * Math.abs(dy) <= a.height + b.height) return null
  const edge = (r: Size) => 0.5 / Math.max(Math.abs(dx) / r.width, Math.abs(dy) / r.height)
  const start = edge(a), end = edge(b)
  return { x1: ax + dx * start, y1: ay + dy * start, x2: bx - dx * end, y2: by - dy * end }
}

// If even the first 1% step beyond the minimum width would overflow vertically,
// edit the height instead. Both modes keep the original aspect and no clipping.
export function insetSizeRange(parentAspect: number, aspect: number) {
  const limit = 0.9 * (aspect / parentAspect)
  return limit < 0.11 ? { axis: 'height', maximum: 0.9 }
    : { axis: 'width', maximum: Math.min(0.9, limit) }
}

function widthBasis(rect: Size, aspect: number) {
  return insetSizeRange(rect.width / rect.height, aspect).axis === 'height'
    ? rect.height * aspect : rect.width
}

export function insetGeometry(
  tile: PhotoTile, rect: Size, main: DrawRect, assets: AssetsMap, scale: number,
): InsetGeometry[] {
  if (!tile.insets?.length) return []
  if (![scale, rect.width, rect.height].every(n => Number.isFinite(n) && n > 0)) {
    throw new RangeError('小图的画布尺寸和缩放倍率必须为正数')
  }
  return tile.insets.map(inset => {
    const asset = assets[inset.assetId ?? tile.assetId]
    if (!asset?.naturalWidth || !asset.naturalHeight) throw new Error('找不到小图原件，请重新导入')
    const local = !inset.assetId
    const aspect = local ? rect.width / rect.height : asset.naturalWidth / asset.naturalHeight
    const width = Math.min(widthBasis(rect, aspect) * clamp(inset.size, 0.1, 0.9), rect.height * aspect * 0.9)
    const box = place(rect, width, width / aspect, inset.x, inset.y)
    const zoom = clamp(inset.zoom, 1, 12)
    const source = local
      ? place(rect, box.width / zoom, box.height / zoom, inset.focusX, inset.focusY)
      : null
    // Magnify the already positioned main image about the visible selection.
    // Rotation around the transformed centre is applied once, by each renderer.
    const draw = source ? {
      centerX: box.x + (main.centerX - source.x) * zoom,
      centerY: box.y + (main.centerY - source.y) * zoom,
      imageWidth: main.imageWidth * zoom, imageHeight: main.imageHeight * zoom,
    } : {
      centerX: box.x + box.width * (zoom / 2 - (zoom - 1) * unit(inset.focusX)),
      centerY: box.y + box.height * (zoom / 2 - (zoom - 1) * unit(inset.focusY)),
      imageWidth: box.width * zoom, imageHeight: box.height * zoom,
    }
    const weight = Math.min(clamp(inset.weight, 0, 8) * scale, box.width / 2, box.height / 2)
    const guideWeight = source && inset.guide ? Math.min(weight, source.width / 2, source.height / 2) : 0
    return {
      inset, asset, box, draw, source, weight, guideWeight,
      rotation: local ? tile.crop.rotation : 0,
      line: source && guideWeight ? connector(source, box) : null,
      displayWidth: (local ? main.imageWidth : draw.imageWidth) / scale,
    }
  })
}

export function moveInset(g: InsetGeometry, rect: Size, dx: number, dy: number) {
  return {
    x: unit(g.inset.x + dx / (rect.width - g.box.width)),
    y: unit(g.inset.y + dy / (rect.height - g.box.height)),
  }
}

export function moveSource(g: InsetGeometry, rect: Size, dx: number, dy: number) {
  if (!g.source) return { focusX: g.inset.focusX, focusY: g.inset.focusY }
  return {
    focusX: unit(g.inset.focusX + dx / (rect.width - g.source.width)),
    focusY: unit(g.inset.focusY + dy / (rect.height - g.source.height)),
  }
}

/** Project the pointer onto the box diagonal and pin the opposite corner. */
export function resizeInset(g: InsetGeometry, rect: Size, dx: number, dy: number) {
  const { x, y, width, height } = g.box
  const aspect = width / height
  const basis = widthBasis(rect, aspect)
  const dw = (dx + dy / aspect) / (1 + 1 / (aspect * aspect))
  const limit = Math.min(basis * 0.9, rect.height * aspect * 0.9, rect.width - x, (rect.height - y) * aspect)
  const next = clamp(width + dw, basis * 0.1, limit)
  if (Math.abs(next - width) < 1e-8) return { x: g.inset.x, y: g.inset.y, size: g.inset.size }
  return {
    size: clamp(next / basis, 0.1, 0.9),
    x: unit(x / (rect.width - next)), y: unit(y / (rect.height - next / aspect)),
  }
}

/** Centre the pen inside the box so edge-aligned frames keep all four sides. */
export function insetStroke(box: InsetBox, weight: number): InsetBox {
  return {
    x: box.x + weight / 2, y: box.y + weight / 2,
    width: box.width - weight, height: box.height - weight,
  }
}

function outline(ctx: CanvasRenderingContext2D, box: InsetBox, stroke: string, weight: number, line?: Connector | null) {
  if (!weight) return
  const r = insetStroke(box, weight)
  ctx.save()
  ctx.strokeStyle = stroke
  ctx.lineWidth = weight
  ctx.strokeRect(r.x, r.y, r.width, r.height)
  if (line) {
    ctx.beginPath()
    ctx.moveTo(line.x1, line.y1)
    ctx.lineTo(line.x2, line.y2)
    ctx.stroke()
  }
  ctx.restore()
}

export function drawInsetGuide(ctx: CanvasRenderingContext2D, g: InsetGeometry) {
  if (g.source) outline(ctx, g.source, g.inset.stroke, g.guideWeight, g.line)
}

export function drawInsetBorder(ctx: CanvasRenderingContext2D, g: InsetGeometry) {
  outline(ctx, g.box, g.inset.stroke, g.weight)
}
