import { newTile, type CollageDocument, type PhotoTile } from '../types/collage.ts'
import { clamp } from './cropMath.ts'
import { mosaicRows, rowOrder, withRowOrder } from './rows.ts'

export type SplitDirection = NonNullable<PhotoTile['split']>['direction']
export const members = (tile: PhotoTile) => tile.split ? [tile, tile.split.second] : [tile]

export function panels(doc: CollageDocument, order: 'row' | 'column' = 'column') {
  if (doc.settings.rowCounts) {
    const rows = mosaicRows(doc)
    if (order === 'row') return rows.flatMap(row => [
      ...row.flatMap(t => t.split?.direction === 'horizontal' ? members(t) : [t]),
      ...row.flatMap(t => t.split?.direction === 'vertical' ? [t.split.second] : []),
    ])
    const count = rows.reduce((n, row) => Math.max(n, row.length), 0)
    return Array.from({ length: count }, (_, i) => rows.flatMap(row => row[i] ? members(row[i]) : [])).flat()
  }
  if (order === 'column') return doc.columns.flatMap(c => c.tiles.flatMap(members))
  const result: PhotoTile[] = []
  const count = Math.max(...doc.columns.map(c => c.tiles.length))
  for (let index = 0; index < count; index++) {
    const bottom: PhotoTile[] = []
    for (const c of doc.columns) {
      const tile = c.tiles[index]
      if (!tile) continue
      result.push(tile)
      if (tile.split) {
        const target = tile.split.direction === 'horizontal' ? result : bottom
        target.push(tile.split.second)
      }
    }
    result.push(...bottom)
  }
  return result
}

export function ownerOf(doc: CollageDocument, id: string) {
  for (const column of doc.columns) {
    const tile = column.tiles.find(t => t.id === id || t.split?.second.id === id)
    if (tile) return tile
  }
}

export function replaceCell(doc: CollageDocument, owner: PhotoTile, replacement: PhotoTile[]): CollageDocument {
  if (doc.settings.rowCounts && replacement.length !== 1) {
    return withRowOrder(doc, rowOrder(doc).flatMap(t => t === owner ? replacement : [t]))
  }
  return { ...doc, columns: doc.columns.map(c => c.tiles.includes(owner)
    ? { ...c, tiles: c.tiles.flatMap(t => t === owner ? replacement : [t]) } : c) }
}

export function splitCell(doc: CollageDocument, tileId: string, secondAssetId: string, direction: SplitDirection) {
  const owner = ownerOf(doc, tileId)
  if (!owner || owner.split || !doc.poolAssetIds.includes(secondAssetId)) return doc
  const split = { direction, share: 0.5, second: newTile(secondAssetId) }
  return replaceCell(doc, owner, [{ ...owner, split }])
}

export function modifyPair(doc: CollageDocument, tileId: string, change: SplitDirection | 'swap' | 'separate' | number) {
  const owner = ownerOf(doc, tileId)
  if (!owner?.split) return doc
  const { split, ...first } = owner
  if (change === 'separate') return replaceCell(doc, owner, [first, split.second])
  if (change === 'swap') {
    return replaceCell(doc, owner, [{ ...split.second, split: { ...split, second: first } }])
  }
  const patch = typeof change === 'number' ? { share: clamp(change, 0.15, 0.85) } : { direction: change }
  if (patch.share === split.share || patch.direction === split.direction) return doc
  return replaceCell(doc, owner, [{ ...owner, split: { ...split, ...patch } }])
}

/** Never discard valid partners when one source was lost. */
export function recoverCell(tile: PhotoTile, available: (id: string) => boolean): PhotoTile[] {
  const items = members(tile).filter(t => available(t.assetId)).map(t => ({
    ...t, split: undefined, insets: t.insets?.filter(i => !i.assetId || available(i.assetId)),
  }))
  if (items.length === 2 && tile.split) return [{ ...items[0], split: { ...tile.split, second: items[1] } }]
  return items
}
