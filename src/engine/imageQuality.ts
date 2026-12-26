import type { AssetsMap, CollageDocument, Inset, PhotoAsset } from '../types/collage.ts'
import { clamp, computeImageDrawRect } from './cropMath.ts'
import { insetGeometry } from './insets.ts'
import { computeLayout } from './layout.ts'
import { panels } from './panels.ts'

export interface ImageQuality {
  tileId: string
  assetId: string
  insetId?: string
  name: string
  type: 'photo' | 'svg' | 'embedded' | 'pdf'
  ppi: number | null
  leftMm: number
  topMm: number
  widthMm: number
  heightMm: number
  zoom: number
}

function placement(
  tileId: string, asset: PhotoAsset, box: { x: number; y: number; width: number; height: number },
  imageWidth: number, inset?: Inset,
): ImageQuality {
  const vector = asset.pdf || asset.svg || asset.mimeType.toLowerCase().split(';')[0].trim() === 'image/svg+xml'
  // imageWidth spans the complete source along its original x axis, before rotation.
  // It includes any crop or magnification, even when most of the source lies outside the box.
  return {
    tileId, assetId: asset.id, ...(inset && { insetId: inset.id }), name: asset.name,
    type: asset.pdf ? 'pdf' : asset.svg?.embedded ? 'embedded' : vector ? 'svg' : 'photo',
    ppi: vector ? null : asset.naturalWidth / (imageWidth / 25.4),
    leftMm: box.x, topMm: box.y, widthMm: box.width, heightMm: box.height,
    zoom: inset ? clamp(inset.zoom, 1, 12) : 1,
  }
}

/** Same framing and proportions, in the source's orientation. A crop or a
 * linked magnification needs the full source, not just the visible box. */
export function requiredPixels(q: ImageQuality, assets: AssetsMap, targetPpi: number) {
  const asset = assets[q.assetId]
  if (!asset || !q.ppi || !Number.isFinite(targetPpi) || targetPpi <= 0) return
  const ratio = targetPpi / q.ppi
  const pixels = (n: number) => Math.max(1, Math.ceil(n * ratio - 2 * Number.EPSILON * n * ratio))
  return { width: pixels(asset.naturalWidth), height: pixels(asset.naturalHeight) }
}

/** Measure each use at the intended print width, independently of export resolution. */
export function imageQuality(doc: CollageDocument, assets: AssetsMap, widthMm: number): ImageQuality[] {
  if (!Number.isFinite(widthMm) || widthMm <= 0) throw new RangeError('版面宽度必须大于 0 mm')
  // Pass millimetres as the layout unit so all frame and source dimensions are physical.
  const layout = computeLayout(doc, assets, widthMm)
  const result: ImageQuality[] = []
  for (const tile of panels(doc, 'row')) {
    const rect = layout.tiles[tile.id]
    const asset = assets[tile.assetId]
    if (!asset) throw new Error('找不到有效素材，请重新导入图片')
    const draw = computeImageDrawRect(rect.width, rect.height, asset.naturalWidth, asset.naturalHeight, tile.crop)
    result.push(placement(tile.id, asset, rect, draw.imageWidth))
    for (const g of insetGeometry(tile, rect, draw, assets, layout.ratioScale)) {
      const absolute = { ...g.box, x: rect.x + g.box.x, y: rect.y + g.box.y }
      result.push(placement(tile.id, g.asset, absolute, g.draw.imageWidth, g.inset))
    }
  }
  return result
}
