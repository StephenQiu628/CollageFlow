import type { CollageDocument, PhotoTile } from '../types/collage.ts'

export function validRowCounts(counts: unknown): counts is number[] {
  return Array.isArray(counts) && counts.length > 0 && counts.length <= 256 &&
    counts.every(n => Number.isInteger(n) && n >= 1 && n <= 6)
}

export function parseRowCounts(value: string) {
  const items = value.normalize('NFKC').trim().split(/\s*[+,]\s*|\s+/)
  if (items.some(v => !/^[1-6]$/.test(v))) return null
  const counts = items.map(Number)
  return validRowCounts(counts) ? counts : null
}

/** Column storage remains unchanged while changing row capacities, so switching
 * back to free columns recovers the original weights and individual positions. */
export function arrangeRows(doc: CollageDocument, counts: number[]): CollageDocument {
  if (!validRowCounts(counts) || doc.settings.rowCounts?.join() === counts.join()) return doc
  return { ...doc, settings: { ...doc.settings, grid: true, rowCounts: [...counts] } }
}

/** A tall panel beside two stacked pairs, in row-major order. The pairs
 * remain editable with the existing split controls and grouped on drag. */
export function tallLeft(doc: CollageDocument): CollageDocument {
  const order = rowOrder(doc)
  if (order.length !== 5 || order.some(t => t.split)) return doc
  const [main, b, c, d, e] = order
  const stack = (a: PhotoTile, second: PhotoTile): PhotoTile =>
    ({ ...a, split: { direction: 'vertical', share: 0.5, second } })
  return arrangeRows(withRowOrder(doc, [main, stack(b, d), stack(c, e)]), [3])
}

/** Read across rows, skipping unused cells after a manual move or removal. */
export function rowOrder(doc: CollageDocument): PhotoTile[] {
  const order: PhotoTile[] = []
  const rows = Math.max(0, ...doc.columns.map(c => c.tiles.length))
  for (let i = 0; i < rows; i++) {
    for (const c of doc.columns) if (c.tiles[i]) order.push(c.tiles[i])
  }
  return order
}

/** When reordering, keep the same physical slots. Only repack the backing
 * grid when a cell is added/removed, so uneven columns cannot reorder a drop. */
export function withRowOrder(doc: CollageDocument, order: PhotoTile[]): CollageDocument {
  const repack = order.length !== doc.columns.reduce((n, c) => n + c.tiles.length, 0)
  const columns = doc.columns.map(c => ({ ...c, tiles: [] as PhotoTile[] }))
  let start = 0
  for (let row = 0; start < order.length; row++) {
    for (let j = 0; j < columns.length && start < order.length; j++) {
      if (repack || doc.columns[j].tiles[row]) columns[j].tiles.push(order[start++])
    }
  }
  return { ...doc, columns }
}

export function mosaicRows(doc: CollageDocument) {
  const order = rowOrder(doc)
  const counts = doc.settings.rowCounts!
  const rows: PhotoTile[][] = []
  for (let i = 0; i < order.length;) {
    const n = counts[Math.min(rows.length, counts.length - 1)]
    rows.push(order.slice(i, i + n))
    i += n
  }
  return rows
}
