import { newTile, type CollageDocument, type Settings } from '../types/collage.ts'
import { defaultLabels } from './labels.ts'
import { DEFAULT_PRINT } from './print.ts'
import { appendGrid, arrangeGrid } from './grid.ts'

/** Respect an existing selection of material. Only an empty artboard consumes
 * the entire library. The full operation is one immutable document change. */
export function paperPreset(doc: CollageDocument): CollageDocument {
  if (!doc.poolAssetIds.length) return doc
  const cells = doc.columns.reduce((n, c) => n + c.tiles.length, 0)
  const count = Math.min(doc.columns.length, cells || doc.poolAssetIds.length)
  let grid = doc.settings.rowCounts ? doc : arrangeGrid(doc, count)
  if (!cells) grid = appendGrid(grid, doc.poolAssetIds.map(id => newTile(id)))
  const l = grid.settings.labels ?? defaultLabels
  const labels = { ...l, enabled: true, outside: true }
  if (l.backing === 'none' && l.color.toLowerCase() === '#ffffff') labels.color = '#000000'
  const settings: Settings = {
    ...grid.settings, borderRadius: 0, backgroundColor: '#ffffff',
    labels, print: grid.settings.print ?? { ...DEFAULT_PRINT }, exportMode: 'print',
  }
  if (grid === doc && JSON.stringify(doc.settings) === JSON.stringify(settings)) return doc
  return { ...grid, settings }
}

export function clearCanvas(doc: CollageDocument): CollageDocument {
  if (!doc.columns.some(c => c.tiles.length)) return doc
  return { ...doc, annotations: undefined, columns: doc.columns.map(c => ({ ...c, tiles: [] })) }
}
