import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findTile, removeTile, unusedIds, usage } from '../src/engine/document.ts'
import { defaultLabels, labelMap } from '../src/engine/labels.ts'
import { computeLayout, effectiveRatio, isCropped } from '../src/engine/layout.ts'
import { splitCell } from '../src/engine/panels.ts'
import { applyTileAsset, replaceTileAsset } from '../src/engine/replace.ts'
import { useEditor } from '../src/state/editor.ts'
import { parseDocument } from '../src/storage/documentCodec.ts'
import { newDocument, newTile, type CollageDocument, type PhotoAsset, type PhotoTile } from '../src/types/collage.ts'

const old = { id: 'old', name: 'a.png', mimeType: 'image/png', naturalWidth: 913, naturalHeight: 749 }
const other = { ...old, id: 'other', name: 'b.png', naturalWidth: 605, naturalHeight: 800 }
const svg = { ...old, id: 'svg', name: 'c.svg', mimeType: 'image/svg+xml', naturalWidth: 2000, naturalHeight: 320 }
const assets = { old, other, svg }

function setup() {
  const doc = newDocument()
  doc.settings.labels = { ...defaultLabels, enabled: true }
  doc.poolAssetIds = [old.id, other.id]
  const tile = newTile(old.id, 'target')
  tile.label = { text: '(iv)', position: { x: 0.2, y: 0.5 } }
  tile.crop = { rotation: 90, scale: 1.74, panX: -0.64, panY: 0.23 }
  tile.insets = [{ id: 'inset', x: 0.05, y: 0.04, size: 0.31, zoom: 2, focusX: 0.5, focusY: 0.5,
    stroke: '#000000', weight: 1, guide: true }]
  doc.columns[0].tiles.push(tile, newTile(other.id, 'below'))
  doc.columns[1].tiles.push(newTile(other.id, 'neighbour'))
  return { doc, tile }
}

function replace(doc: CollageDocument, tile: PhotoTile, source: PhotoAsset, full = false) {
  return applyTileAsset(doc, tile, source, (d, id, asset) => replaceTileAsset(d, id, old, asset, full))
}

function sameLayout(doc: CollageDocument, next: CollageDocument, target: string, newId: string) {
  for (const width of [394.25, 1200, 4800]) {
    const original = computeLayout(doc, assets, width)
    original.tiles[target].assetId = newId
    assert.deepEqual(computeLayout(next, assets, width), original)
  }
  assert.deepEqual(labelMap(next), labelMap(doc))
}

test('replacement freezes the exact rotated frame, neighbours and numbering in both layout modes', () => {
  for (const grid of [false, true]) {
    const { doc, tile } = setup()
    doc.settings.grid = grid
    const next = replace(doc, tile, other)
    const updated = findTile(next, tile.id)!
    assert.deepEqual(updated, { ...tile, assetId: other.id, aspectMode: 'custom', customAspectRatio: 749 / 913 })
    assert.equal(tile.assetId, old.id)
    assert.equal(next.poolAssetIds, doc.poolAssetIds)
    assert.deepEqual(unusedIds(next), [old.id])
    assert.equal(usage(next)[other.id], 3)
    sameLayout(doc, next, tile.id, other.id)
  }
})

test('same aspect preserves original mode, explicit aspect and other uses of a source remain independent', () => {
  const { doc, tile } = setup()
  const duplicate = newTile(old.id, 'same-source')
  doc.columns[2].tiles.push(duplicate)
  const same = { ...old, id: 'same', naturalWidth: 1826, naturalHeight: 1498 }
  const matched = findTile(replace(doc, tile, same), tile.id)!
  assert.deepEqual(matched, { ...tile, assetId: same.id })
  tile.aspectMode = 'custom'
  tile.customAspectRatio = 1.2786
  const next = replace(doc, tile, svg)
  assert.deepEqual(findTile(next, tile.id), { ...tile, assetId: svg.id })
  assert.equal(findTile(next, duplicate.id), duplicate)
  assert.equal(usage(next)[old.id], 1)
  sameLayout(doc, next, tile.id, svg.id)
})

test('full image option clears crop and changes the frame but retains rotation, label and insets', () => {
  const { doc, tile } = setup()
  tile.aspectMode = 'custom'
  tile.customAspectRatio = 1.5
  const updated = findTile(replace(doc, tile, other, true), tile.id)!
  assert.deepEqual(updated.crop, { rotation: 90, scale: 1, panX: 0, panY: 0 })
  assert.equal(updated.aspectMode, 'original')
  assert.equal(updated.customAspectRatio, undefined)
  assert.equal(effectiveRatio(updated, other), other.naturalHeight / other.naturalWidth)
  assert.equal(isCropped(updated, other), false)
  assert.deepEqual(updated.label, tile.label)
  assert.deepEqual(updated.insets, tile.insets)
})

test('either panel of a split can be replaced without moving its partner or the next row', () => {
  for (const direction of ['horizontal', 'vertical'] as const) {
    const { doc, tile } = setup()
    const pair = splitCell(doc, tile.id, old.id, direction)
    const second = findTile(pair, tile.id)!.split!.second
    for (const target of [tile, second]) {
      const next = replace(pair, target, svg)
      assert.equal(findTile(next, target.id)?.assetId, svg.id)
      assert.equal(findTile(next, target === tile ? second.id : tile.id)?.assetId, old.id)
      sameLayout(pair, next, target.id, svg.id)
    }
  }
})

test('adding a disk image and swapping the selected panel share one history entry', () => {
  const { doc, tile } = setup()
  const state = useEditor.getState
  const { load, register, edit, select, undo, redo } = state()
  load(doc, { old, other })
  select(tile.id)
  register([svg])
  edit(d => replace(d, tile, svg))
  const updated = state().doc
  assert.deepEqual(updated.poolAssetIds, [old.id, other.id, svg.id])
  assert.deepEqual(parseDocument(JSON.stringify(updated)), updated)
  assert.equal(state().undoStack.length, 1)
  undo()
  assert.equal(state().doc, doc)
  assert.equal(state().selected, tile.id)
  redo()
  assert.equal(state().doc, updated)
  assert.equal(state().assets[svg.id], svg)
  assert.equal(state().selected, tile.id)
})

test('same asset, declined edits and stale targets never leave an orphan in the pool', () => {
  const { doc, tile } = setup()
  assert.equal(replace(doc, tile, old), doc)
  assert.equal(applyTileAsset(doc, tile, svg, staged => staged), doc)
  const gone = removeTile(doc, tile.id)
  assert.equal(replace(gone, tile, svg), gone)
  const replaced = replace(doc, tile, other)
  assert.equal(replace(replaced, tile, svg), replaced)
  assert.equal(replaceTileAsset(doc, tile.id, old, svg), doc)
})
