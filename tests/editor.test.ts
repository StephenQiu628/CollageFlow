import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newDocument, newTile, type AssetsMap } from '../src/types/collage.ts'
import {
  autoFill, changeSettings, changeTile, distribute, insertTiles, moveByKey, moveTile,
  removeTile, setColumnCount, slotAt, unusedIds, usage,
} from '../src/engine/document.ts'
import { computeLayout } from '../src/engine/layout.ts'
import { useEditor } from '../src/state/editor.ts'

const assets: AssetsMap = Object.fromEntries([1, 2, 3, 4, 5].map(n => [String(n), {
  id: String(n), name: n + '.png', naturalWidth: 100, naturalHeight: 60 + 10 * n, mimeType: 'image/png',
}]))
const setup = () => ({ ...newDocument(), poolAssetIds: Object.keys(assets) })
const ids = (doc: ReturnType<typeof setup>) => doc.columns.map(c => c.tiles.map(t => t.id))

test('insert into an empty column, above, below and between siblings, without mutating the original', () => {
  const doc = setup()
  const [first, , third] = doc.columns
  const a = insertTiles(doc, [newTile('1', 'a'), newTile('2', 'b'), newTile('3', 'c')], { columnId: first.id, index: 0 })
  const b = insertTiles(a, [newTile('1', 'd')], { columnId: first.id, index: 1 })
  const c = moveTile(b, 'a', { columnId: first.id, index: 4 })
  const d = moveTile(c, 'b', { columnId: first.id, index: 0 })
  const e = moveTile(d, 'a', { columnId: third.id, index: 0 })
  assert.deepEqual(ids(doc), [[], [], []])
  assert.deepEqual(ids(a), [['a','b','c'], [], []])
  assert.deepEqual(ids(b), [['a','d','b','c'], [], []])
  assert.deepEqual(ids(c), [['d','b','c','a'], [], []])
  assert.deepEqual(ids(d), [['b','d','c','a'], [], []])
  assert.deepEqual(ids(e), [['b','d','c'], [], ['a']])
  assert.equal(moveTile(e, 'b', { columnId: first.id, index: 1 }), e)
  assert.equal(moveTile(e, 'b', { columnId: 'missing', index: 0 }), e)
  assert.equal(usage(e)['1'], 2)
  const f = removeTile(e, 'd')
  assert.equal(usage(f)['1'], 1)
  assert.deepEqual(f.poolAssetIds, doc.poolAssetIds)
  assert.deepEqual(unusedIds(f), ['4', '5'])
})

test('drop position uses tile midpoints at arbitrary zoom and works with empty columns', () => {
  const d = setup()
  d.columns[0].tiles = [newTile('1', 'a'), newTile('2', 'b')]
  for (const width of [275, 640, 1440, 2400]) {
    const layout = computeLayout(d, assets, width)
    const { a, b } = layout.tiles
    const index = (y: number) => slotAt(d, layout, a.x + a.width / 2, y).index
    assert.equal(index(a.y + 1), 0)
    assert.equal(index(a.y + a.height * 0.75), 1)
    assert.equal(index(b.y - 1), 1)
    assert.equal(index(b.y + b.height), 2)
    assert.deepEqual(slotAt(d, layout, width - 1, layout.totalHeight - 1), { columnId: d.columns[2].id, index: 0 })
  }
})

test('auto distribute uses only unused assets and the current shortest column', () => {
  const d = autoFill(setup(), assets)
  assert.deepEqual(d.columns.map(c => c.tiles.map(t => t.assetId)), [['1', '4'], ['2', '5'], ['3']])
  assert.equal(d, autoFill(d, assets))
  const next = distribute(d, assets, [newTile('2')])
  assert.equal(next.columns[2].tiles.length, 2)
  assert.equal(usage(next)['2'], 2)
})

test('switching 1–6 columns never discards tiles or their crop state', () => {
  let doc = autoFill(setup(), assets)
  doc.columns[2].tiles[0].crop.scale = 2
  const tiles = doc.columns.flatMap(c => c.tiles)
  for (const n of [2, 1, 6, 3, 2, 4, 5, 1]) {
    doc = setColumnCount(doc, assets, n)
    assert.equal(doc.columns.length, n)
    const current = doc.columns.flatMap(c => c.tiles)
    assert.equal(current.length, 5)
    assert.ok(tiles.every(t => current.includes(t)))
  }
  assert.equal(doc, setColumnCount(doc, assets, 7))
})

test('keyboard movement respects boundaries and cross-column ordering', () => {
  const d = autoFill(setup(), assets)
  const id = d.columns[0].tiles[0].id
  assert.equal(d, moveByKey(d, id, 'ArrowLeft'))
  assert.equal(d, moveByKey(d, id, 'ArrowUp'))
  const next = moveByKey(d, id, 'ArrowDown')
  assert.equal(next.columns[0].tiles[1].id, id)
  const moved = moveByKey(next, id, 'ArrowRight')
  assert.equal(moved.columns[1].tiles[1].id, id)
})

test('undo/redo groups continuous gestures, cancels cleanly, and truncates divergent history', () => {
  const { load, edit, begin, commit, undo, redo, cancel, select } = useEditor.getState()
  const state = useEditor.getState
  const doc = autoFill(setup(), assets)
  load(doc, assets)
  const tile = doc.columns[0].tiles[0]
  begin()
  for (let i = 0; i < 100; i++) {
    edit(d => changeTile(d, tile.id, { aspectMode: 'custom', customAspectRatio: 1 + i / 100 }))
  }
  commit()
  assert.equal(state().undoStack.length, 1)
  undo()
  assert.equal(state().doc, doc)
  redo()
  assert.equal(state().doc.columns[0].tiles[0].customAspectRatio, 1.99)
  begin()
  edit(d => changeSettings(d, { gap: 63 }))
  cancel()
  assert.equal(state().doc.settings.gap, 16)
  assert.equal(state().undoStack.length, 1)
  undo()
  select(tile.id, true)
  edit(d => removeTile(d, tile.id))
  assert.equal(state().cropping, null)
  assert.equal(state().selected, null)
  assert.equal(state().redoStack.length, 0)
  assert.equal(state().assets[tile.assetId], assets[tile.assetId])
  undo()
  assert.equal(state().doc, doc)
})

test('no-op gestures cost no history and the undo stack is bounded', () => {
  const state = useEditor.getState
  const { load, begin, commit, edit } = state()
  load(setup(), assets)
  begin()
  edit(d => changeSettings(d, { gap: 20 }))
  edit(d => changeSettings(d, { gap: 16 }))
  commit()
  assert.equal(state().undoStack.length, 0)
  for (let i = 0; i < 100; i++) edit(d => changeSettings(d, { padding: i }))
  assert.equal(state().undoStack.length, 60)
})
