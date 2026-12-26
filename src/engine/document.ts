import type { AssetsMap, CollageDocument, PhotoTile, Settings } from '../types/collage.ts'
import { defaultCrop, newColumn, newTile } from '../types/collage.ts'
import { computeLayout, layoutCell, type Layout } from './layout.ts'
import { appendGrid, arrangeGrid } from './grid.ts'
import { labelBand } from './labels.ts'
import { ownerOf, panels, replaceCell } from './panels.ts'

export interface Slot { columnId: string; index: number }

export function usage(doc: CollageDocument): Record<string, number> {
  const counts: Record<string, number> = Object.create(null)
  for (const tile of panels(doc)) {
    counts[tile.assetId] = (counts[tile.assetId] ?? 0) + 1
    for (const i of tile.insets ?? []) {
      if (i.assetId) counts[i.assetId] = (counts[i.assetId] ?? 0) + 1
    }
  }
  return counts
}

export function unusedIds(doc: CollageDocument) {
  const counts = usage(doc)
  return doc.poolAssetIds.filter(id => !counts[id])
}

export function findTile(doc: CollageDocument, id: string | null) {
  if (!id) return
  const owner = ownerOf(doc, id)
  return owner?.id === id ? owner : owner?.split?.second
}

export function changeSettings(doc: CollageDocument, patch: Partial<Settings>): CollageDocument {
  if (Object.entries(patch).every(([k, v]) => doc.settings[k as keyof Settings] === v)) return doc
  return { ...doc, settings: { ...doc.settings, ...patch } }
}

export function changeTile(doc: CollageDocument, id: string, patch: Partial<PhotoTile>): CollageDocument {
  const tile = findTile(doc, id)
  if (!tile || Object.entries(patch).every(([k, v]) => tile[k as keyof PhotoTile] === v)) return doc
  const owner = ownerOf(doc, id)!
  const next = { ...tile, ...patch }
  return replaceCell(doc, owner, [tile === owner ? next :
    { ...owner, split: { ...owner.split!, second: next } }])
}

/** Restoring the frame ratio leaves the user's zoom and pan alone. */
export const originalAspect = { aspectMode: 'original' as const, customAspectRatio: undefined }
export const resetCrop = { ...originalAspect, crop: { ...defaultCrop } }

export function removeTile(doc: CollageDocument, id: string): CollageDocument {
  const owner = ownerOf(doc, id)
  if (!owner) return doc
  const remaining = owner.id === id ? owner.split?.second : { ...owner, split: undefined }
  const next = replaceCell(doc, owner, remaining ? [remaining] : [])
  return next.annotations && !next.columns.some(c => c.tiles.length) ? { ...next, annotations: undefined } : next
}

export function insertTiles(doc: CollageDocument, tiles: PhotoTile[], slot: Slot): CollageDocument {
  if (!tiles.length) return doc
  const dest = doc.columns.find(c => c.id === slot.columnId)
  if (!dest) return doc
  const next = [...dest.tiles]
  next.splice(Math.max(0, slot.index), 0, ...tiles)
  return { ...doc, columns: doc.columns.map(c => c === dest ? { ...c, tiles: next } : c) }
}

/** The slot index always refers to a gap in the pre-drag order. */
export function moveTile(doc: CollageDocument, tileId: string, slot: Slot): CollageDocument {
  const tile = ownerOf(doc, tileId)
  const dest = doc.columns.find(c => c.id === slot.columnId)
  if (!tile || !dest) return doc
  const sourceIndex = dest.tiles.indexOf(tile)
  let index = slot.index
  if (sourceIndex !== -1 && sourceIndex < index) index--
  if (sourceIndex === index) return doc
  return insertTiles(replaceCell(doc, tile, []), [tile], { ...slot, index })
}

export function moveByKey(doc: CollageDocument, tileId: string, key: string): CollageDocument {
  const tile = ownerOf(doc, tileId)
  if (!tile) return doc
  const col = doc.columns.findIndex(c => c.tiles.includes(tile))
  const index = doc.columns[col].tiles.indexOf(tile)
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    if (key === 'ArrowUp' ? index === 0 : index === doc.columns[col].tiles.length - 1) return doc
    return moveTile(doc, tileId, { columnId: doc.columns[col].id, index: index + (key === 'ArrowUp' ? -1 : 2) })
  }
  const dest = doc.columns[col + (key === 'ArrowLeft' ? -1 : 1)]
  return dest ? moveTile(doc, tileId, { columnId: dest.id, index }) : doc
}

/** Resolve into the pre-drag gap nearest the pointer, including gaps in empty columns. */
export function slotAt(doc: CollageDocument, layout: Layout, x: number, y: number): Slot {
  const column = layout.columns.find(c => x < c.x + c.width + layout.gap / 2) ?? layout.columns.at(-1)!
  const tiles = doc.columns[column.index].tiles
  const index = tiles.findIndex(tile => {
    const t = layout.tiles[tile.id]
    return y < (t.cellY ?? t.y) + (t.cellHeight ?? t.height) / 2
  })
  return { columnId: column.id, index: index < 0 ? tiles.length : index }
}

/** Append to the current shortest column. Reuse computed heights for a whole import batch. */
export function distribute(doc: CollageDocument, assets: AssetsMap, tiles: PhotoTile[]): CollageDocument {
  if (!tiles.length) return doc
  if (doc.settings.grid) return appendGrid(doc, tiles)
  const layout = computeLayout(doc, assets)
  const columns = doc.columns.map(c => ({ ...c, tiles: [...c.tiles] }))
  const heights = layout.columns.map(c => c.height)
  for (const tile of tiles) {
    const i = heights.indexOf(Math.min(...heights))
    const width = layout.columns[i].width
    const gap = columns[i].tiles.length ? layout.gap : 0
    heights[i] += gap + layoutCell(tile, assets, columns[i].id, 0, 0, 0, width, layout.gap, 0, labelBand(doc.settings)).height
    columns[i].tiles.push(tile)
  }
  return { ...doc, columns }
}

export function autoFill(doc: CollageDocument, assets: AssetsMap) {
  return distribute(doc, assets, unusedIds(doc).map(id => newTile(id)))
}

export function setColumnCount(doc: CollageDocument, assets: AssetsMap, count: number): CollageDocument {
  if (count === doc.columns.length || !Number.isInteger(count) || count < 1 || count > 6) return doc
  if (doc.settings.grid) return arrangeGrid(doc, count)
  const extras = doc.columns.slice(count).flatMap(c => c.tiles)
  const columns = Array.from({ length: count }, (_, i) =>
    doc.columns[i] ? { ...doc.columns[i], widthWeight: 1 } : newColumn())
  return distribute({ ...doc, columns }, assets, extras)
}

export function aspectLabel(ratio: number): string {
  for (const [w, h] of [[1, 1], [3, 4], [4, 3], [4, 5], [5, 4], [16, 9], [9, 16], [3, 2], [2, 3]]) {
    if (Math.abs(ratio - w / h) < 0.006) return w + ':' + h
  }
  return ratio.toFixed(2) + ':1'
}
