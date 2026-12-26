import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newDocument, newTile, type AssetsMap } from '../src/types/collage.ts'
import { appendGrid, arrangeGrid } from '../src/engine/grid.ts'
import { arrangeRows, mosaicRows, parseRowCounts, rowOrder, tallLeft } from '../src/engine/rows.ts'
import { computeLayout, effectiveRatio } from '../src/engine/layout.ts'
import { groupRight } from '../src/engine/mosaic.ts'
import { exportPlan } from '../src/engine/exportPlan.ts'
import { moveByKey, moveTile, insertTiles, removeTile, slotAt, swapAt, setColumnCount } from '../src/engine/document.ts'
import { panels, modifyPair, splitCell } from '../src/engine/panels.ts'
import { defaultLabels, labelMap } from '../src/engine/labels.ts'
import { paperPreset } from '../src/engine/paperPreset.ts'
import { parseDocument } from '../src/storage/documentCodec.ts'
import { createProjectFile, readProjectFile } from '../src/storage/projectFile.ts'
import { newInset } from '../src/engine/insets.ts'
import { compareLayouts } from '../src/engine/journalLayout.ts'
import { journalById, targetFor } from '../src/engine/journals.ts'

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)
const assets: AssetsMap = Object.fromEntries([1, 1.5, 2].map((scale, n) => [String(n), {
  name: n + '.png', id: String(n), naturalWidth: 1200 * scale, naturalHeight: 1200, mimeType: 'image/png',
}]))
function fixture(n: number) {
  const doc = newDocument()
  doc.poolAssetIds = Object.keys(assets)
  doc.settings.labels = { ...defaultLabels, enabled: true }
  return appendGrid(doc, Array.from({ length: n }, (_, i) => newTile(String(i % 3), String.fromCharCode(97 + i))))
}

test('row capacities accept 1–6, repeat the last count and reject malformed projects', () => {
  assert.deepEqual(parseRowCounts(' 1 + 2， 6 ５＋3 '), [1, 2, 6, 5, 3])
  for (const text of ['', '0', '7', '1e0', '2.5', '2++3', '2,']) assert.equal(parseRowCounts(text), null)
  const d = arrangeRows(fixture(9), [1, 3])
  assert.deepEqual(mosaicRows(d).map(r => r.length), [1, 3, 3, 2])
  assert.equal(arrangeRows(d, [1, 3]), d)
  assert.deepEqual(setColumnCount(d, assets, 3).settings.rowCounts, [3])
  for (const rowCounts of [[], '2+3', [0], [null], [1.5], [1, 7], ['1'], Array(257).fill(1)]) {
    assert.throws(() => parseDocument(JSON.stringify({ ...d, settings: { ...d.settings, rowCounts } })))
  }
  assert.throws(() => parseDocument(JSON.stringify({ ...d, settings: { ...d.settings, grid: false } })))
})

test('rows fill the exact width with aspect ratios, crops, insets and label bands at any zoom', () => {
  const base = fixture(9)
  base.columns[1].widthWeight = 1.8
  base.columns[1].tiles[0].crop.rotation = 270
  const third = base.columns[2].tiles[0]
  third.aspectMode = 'custom'
  third.customAspectRatio = 1.8
  third.insets = [newInset(0, 'inset')]
  const d = arrangeRows(base, [2,3,4])
  assert.equal(base.columns, d.columns)
  assert.deepEqual(rowOrder(arrangeGrid(d)), rowOrder(base))
  assert.equal(arrangeGrid(d).settings.rowCounts, undefined)
  assert.deepEqual(paperPreset(d).settings.rowCounts, [2,3,4])
  const original = computeLayout(d, assets)
  for (const width of [275.6, 1200, 2457]) {
    const l = computeLayout(d, assets, width)
    near(l.totalHeight, original.totalHeight * width / 1200)
    let y = l.padding
    for (const row of mosaicRows(d)) {
      let x = l.padding
      for (const t of row) {
        const r = l.tiles[t.id]
        near(r.width / r.height, effectiveRatio(t, assets[t.assetId]))
        near(r.height, l.tiles[row[0].id].height)
        near(r.slotY!, y)
        near(r.x, x)
        x += r.width + l.gap
      }
      near(x - l.gap, width - l.padding)
      y += l.gap + l.tiles[row[0].id].cellHeight!
    }
    near(y - l.gap + l.padding, l.totalHeight)
  }
  const plan = exportPlan(d, assets, 2457)
  const layout = computeLayout(d, assets, 2457)
  for (const draw of plan.draws) assert.deepEqual(draw.ideal, layout.tiles[draw.tile.id])
  assert.equal(plan.labelCount, 9)
  assert.equal(plan.draws.find(r => r.tile.id === 'c')?.insets.length, 1)
})

test('a full-width top diagram, horizontal splits and vertical stacks retain outer bounds', () => {
  let d = arrangeRows(fixture(4), [1,3])
  d = splitCell(d, 'b', '1', 'vertical')
  d = splitCell(d, 'c', '2', 'horizontal')
  const l = computeLayout(d, assets)
  near(l.tiles.a.width, 1200 - 2 * l.padding)
  const [b,c,last] = mosaicRows(d)[1]
  const under = l.tiles[b.split!.second.id]
  const right = l.tiles[c.split!.second.id]
  near(under.y + under.height, l.tiles.d.y + l.tiles.d.height)
  near(right.y + right.height, under.y + under.height)
  near(right.x + right.width + l.gap, l.tiles.d.x)
  near(groupRight(l, last), 1200 - l.padding)
  const target = targetFor(journalById('mamobx'), d, assets)
  const keep = compareLayouts(d, assets, target, { flow: 'keep', number: true, unify: true })
  assert.deepEqual(keep.best.doc.settings.rowCounts, [1,3])
  const grid = compareLayouts(d, assets, target, { flow: 3, number: true, unify: true })
  assert.equal(grid.best.doc.settings.rowCounts, undefined)
  assert.deepEqual(panels(grid.best.doc, 'row').map(t => t.id).sort(), panels(d).map(t => t.id).sort())
})

test('left 1 + right 4 groups, label order and archive roundtrip retain all assets', async () => {
  const base = fixture(5)
  const d = tallLeft(base)
  assert.equal(tallLeft(d), d)
  const ids = (order: 'row' | 'column') => panels(d, order).map(t => t.id).join('')
  assert.equal(ids('row'), 'abcde')
  assert.equal(ids('column'), 'abdce')
  assert.equal(labelMap(d).e, '(e)')
  const l = computeLayout(d, assets)
  near(l.tiles.a.y, l.tiles.b.y)
  near(l.tiles.e.y + l.tiles.e.height, l.tiles.a.y + l.tiles.a.height)
  const file = await createProjectFile(d, assets, async id => new Blob([id]))
  const result = await readProjectFile(file)
  assert.deepEqual(result.doc, d)
  assert.deepEqual(computeLayout(result.doc, assets), l)
})

test('narrow split groups stay inside the row even with wide gutters and oversized label bands', () => {
  let doc = arrangeRows(fixture(6), [6])
  doc.settings.gap = 64
  doc.settings.padding = 100
  doc.columns[0].tiles[0].aspectMode = 'custom'
  doc.columns[0].tiles[0].customAspectRatio = .05
  doc = splitCell(doc, 'a', '2', 'horizontal')
  const first = computeLayout(doc, assets)
  const head = rowOrder(doc)[0]
  assert.ok(groupRight(first, head) - first.tiles.a.x < first.gap)
  near(first.tiles.a.height, first.tiles.b.height)
  near(first.tiles.f.x + first.tiles.f.width, 1100)
  doc = splitCell(doc, 'b', '1', 'vertical')
  doc.settings.print = { widthMm: 20, ppi: 600 }
  doc.settings.labels!.sizePt = 35
  const second = computeLayout(doc, assets)
  near(second.tiles.f.x + second.tiles.f.width, 1100)
  for (const t of Object.values(second.tiles)) {
    assert.ok(t.width > 0 && t.height > 0 && t.y >= second.padding)
    assert.ok(t.y + t.height <= second.totalHeight - second.padding + 1e-7)
  }
})

test('drag slots, keys, additions, split removal and append preserve reading order', () => {
  const d = arrangeRows(fixture(4), [1,3])
  const l = computeLayout(d, assets)
  const ids = (doc: typeof d) => rowOrder(doc).map(t => t.id).join('')
  const at = (x: number, y: number) => slotAt(d, l, x, y)
  assert.equal(at(l.tiles.b.x, l.tiles.b.y).index, 1)
  assert.equal(at(1195, l.tiles.a.y).index, 1)
  assert.equal(at(1195, l.tiles.a.y).after, true)
  assert.equal(ids(moveTile(d, 'c', at(10, 15))), 'cabd')
  assert.equal(ids(moveByKey(d, 'b', 'ArrowRight')), 'acbd')
  assert.equal(ids(moveByKey(d, 'a', 'ArrowDown')), 'bacd')
  const added = insertTiles(d, [newTile('0', 'e')], at(1150, l.totalHeight))
  assert.equal(ids(added), 'abcde')
  assert.equal(ids(appendGrid(removeTile(added, 'b'), [newTile('1', 'f')])), 'acdef')
  const pair = splitCell(d, 'b', '1', 'horizontal')
  const second = rowOrder(pair)[1].split!.second
  assert.equal(ids(moveTile(pair, second.id, at(10,15))), 'bacd')
  assert.equal(ids(modifyPair(pair, 'b', 'separate')), 'ab' + second.id + 'cd')
  assert.equal(ids(removeTile(pair, 'b')), 'a' + second.id + 'cd')
})

test('swap only over a different image and exchange both split groups intact in all layout modes', () => {
  const base = splitCell(splitCell(fixture(5), 'a', '0', 'vertical'), 'e', '2', 'horizontal')
  for (const doc of [base, arrangeGrid(base), arrangeRows(base, [2,3])]) {
    const l = computeLayout(doc, assets)
    const [a,b,c,d,e] = rowOrder(doc)
    const from = a.split!.second.id
    const hit = l.tiles[e.split!.second.id]
    assert.equal(swapAt(doc, l, 0, 0, from), null)
    assert.equal(swapAt(doc, l, l.tiles.a.x + 1, l.tiles.a.y + 1, from), null)
    const target = swapAt(doc, l, hit.x + 1, hit.y + 1, from)!
    assert.equal(target.swapId, e.id)
    assert.deepEqual(rowOrder(moveTile(doc, from, target)), [e,b,c,d,a])
  }
})
