import type { AssetsMap, CollageDocument, PhotoTile } from '../types/collage.ts'
import { cellFactors, layoutCell, layoutMetrics, type Layout } from './layout.ts'
import { mosaicRows } from './rows.ts'

/** Invert layoutCell so each group keeps its aspect ratio. Split cells can
 * include an extra label band or a width-dependent, capped inner gutter. */
function widths(row: PhotoTile[], assets: AssetsMap, available: number, gap: number, band: number) {
  if (row.length === 1) return [available]
  const factors = row.map(t => cellFactors(t, assets, gap, band))
  const weight = factors.reduce((n, { s }) => n + 1 / s, 0)
  const proportional = () => factors.map(({ s }) => available / weight / s)
  if (row.every(t => !t.split)) return proportional()

  function at(height: number, i: number) {
    const { s, g } = factors[i]
    const width = (height - g) / s
    // Horizontal splits cap the gutter at half their total width.
    return row[i].split?.direction === 'horizontal' ? Math.min(width, 2 * (height - band) / s) : width
  }
  const used = (h: number) => factors.reduce((sum, _, i) => sum + at(h, i), 0)
  let lo = Math.max(band, ...factors.map(f => f.g))
  // An unusually large label band can exceed the height available to a
  // vertical pair. Center the other groups rather than collapsing the pair.
  if (used(lo) >= available) return proportional()
  let hi = lo + available / weight
  for (let k = 0; k < 52; k++) {
    const mid = (hi + lo) / 2
    if (used(mid) < available) lo = mid
    else hi = mid
  }
  return row.map((_, i) => at(hi, i))
}

export function mosaicLayout(doc: CollageDocument, assets: AssetsMap, targetWidth: number, band: number): Layout {
  const { ratioScale, padding, gap, radius } = layoutMetrics(doc, targetWidth)
  const usableWidth = targetWidth - 2 * padding
  const tiles: Layout['tiles'] = Object.create(null)
  // One continuous sorting surface for the whole sheet, including full-width rows.
  const column = { id: doc.columns[0].id, index: 0, x: padding, y: padding, width: usableWidth, height: 0 }
  let index = 0
  for (const row of mosaicRows(doc)) {
    if (index) column.height += gap
    const y = padding + column.height
    const ws = widths(row, assets, usableWidth - (row.length - 1) * gap, gap, band)
    let x = padding
    const cells = row.map((t, i) => {
      const cell = layoutCell(t, assets, column.id, index++, x, y, ws[i], gap, radius, band)
      x += ws[i] + gap
      return cell
    })
    const height = Math.max(...cells.map(c => c.height))
    for (const cell of cells) {
      const offset = (height - cell.height) / 2
      for (const rect of cell.tiles) {
        tiles[rect.id] = { ...rect, cellHeight: height, y: rect.y + offset,
          slotY: rect.slotY === y ? y : rect.slotY! + offset }
      }
    }
    column.height += height
  }
  return { totalWidth: targetWidth, totalHeight: column.height + 2 * padding, columns: [column],
    tiles, ratioScale, gap, padding, usableWidth }
}

export function groupRight(layout: Layout, tile: PhotoTile) {
  const last = tile.split?.second ?? tile
  const rect = layout.tiles[last.id]
  return rect.x + rect.width
}
