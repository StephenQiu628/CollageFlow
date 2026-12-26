import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageQuality, requiredPixels, type ImageQuality } from '../src/engine/imageQuality.ts'
import { newInset } from '../src/engine/insets.ts'
import { defaultLabels } from '../src/engine/labels.ts'
import { newDocument, newTile, type AssetsMap } from '../src/types/collage.ts'

const assets: AssetsMap = {
  field: { id: 'field', name: 'field.png', naturalWidth: 2400, naturalHeight: 1200, mimeType: 'image/png' },
  detail: { id: 'detail', name: 'detail.jpg', naturalWidth: 600, naturalHeight: 300, mimeType: 'image/jpeg' },
  plot: { id: 'plot', name: 'plot.svg', naturalWidth: 600, naturalHeight: 300, mimeType: 'image/svg+xml' },
  mixed: { id: 'mixed', name: 'mixed.svg', naturalWidth: 800, naturalHeight: 800, mimeType: 'image/svg+xml',
    svg: { texts: 4, complex: false, embedded: true } },
}
function project(count = 1) {
  const doc = newDocument()
  doc.poolAssetIds = Object.keys(assets)
  doc.settings.padding = doc.settings.gap = 0
  doc.columns = doc.columns.slice(0, count)
  doc.columns[0].tiles = [newTile('field', 'a')]
  return doc
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)
function photo(item: ImageQuality, width: number, height: number, ppi: number, zoom = 1) {
  assert.equal(item.type, 'photo')
  assert.equal(item.zoom, zoom)
  near(item.widthMm, width)
  near(item.heightMm, height)
  near(item.ppi!, ppi)
}

test('physical size determines native PPI independently of the requested export pixels or metadata', () => {
  const doc = project()
  const initial = imageQuality(doc, assets, 101.6)
  assert.equal(initial.length, 1)
  photo(initial[0], 101.6, 50.8, 600)
  assert.equal(initial[0].name, 'field.png')
  assert.equal(initial[0].insetId, undefined)
  doc.settings.print = { widthMm: 180, ppi: 1200 }
  doc.settings.exportWidth = 3600
  assert.deepEqual(imageQuality(doc, assets, 101.6), initial)
  photo(imageQuality(doc, assets, 203.2)[0], 203.2, 101.6, 300)
})

test('rotation, cover cropping and zoom affect PPI while panning does not', () => {
  const doc = project()
  const t = doc.columns[0].tiles[0]
  for (const rotation of [0, 90, 180, 270] as const) {
    const quarter = rotation === 90 || rotation === 270
    t.crop = { rotation, scale: 1, panX: 0, panY: 0 }
    t.aspectMode = 'original'
    photo(imageQuality(doc, assets, 101.6)[0], 101.6, quarter ? 203.2 : 50.8, quarter ? 300 : 600)
    t.aspectMode = 'custom'
    t.customAspectRatio = 0.5
    t.crop.scale = 1.5
    const centered = imageQuality(doc, assets, 101.6)
    photo(centered[0], 101.6, 203.2, quarter ? 200 : 100)
    t.crop.panX = 1
    t.crop.panY = -0.7
    assert.deepEqual(imageQuality(doc, assets, 101.6), centered)
  }
})

test('linked magnification compounds the main zoom and independent images retain their own sampling', () => {
  const doc = project()
  const t = doc.columns[0].tiles[0]
  t.crop = { rotation: 90, scale: 1.5, panX: -1, panY: 0.75 }
  t.insets = [
    { ...newInset(0, 'local'), size: 0.25, zoom: 4 },
    { ...newInset(1, 'other', 'detail'), size: 0.25, zoom: 2 },
    { ...newInset(2, 'reuse', 'field'), size: 0.25, zoom: 2.5 },
  ]
  const before = structuredClone(doc)
  const records = imageQuality(doc, assets, 101.6)
  assert.deepEqual(records.map(r => [r.tileId, r.insetId, r.assetId]), [
    ['a', undefined, 'field'], ['a', 'local', 'field'], ['a', 'other', 'detail'], ['a', 'reuse', 'field'],
  ])
  photo(records[0], 101.6, 203.2, 200)
  photo(records[1], 25.4, 50.8, 50, 4)
  photo(records[2], 25.4, 12.7, 300, 2)
  photo(records[3], 25.4, 12.7, 960, 2.5)
  assert.deepEqual(doc, before)
})

test('grid reports each repeated placement in reading order, including split partners and their insets', () => {
  const doc = project(2)
  doc.settings.grid = true
  doc.settings.labels = { ...defaultLabels, enabled: true, outside: true, order: 'column' }
  const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(id => newTile('field', id))
  a.split = { direction: 'vertical', share: 0.5, second: d }
  b.split = { direction: 'horizontal', share: 0.25, second: c }
  c.insets = [{ ...newInset(0, 'region'), zoom: 2, size: 0.5 }]
  e.crop.scale = 2
  doc.columns[0].tiles = [a, e]
  doc.columns[1].tiles = [b]
  const records = imageQuality(doc, assets, 101.6)
  assert.deepEqual(records.map(r => r.insetId ?? r.tileId), ['a', 'b', 'c', 'region', 'd', 'e'])
  photo(records[0], 50.8, 25.4, 1200)
  photo(records[1], 12.7, 6.35, 4800)
  photo(records[2], 38.1, 19.05, 1600)
  photo(records[3], 19.05, 9.525, 800, 2)
  photo(records[4], 50.8, 25.4, 1200)
  photo(records[5], 50.8, 25.4, 600)
})

test('weighted columns, padding and gutters keep fractional native resolution', () => {
  const doc = project(2)
  doc.settings.padding = 24
  doc.settings.gap = 48
  doc.columns[1].widthWeight = 3
  doc.columns[1].tiles = [newTile('field', 'b')]
  const [a, b] = imageQuality(doc, assets, 100)
  photo(a, 23, 11.5, 2400 * 25.4 / 23)
  photo(b, 69, 34.5, 2400 * 25.4 / 69)
})

test('SVG viewport dimensions never count as pixel resolution, including embedded and local artwork', () => {
  const doc = project()
  const plot = newTile('plot', 'vector')
  plot.insets = [newInset(0, 'mixed-inset', 'mixed'), newInset(1, 'raster', 'detail')]
  const mixed = newTile('mixed', 'hybrid')
  mixed.insets = [newInset(0, 'local'), newInset(1, 'plot-inset', 'plot')]
  doc.columns[0].tiles = [plot, mixed]
  const records = imageQuality(doc, assets, 100)
  assert.deepEqual(records.map(r => r.type), ['svg', 'embedded', 'photo', 'embedded', 'embedded', 'svg'])
  for (const r of records.filter(r => r.type !== 'photo')) assert.equal(r.ppi, null)
  near(records[1].widthMm, 34)
  near(records[1].heightMm, 34)
  photo(records[2], 34, 17, 600 * 25.4 / 34)
  assert.equal(records[4].zoom, 3)
})

test('photo warnings locate the box relative to the complete figure and request the whole source', () => {
  const doc = project(2)
  doc.columns[0].tiles.push(newTile('field', 'b'))
  const t = newTile('field', 'c')
  t.insets = [{ ...newInset(0, 'zoom'), size: 0.5, zoom: 3 },
    { ...newInset(1, 'independent', 'detail'), size: 0.5, zoom: 2 }]
  doc.columns[1].tiles = [newTile('field','d'), t]
  const [main, linked, inset] = imageQuality(doc, assets, 101.6).filter(q => q.tileId === t.id)
  near(main.leftMm, 50.8)
  near(main.topMm, 25.4)
  near(linked.leftMm, 50.8 + 0.95 * 25.4)
  near(linked.topMm, 25.4 + 0.95 * 12.7)
  near(inset.leftMm, 50.8 + 0.05 * 25.4)
  near(inset.topMm, linked.topMm)
  assert.deepEqual(requiredPixels(linked, assets, 600), { width: 3600, height: 1800 })
  assert.deepEqual(requiredPixels(inset, assets, 601), { width: 1202, height: 601 })
  assert.equal(requiredPixels(inset, assets, Infinity),undefined)
})

test('same framing advice accounts for rotation and rectangular crops without swapping the source axes', () => {
  const doc = project()
  const t = doc.columns[0].tiles[0]
  t.crop = { rotation: 90, scale: 1.5, panX: -1, panY: 0.75 }
  const [photo] = imageQuality(doc,assets,101.6)
  assert.deepEqual(requiredPixels(photo,assets,300),{width:3600, height:1800})
  t.assetId = 'plot'
  assert.equal(requiredPixels(imageQuality(doc,assets,101.6)[0],assets,300),undefined)
})

test('empty projects produce no records and invalid physical widths are rejected', () => {
  assert.deepEqual(imageQuality(newDocument(), {}, 85), [])
  for (const width of [0, -1, Infinity, NaN]) assert.throws(() => imageQuality(project(), assets, width), RangeError)
})
