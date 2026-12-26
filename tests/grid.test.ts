import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newDocument, newTile, type AssetsMap, type CollageDocument } from '../src/types/collage.ts'
import { appendGrid, arrangeGrid, gridLayout, rowOrder } from '../src/engine/grid.ts'
import { computeLayout, layoutCell } from '../src/engine/layout.ts'
import { defaultLabels, labelBand, labelMap, placeLabel } from '../src/engine/labels.ts'
import { rasterBounds } from '../src/engine/exportPlan.ts'

const assets: AssetsMap = {
  wide: { id: 'wide', name: 'wide', naturalWidth: 200, naturalHeight: 100, mimeType: 'image/png' },
  tall: { id: 'tall', name: 'tall', naturalWidth: 100, naturalHeight: 150, mimeType: 'image/png' },
  square: { id: 'square', name: 'square', naturalWidth: 100, naturalHeight: 100, mimeType: 'image/png' },
}
const ids = (doc: CollageDocument) => doc.columns.map(c => c.tiles.map(t => t.id))
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)

function fixture() {
  const doc = newDocument()
  doc.poolAssetIds = Object.keys(assets)
  doc.settings = { ...doc.settings, grid: true, padding: 20, gap: 10 }
  doc.columns[0].tiles = [newTile('wide', 'a'), newTile('wide', 'd')]
  doc.columns[1].tiles = [newTile('tall', 'b')]
  doc.columns[2].tiles = [newTile('square', 'c'), newTile('tall', 'e')]
  doc.columns[0].tiles[1].crop.rotation = 90
  const tile = doc.columns[2].tiles[1]
  tile.aspectMode = 'custom'
  tile.customAspectRatio = 4
  tile.crop = { scale: 2, panX: -0.3, panY: 0.8, rotation: 270 }
  return doc
}

test('grid centers uncropped, rotated and custom frames below a shared label band', () => {
  const doc = fixture()
  doc.columns[1].widthWeight = 2
  const before = structuredClone(doc)
  const { columns, tiles, totalHeight } = gridLayout(doc, assets, 1200, 30)
  assert.deepEqual(columns.map(c => c.width), [380, 380, 380])
  assert.deepEqual(columns.map(c => c.x), [20, 410, 800])
  assert.deepEqual(columns.map(c => c.height), [1400, 600, 1400])
  assert.equal(totalHeight, 1440)
  const { a, b, c, d, e } = tiles
  for (const t of [a, b, c]) assert.deepEqual([t.slotY, t.slotHeight, t.index], [20, 600, 0])
  for (const t of [d, e]) assert.deepEqual([t.slotY, t.slotHeight, t.index], [630, 790, 1])
  assert.deepEqual([a, b, c, d, e].map(t => t.height), [190, 570, 380, 760, 95])
  assert.deepEqual([a, b, c, d, e].map(t => t.y), [240, 50, 145, 660, 992.5])
  assert.deepEqual(doc, before)
})

test('zoom and fractional export widths apply the label band exactly once', () => {
  const doc = fixture()
  for (const band of [0, 30]) {
    const reference = gridLayout(doc, assets, 1200, band)
    for (const width of [251, 1241, 2400]) {
      const scale = width / 1200
      const layout = gridLayout(doc, assets, width, band * scale)
      near(layout.totalHeight, reference.totalHeight * scale)
      for (const [id, rect] of Object.entries(layout.tiles)) {
        for (const key of ['x', 'y', 'width', 'height', 'radius', 'slotY', 'slotHeight'] as const) {
          near(rect[key]!, reference.tiles[id][key]! * scale)
        }
      }
    }
  }
})

test('the document layout aligns outside label baselines while keeping free mode optional', () => {
  const doc = fixture()
  doc.settings.labels = { ...defaultLabels, enabled: true, outside: true }
  const labels = labelMap(doc)
  for (const width of [487, 2400]) {
    const layout = computeLayout(doc, assets, width)
    const band = labelBand(doc.settings, width)
    assert.ok(band > 0)
    const baselines = doc.columns.map(column => {
      const tile = column.tiles[0]
      const rect = layout.tiles[tile.id]
      const box = placeLabel(doc.settings, tile, rect, width, labels[tile.id])
      assert.ok(box.y >= layout.padding && box.y + box.height <= layout.padding + band)
      assert.ok(box.y + box.height <= rect.y)
      return box.y + box.baseline
    })
    baselines.forEach(y => near(y, baselines[0]))
    near(layout.tiles.d.slotY!, layout.padding + band + layout.tiles.b.height + layout.gap)
  }
  doc.settings.grid = false
  const free = computeLayout(doc, assets)
  near(free.tiles.d.slotY!, free.tiles.a.y + free.tiles.a.height + free.gap)
  delete doc.settings.grid
  assert.deepEqual(computeLayout(doc, assets), free)
})

test('zero-gap grid cells share pixel edges right down to the final scanline', () => {
  for (let count = 1; count <= 6; count++) {
    const doc = arrangeGrid(newDocument(), count)
    doc.settings.padding = doc.settings.gap = 0
    doc.columns.forEach((column, i) => {
      column.tiles = [newTile('square', 'a' + i), newTile('square', 'b' + i)]
    })
    const layout = gridLayout(doc, assets, 1223, 0)
    let x = 0
    for (const column of doc.columns) {
      const [top, bottom] = column.tiles.map(t => rasterBounds(layout.tiles[t.id]))
      assert.equal(top.x, x)
      assert.equal(top.y, 0)
      assert.equal(bottom.y, top.height)
      assert.equal(bottom.y + bottom.height, Math.round(layout.totalHeight))
      x += top.width
    }
    assert.equal(x, 1223)
  }
})

test('empty columns keep their width and contribute no row, label or trailing gap', () => {
  const doc = arrangeGrid(newDocument(), 6)
  assert.equal(doc.settings.grid, true)
  const empty = gridLayout(doc, {}, 1200, 30)
  assert.equal(empty.totalHeight, 2 * empty.padding)
  assert.equal(empty.columns.length, 6)
  assert.ok(empty.columns.every(c => c.width > 0 && c.height === 0))
  doc.columns[4].tiles = [newTile('square', 'a')]
  const one = gridLayout(doc, assets, 1200, 30)
  near(one.totalHeight, one.tiles.a.width + 30 + 2 * one.padding)
  assert.equal(one.columns[5].height, 0)
  assert.throws(() => gridLayout(doc, {}, 1200, 30), /素材/)
  assert.throws(() => gridLayout(doc, assets, 1200, -1), RangeError)
})

test('reflow fills holes in reading order, preserving crops, IDs and the asset library', () => {
  const source = fixture()
  source.settings.grid = false
  source.columns[1].widthWeight = 2
  const before = structuredClone(source)
  const order = rowOrder(source)
  assert.deepEqual(order.map(t => t.id), ['a', 'b', 'c', 'd', 'e'])
  let doc = arrangeGrid(source)
  assert.deepEqual(ids(doc), [['a', 'd'], ['b', 'e'], ['c']])
  assert.deepEqual(doc.columns.map(c => c.id), source.columns.map(c => c.id))
  for (const n of [2, 1, 6, 4, 3, 5]) {
    doc = arrangeGrid(doc, n)
    assert.equal(doc.columns.length, n)
    assert.ok(doc.columns.every(c => c.widthWeight === 1))
    assert.deepEqual(doc.poolAssetIds, source.poolAssetIds)
    assert.deepEqual(rowOrder(doc), order)
    rowOrder(doc).forEach((tile, i) => assert.equal(tile, order[i]))
    assert.equal(arrangeGrid(doc), doc)
  }
  for (const invalid of [0, 7, 2.5, NaN]) assert.equal(arrangeGrid(doc, invalid), doc)
  assert.deepEqual(source, before)
  assert.deepEqual(ids(arrangeGrid(fixture())), [['a', 'd'], ['b', 'e'], ['c']])
})

test('batch append uses the leftmost shortest column after a manual cross-column move', () => {
  const doc = fixture()
  doc.columns[0].tiles.push(doc.columns[1].tiles.pop()!)
  const additions = ['f', 'g', 'h', 'i', 'j'].map(id => newTile('square', id))
  assert.equal(appendGrid(doc, []), doc)
  const next = appendGrid(doc, additions)
  assert.deepEqual(ids(doc), [['a', 'd', 'b'], [], ['c', 'e']])
  assert.deepEqual(ids(next), [['a', 'd', 'b', 'j'], ['f', 'g', 'h'], ['c', 'e', 'i']])
})

test('split cells move as one unit while retaining both local label positions', () => {
  for (const direction of ['horizontal', 'vertical'] as const) {
    const doc = fixture()
    const root = doc.columns[0].tiles[0]
    root.split = { direction, share: 0.4, second: newTile('wide', 'other') }
    const tall = doc.columns[1].tiles[0]
    tall.aspectMode = 'custom'
    tall.customAspectRatio = 1 / 8
    const cell = layoutCell(root, assets, doc.columns[0].id, 0, 20, 20, 380, 10, 8, 30)
    const { tiles } = gridLayout(doc, assets, 1200, 30)
    const offset = (3070 - cell.height) / 2
    assert.ok(offset > 0)
    assert.equal(cell.tiles.length, 2)
    for (const local of cell.tiles) {
      const rect = tiles[local.id]
      assert.deepEqual([rect.cellY, rect.cellHeight], [20, 3070])
      near(rect.y, local.y + offset)
      const topBand = direction === 'horizontal' || local === cell.tiles[0]
      near(rect.slotY!, topBand ? 20 : local.slotY! + offset)
      near(rect.slotHeight!, direction === 'horizontal' ? 3070 : local.slotHeight! + offset)
      assert.deepEqual([rect.x, rect.width, rect.height], [local.x, local.width, local.height])
    }
    assert.equal(tiles.d.cellY, 3100)
    assert.equal(rowOrder(arrangeGrid(doc, 1))[0].split?.second, root.split.second)
    assert.equal(rowOrder(doc).length, 5)
  }
})
