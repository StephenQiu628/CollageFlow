import { newColumn, type AssetsMap, type CollageDocument, type Column, type PhotoTile } from '../types/collage.ts'
import { layoutCell, layoutMetrics, type Layout } from './layout.ts'

function rowCount(doc: CollageDocument) {
  return Math.max(0, ...doc.columns.map(c => c.tiles.length))
}

/** Read across rows, skipping unused cells after a manual move or removal. */
export function rowOrder(doc: CollageDocument): PhotoTile[] {
  const order: PhotoTile[] = []
  const rows = rowCount(doc)
  for (let row = 0; row < rows; row++) {
    for (const column of doc.columns) {
      const tile = column.tiles[row]
      if (tile) order.push(tile)
    }
  }
  return order
}

/** Reflow only on request. Reuse every tile, including its crop and frame. */
export function arrangeGrid(doc: CollageDocument, count = doc.columns.length): CollageDocument {
  if (!Number.isInteger(count) || count < 1 || count > 6) return doc
  const order = rowOrder(doc)
  const fullRows = Math.floor(order.length / count)
  const remainder = order.length % count
  if (doc.settings.grid && doc.columns.length === count && doc.columns.every((column, i) =>
    column.widthWeight === 1 && column.tiles.length === fullRows + (i < remainder ? 1 : 0))) return doc

  const columns: Column[] = Array.from({ length: count }, (_, i) =>
    doc.columns[i] ? { ...doc.columns[i], widthWeight: 1, tiles: [] } : newColumn())
  order.forEach((tile, i) => columns[i % count].tiles.push(tile))
  return { ...doc, columns, settings: { ...doc.settings, grid: true } }
}

/** Fill the first available cell in reading order without moving existing tiles. */
export function appendGrid(doc: CollageDocument, tiles: PhotoTile[]): CollageDocument {
  if (!tiles.length) return doc
  const columns = doc.columns.map(c => ({ ...c, tiles: [...c.tiles] }))
  for (const tile of tiles) {
    const first = columns.reduce((a, b) => a.tiles.length <= b.tiles.length ? a : b)
    first.tiles.push(tile)
  }
  return { ...doc, columns }
}

/** The label band is already scaled to targetWidth. Keep image and slot bounds separate. */
export function gridLayout(
  doc: CollageDocument, assets: AssetsMap, targetWidth: number, bandHeight: number,
): Layout {
  const { ratioScale, padding, gap, radius, usableWidth } = layoutMetrics(doc, targetWidth)
  if (!Number.isFinite(bandHeight) || bandHeight < 0) throw new RangeError('编号区域高度无效')
  const width = usableWidth / doc.columns.length
  const columns = doc.columns.map((column, index) => ({
    id: column.id, index, x: padding + index * (width + gap), y: padding, width, height: 0,
  }))
  const tiles: Layout['tiles'] = Object.create(null)
  const rows = rowCount(doc)
  let contentHeight = 0
  for (let row = 0; row < rows; row++) {
    if (row) contentHeight += gap
    const cellY = padding + contentHeight
    const cells = columns.flatMap(column => {
      const tile = doc.columns[column.index].tiles[row]
      if (!tile) return []
      const cell = layoutCell(tile, assets, column.id, row, column.x, cellY, width, gap, radius, bandHeight)
      return [{ column, cell }]
    })
    const cellHeight = Math.max(...cells.map(({ cell }) => cell.height))
    contentHeight += cellHeight
    for (const { column, cell } of cells) {
      // The top band shares a baseline with the rest of the row. A lower
      // member of a vertical pair retains its band directly above that image.
      const offset = (cellHeight - cell.height) / 2
      for (const rect of cell.tiles) {
        const localTop = rect.slotY ?? rect.y - bandHeight
        const first = localTop === cellY
        const full = rect.slotHeight === cell.height
        tiles[rect.id] = {
          ...rect, y: rect.y + offset, cellY, cellHeight,
          slotY: first ? cellY : localTop + offset,
          slotHeight: full ? cellHeight : (rect.slotHeight ?? rect.height + bandHeight) + offset,
        }
      }
      column.height = contentHeight
    }
  }
  return {
    totalWidth: targetWidth, totalHeight: contentHeight + 2 * padding,
    columns, tiles, ratioScale, gap, padding, usableWidth,
  }
}
