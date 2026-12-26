import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newDocument, newTile } from '../src/types/collage.ts'
import { exportPlan } from '../src/engine/exportPlan.ts'
import { balanceColumns } from '../src/engine/balanceColumns.ts'
import { parseDocument } from '../src/storage/documentCodec.ts'

const asset = { id: 'example', naturalWidth: 2400, naturalHeight: 1500, mimeType: 'image/png',
  name: 'example.png', thumbUrl: 'blob:temporary' }
const assets = { [asset.id]: asset }
function fixture() {
  const d = newDocument()
  d.poolAssetIds = [asset.id]
  d.columns = [d.columns[0]]
  d.columns[0].tiles.push(newTile(asset.id))
  d.settings.padding = 0
  d.settings.borderRadius = 0
  return d
}

test('export width, height, and upscaling warnings follow the decoded original', () => {
  const doc = fixture()
  const p = exportPlan(doc, assets, 2400)
  assert.equal(p.height, 1500)
  assert.equal(p.draws[0].draw.imageWidth, 2400)
  assert.equal(p.cropped, 0)
  assert.equal(p.upscaled, 0)
  assert.equal(p.maxNativeWidth, 2400)
  const large = exportPlan(doc, assets, 3600)
  assert.equal(large.height, 2250)
  assert.equal(large.upscaled, 1)
  assert.equal(large.maxNativeWidth, 2400)
})

test('preflight accounts for rotation, frame ratio and crop scale, not just file width', () => {
  const doc = fixture()
  const t = doc.columns[0].tiles[0]
  t.crop.rotation = 270
  const rotated = exportPlan(doc, assets, 1500)
  assert.equal(rotated.height, 2400)
  assert.equal(rotated.cropped, 0)
  assert.equal(rotated.upscaled, 0)
  t.aspectMode = 'custom'
  t.customAspectRatio = 1
  t.crop.scale = 1.5
  const clipped = exportPlan(doc, assets, 1200)
  assert.equal(clipped.cropped, 1)
  assert.equal(clipped.upscaled, 1)
  assert.equal(clipped.maxNativeWidth, 1000)
  assert.equal(clipped.height, 1200)
})

test('preflight rejects invalid widths, blank projects, excessive heights and unsafe allocations', () => {
  const doc = fixture()
  for (const w of [0, NaN, -100, 1.25, Infinity, 32768]) assert.throws(() => exportPlan(doc, assets, w), RangeError)
  assert.throws(() => exportPlan(newDocument(), {}, 2400), /放入/)
  assert.throws(() => exportPlan(doc, assets, 25000), /画布过大/)
  doc.columns[0].tiles = Array.from({length: 50}, () => newTile(asset.id))
  assert.throws(() => exportPlan(doc, assets, 2400), /画布过大/)
})

test('document JSON carries identifiers, settings and crop state only, no runtime URLs', () => {
  const doc = fixture()
  doc.columns[0].tiles[0].crop.panX = -0.67
  doc.columns[0].tiles[0].crop.scale = 2.1
  const json = JSON.stringify(doc)
  assert.doesNotMatch(json, /blob:|base64|thumbUrl/)
  assert.deepEqual(parseDocument(json), doc)
})

test('malformed records and future versions cannot silently overwrite an existing workspace', () => {
  const d = fixture()
  for (const bad of [{ ...d, version: 2 }, { ...d, columns: [] }, { ...d, poolAssetIds: [] },
    { ...d, settings: { ...d.settings, gap: -1 } }, { ...d, columns: [d.columns[0], d.columns[0]] }]) {
    assert.throws(() => parseDocument(JSON.stringify(bad)))
  }
  const t = d.columns[0].tiles[0]
  t.crop.panY = 4
  assert.throws(() => parseDocument(JSON.stringify(d)))
  t.crop.panY = 0
  t.aspectMode = 'custom'
  assert.throws(() => parseDocument(JSON.stringify(d)))
})

test('zero-gap adjacent frames resolve to a common integer boundary at any export width', () => {
  const d = newDocument()
  d.settings.gap = d.settings.padding = d.settings.borderRadius = 0
  d.columns.forEach(c => { c.tiles = [newTile(asset.id), newTile(asset.id)] })
  for (const width of [1200, 1223, 1499, 2401, 3600]) {
    const p = exportPlan(d, assets, width)
    const boxes = p.draws.map(item => item.rect)
    assert.equal(boxes[0].x,0)
    assert.equal(boxes[0].width,boxes[2].x)
    assert.equal(boxes[2].x+boxes[2].width,boxes[4].x)
    assert.equal(boxes[4].x+boxes[4].width,width)
    for (const i of [0,2,4]) {
      assert.equal(boxes[i].height, boxes[i+1].y)
      assert.equal(boxes[i+1].y+boxes[i+1].height,p.height)
    }
    assert.equal(p.cropped,0)
  }
  assert.throws(()=>exportPlan(d,assets,1),/像素/)
})

function figures(sizes: [number, number][]) {
  return Object.fromEntries(sizes.map(([naturalWidth, naturalHeight], i) =>
    [String(i), { ...asset, id: String(i), naturalWidth, naturalHeight }]))
}

test('half-pixel boundaries agree when padding and heights accumulate in different orders', () => {
  const d = newDocument()
  d.settings.gap = d.settings.borderRadius = 0
  const images = figures([[1000, 800], [1000, 700], [1920, 1080]])
  d.columns[0].tiles = Object.keys(images).map(id => newTile(id))
  const { draws } = exportPlan(d, images, 1223)
  const [, second, third] = draws
  assert.equal(second.rect.y + second.rect.height, third.rect.y)
  assert.equal(third.rect.y, 612)
  assert.equal(third.ideal.y, 611.5)
})

test('balanced columns ending at the same half pixel include the same final scanline', () => {
  const d = newDocument()
  d.settings.gap = d.settings.padding = d.settings.borderRadius = 0
  const images = figures([[600, 900], [1000, 900], [800, 550]])
  d.columns.forEach((column, i) => { column.tiles = [newTile(String(i))] })
  d.columns = balanceColumns(d, images)
  const plan = exportPlan(d, images, 2400)
  assert.equal(plan.height, 743)
  assert.deepEqual(plan.draws.map(x => x.rect.height), [743, 743, 743])
  assert.equal(plan.cropped, 0)
})

test('WebP checks both edges against the selected format before decoding originals', () => {
  const d = fixture()
  const tall = { example: { ...asset, naturalWidth: 1200, naturalHeight: 6000 } }
  assert.equal(exportPlan(d, tall, 3600).height, 18000)
  assert.throws(() => exportPlan(d, tall, 3600, 'image/webp'), /WebP.*16383.*PNG/)
  d.settings.exportFormat = 'image/webp'
  assert.throws(() => exportPlan(d, tall, 3600), /WebP.*16383.*PNG/)
  assert.equal(exportPlan(d, tall, 3600, 'image/png').height, 18000)
  const wide = { example: { ...asset, naturalWidth: 6000, naturalHeight: 1200 } }
  assert.equal(exportPlan(d, wide, 16383).width, 16383)
  assert.throws(() => exportPlan(d, wide, 16384), /WebP.*16383.*PNG/)
  assert.equal(exportPlan(d, wide, 16384, 'image/jpeg').width, 16384)
  const strip = { example: { ...asset, naturalWidth: 1, naturalHeight: 18000 } }
  assert.throws(() => exportPlan(d, strip, 1), /WebP.*16383 px，请改用 PNG/)
})
