import type { AssetsMap, CollageDocument, Column } from '../types/collage.ts'
import { cellFactors, layoutMetrics } from './layout.ts'
import { labelBand } from './labels.ts'
import { clamp } from './cropMath.ts'

export const BALANCE_MIN = 0.10
export const RESIZE_MIN = 0.12

/**
 * Empty columns reserve exactly an average share. For all free columns solve
 * H = (remainingWidth + Σ G/S) / Σ 1/S. A constrained column is fixed and
 * taken out of the next solve, so renormalising can never violate the minimum.
 */
export function balanceColumns(doc: CollageDocument, assetsMap: AssetsMap): Column[] {
  const { gap, usableWidth } = layoutMetrics(doc)
  const band = labelBand(doc.settings)
  const count = doc.columns.length
  const mean = usableWidth / count
  const widths = doc.columns.map(() => mean)
  let active = doc.columns.flatMap((column, index) => {
    if (!column.tiles.length) return []
    const factors = column.tiles.map(t => cellFactors(t, assetsMap, gap, band))
    const s = factors.reduce((sum, f) => sum + f.s, 0)
    const g = factors.reduce((sum, f) => sum + f.g, (column.tiles.length - 1) * gap)
    return [{ index, s, g }]
  })
  let remaining = active.length * mean
  const min = usableWidth * BALANCE_MIN
  while (active.length) {
    const H = (remaining + active.reduce((a, c) => a + c.g / c.s, 0))
      / active.reduce((a, c) => a + 1 / c.s, 0)
    const next = active.filter(c => {
      const ideal = (H - c.g) / c.s
      widths[c.index] = Math.max(min, ideal)
      if (ideal >= min) return true
      remaining -= min
      return false
    })
    if (next.length === active.length) break
    active = next
  }
  return doc.columns.map((column, i) => ({ ...column, widthWeight: widths[i] / mean }))
}

/** Only the adjacent pair changes. The whole document's weight stays constant. */
export function resizePair(columns: Column[], index: number, deltaFraction: number): Column[] {
  const left = columns[index]
  const right = columns[index + 1]
  if (!left || !right) return columns
  const total = columns.reduce((sum, col) => sum + col.widthWeight, 0)
  const pair = left.widthWeight + right.widthWeight
  // Two columns pinned to 10% by balance can make a 12% minimum infeasible.
  const min = Math.min(pair / 2, total * RESIZE_MIN)
  const weight = clamp(left.widthWeight + deltaFraction * total, min, pair - min)
  return columns.map((col, i) => i === index ? { ...col, widthWeight: weight }
    : i === index + 1 ? { ...col, widthWeight: pair - weight } : col)
}

export function equalizePair(columns: Column[], index: number): Column[] {
  if (!columns[index] || !columns[index + 1]) return columns
  const weight = (columns[index].widthWeight + columns[index + 1].widthWeight) / 2
  return columns.map((col, i) => i === index || i === index + 1 ? { ...col, widthWeight: weight } : col)
}
