import type { AssetsMap, CollageDocument, PhotoAsset, PhotoTile } from '../types/collage.ts'
import { swapped } from './cropMath.ts'
import { gridLayout } from './grid.ts'
import { mosaicLayout } from './mosaic.ts'
import { labelBand } from './labels.ts'

interface Rect {
  id: string
  x: number
  y: number
  width: number
  height: number
}
export interface TileRect extends Rect {
  columnId: string
  assetId: string
  radius: number
  index: number
  slotY?: number
  slotHeight?: number
  cellY?: number
  cellHeight?: number
}

/** Height = s × column width + g. A horizontal pair uses the taller member.
 * Inside a split the gutter is half the regular gap. */
export function cellFactors(tile: PhotoTile, assets: AssetsMap, gap: number, band: number) {
  const first = 1 / effectiveRatio(tile, assets[tile.assetId])
  if (!tile.split) return { s: first, g: band }
  const { second, share, direction } = tile.split
  const next = 1 / effectiveRatio(second, assets[second.assetId])
  if (direction === 'vertical') return { s: first + next, g: 2 * band + gap / 2 }
  const s = Math.max(share * first, (1 - share) * next)
  return { s, g: band - gap / 2 * s }
}

export function layoutCell(
  tile: PhotoTile, assets: AssetsMap, columnId: string, index: number, x: number, y: number,
  width: number, gap: number, radius: number, band: number,
) {
  function frame(t: PhotoTile, left: number, top: number, w: number): TileRect {
    const h = w / effectiveRatio(t, assets[t.assetId])
    return {
      id: t.id, assetId: t.assetId, columnId, index,
      x: left, y: top + band, width: w, height: h, radius, slotY: top, slotHeight: h + band,
    }
  }
  const pair = tile.split
  const across = pair?.direction === 'horizontal'
  const inner = Math.min(gap / 2, width / 2)
  const first = frame(tile, x, y, across ? (width - inner) * pair.share : width)
  const tiles = [first]
  let height = first.height + band
  if (pair) {
    const second = across
      ? frame(pair.second, x + first.width + inner, y, width - first.width - inner)
      : frame(pair.second, x, y + height + gap / 2, width)
    tiles.push(second)
    if (across) {
      height = Math.max(first.height, second.height) + band
      for (const rect of tiles) {
        rect.y += (height - band - rect.height) / 2
        rect.slotHeight = height
      }
    } else height += gap / 2 + second.height + band
  }
  for (const t of tiles) { t.cellY = y; t.cellHeight = height }
  return { height, tiles }
}
export interface ColumnRect extends Rect {
  index: number
}
export interface Layout {
  totalWidth: number
  totalHeight: number
  columns: ColumnRect[]
  tiles: Record<string, TileRect>
  ratioScale: number
  gap: number
  padding: number
  usableWidth: number
}

export function effectiveRatio(tile: PhotoTile, asset: PhotoAsset): number {
  const custom = tile.customAspectRatio
  if (tile.aspectMode === 'custom' && custom && Number.isFinite(custom) && custom > 0) return custom
  if (!asset || ![asset.naturalWidth, asset.naturalHeight].every(n => Number.isFinite(n) && n > 0)) {
    throw new Error('找不到有效素材，请重新导入图片')
  }
  return swapped(tile.crop.rotation)
    ? asset.naturalHeight / asset.naturalWidth
    : asset.naturalWidth / asset.naturalHeight
}

export function isCropped(tile: PhotoTile, asset: PhotoAsset) {
  const native = swapped(tile.crop.rotation)
    ? asset.naturalHeight / asset.naturalWidth
    : asset.naturalWidth / asset.naturalHeight
  return tile.crop.scale > 1 || Math.abs(effectiveRatio(tile, asset) / native - 1) > 1e-8
}

export function layoutMetrics(doc: CollageDocument, targetWidth = doc.settings.canvasWidth) {
  const ratioScale = targetWidth / doc.settings.canvasWidth
  const padding = doc.settings.padding * ratioScale
  const gap = doc.settings.gap * ratioScale
  const radius = doc.settings.borderRadius * ratioScale
  const usableWidth = targetWidth - 2 * padding - (doc.columns.length - 1) * gap
  if (!doc.columns.length || !Number.isFinite(usableWidth) || usableWidth <= 0) {
    throw new RangeError('画布宽度不足，请调整间距和外边距')
  }
  return { ratioScale, padding, gap, radius, usableWidth }
}

/** Keep subpixels until the final canvas allocation. The last tile has no trailing gap. */
export function computeLayout(
  doc: CollageDocument, assetsMap: AssetsMap, targetWidth = doc.settings.canvasWidth,
): Layout {
  const band = labelBand(doc.settings, targetWidth)
  if (doc.settings.rowCounts) return mosaicLayout(doc, assetsMap, targetWidth, band)
  if (doc.settings.grid) return gridLayout(doc, assetsMap, targetWidth, band)
  const { ratioScale, padding, gap, radius, usableWidth } = layoutMetrics(doc, targetWidth)
  const weights = doc.columns.map(c => c.widthWeight)
  if (weights.some(w => !Number.isFinite(w) || w <= 0)) throw new RangeError('栏宽权重必须为正数')
  const sumWeights = weights.reduce((a, b) => a + b, 0)
  const tiles: Layout['tiles'] = Object.create(null)
  let x = padding
  let maxHeight = 0
  const columns = doc.columns.map((c, index) => {
    const width = usableWidth * c.widthWeight / sumWeights
    let height = 0
    c.tiles.forEach((tile, i) => {
      if (i) height += gap
      const cell = layoutCell(tile, assetsMap, c.id, i, x, padding + height, width, gap, radius, band)
      for (const t of cell.tiles) tiles[t.id] = t
      height += cell.height
    })
    const rect = { id: c.id, index, x, y: padding, width, height }
    maxHeight = Math.max(maxHeight, height)
    x += width + gap
    return rect
  })
  return {
    totalWidth: targetWidth, totalHeight: maxHeight + 2 * padding,
    columns, tiles, ratioScale, gap, padding, usableWidth,
  }
}
