import type { AssetsMap, CollageDocument, Inset, PhotoTile } from '../types/collage.ts'
import { labelMap } from './labels.ts'
import { panels } from './panels.ts'

export interface SvgException {
  tile: PhotoTile
  inset?: Inset
  location: string
  filename: string
  reason: string
}

/** Audit individual placements. The same SVG may appear with and without an
 * override. A linked crop normally follows its parent and has no own setting. */
export function svgExceptions(doc: CollageDocument, assets: AssetsMap) {
  const result: SvgException[] = []
  if (!doc.settings.svgText?.enabled) return result
  const labels = labelMap(doc)
  panels(doc, 'row').forEach((tile, n) => {
    const panel = labels[tile.id] || '子图 ' + (n + 1)
    const asset = assets[tile.assetId]
    if (tile.keepSvgText && asset?.svg?.texts) {
      result.push({ tile, location: panel + ' 主图', filename: asset.name, reason: '保留原字号' })
    }
    tile.insets?.forEach((inset, i) => {
      if (!inset.keepSvgText) return
      const source = inset.assetId ? assets[inset.assetId] : asset
      if (!source?.svg?.texts || (!inset.assetId && inset.zoom <= 1)) return
      result.push({
        tile, inset, location: panel + ' 小图 ' + (i + 1), filename: source.name,
        reason: inset.assetId ? '保留原字号' : '文字放大 ' + Number(inset.zoom.toFixed(2)) + ' 倍',
      })
    })
  })
  return result
}

/** Only clear the overrides listed in the inspector. Keep manual offsets,
 * geometry, label styles and the source files untouched. */
export function resetSvgExceptions(doc: CollageDocument, assets: AssetsMap): CollageDocument {
  const clear = new Set(svgExceptions(doc, assets).map(row => row.inset ?? row.tile))
  if (!clear.size) return doc
  function reset(tile: PhotoTile): PhotoTile {
    let result = tile
    if (clear.has(tile)) result = { ...result, keepSvgText: undefined }
    if (tile.insets?.some(item => clear.has(item))) {
      result = { ...result, insets: tile.insets.map(item => clear.has(item) ? { ...item, keepSvgText: undefined } : item) }
    }
    if (tile.split) {
      const second = reset(tile.split.second)
      if (second !== tile.split.second) result = { ...result, split: { ...tile.split, second } }
    }
    return result
  }
  return { ...doc, columns: doc.columns.map(c => ({ ...c, tiles: c.tiles.map(reset) })) }
}
