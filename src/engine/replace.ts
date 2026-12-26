import { defaultCrop, type CollageDocument, type PhotoAsset, type PhotoTile } from '../types/collage.ts'
import { changeTile, findTile, originalAspect } from './document.ts'
import { effectiveRatio } from './layout.ts'

export type TileAssetEdit = (doc: CollageDocument, tileId: string, asset: PhotoAsset) => CollageDocument

/** Stage the new library entry and its use together, so undo never leaves an unused import. */
export function applyTileAsset(
  doc: CollageDocument, target: PhotoTile, asset: PhotoAsset, apply: TileAssetEdit,
): CollageDocument {
  if (findTile(doc, target.id)?.assetId !== target.assetId) return doc
  const staged = doc.poolAssetIds.includes(asset.id) ? doc
    : { ...doc, poolAssetIds: [...doc.poolAssetIds, asset.id] }
  const next = apply(staged, target.id, asset)
  return next === staged ? doc : next
}

/** An original-aspect frame depends on its source. Freeze its exact rotated ratio only when needed. */
export function replaceTileAsset(
  doc: CollageDocument, tileId: string, previous: PhotoAsset, asset: PhotoAsset, full = false,
): CollageDocument {
  const tile = findTile(doc, tileId)
  if (!tile || tile.assetId !== previous.id || tile.assetId === asset.id || !doc.poolAssetIds.includes(asset.id)) return doc
  const patch: Partial<PhotoTile> = { assetId: asset.id }
  // Calibration belongs to the specific image, not its position on paper.
  if (tile.annotations?.some(m => m.calibration)) {
    const rest = tile.annotations.filter(m => !m.calibration)
    patch.annotations = rest.length ? rest : undefined
  }
  // Text indices describe only the previous source, not an unrelated replacement.
  if (tile.svgAdjust) patch.svgAdjust = undefined
  if (tile.keepSvgText !== undefined) patch.keepSvgText = undefined
  if (full) {
    Object.assign(patch, originalAspect, { crop: { ...defaultCrop, rotation: tile.crop.rotation } })
  } else if (tile.aspectMode === 'original') {
    const ratio = effectiveRatio(tile, previous)
    if (ratio !== effectiveRatio(tile, asset)) {
      patch.aspectMode = 'custom'
      patch.customAspectRatio = ratio
    }
  }
  return changeTile(doc, tileId, patch)
}
