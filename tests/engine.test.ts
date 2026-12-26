import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultCrop, newColumn, newDocument, newTile, type AssetsMap, type CropState, type PhotoTile,
} from '../src/types/collage.ts'
import { computeLayout, effectiveRatio } from '../src/engine/layout.ts'
import { computeImageDrawRect, panCrop, resizeFrameHeight, rotateCrop } from '../src/engine/cropMath.ts'
import { balanceColumns, equalizePair, resizePair } from '../src/engine/balanceColumns.ts'

const near = (actual: number, expected: number, tol = 1e-7) =>
  assert.ok(Math.abs(actual - expected) < tol, actual + ' ≠ ' + expected)

test('keyboard and pointer height steps preserve frames already outside the usual aspect limits', () => {
  assert.equal(resizeFrameHeight(1200, 10, 4), 14)
  assert.equal(resizeFrameHeight(1200, 10, -4), 10)
  assert.equal(resizeFrameHeight(10, 1200, -4), 1196)
  assert.equal(resizeFrameHeight(10, 1200, 4), 1200)
  assert.equal(resizeFrameHeight(120, 120, -200), 10)
  assert.equal(resizeFrameHeight(120, 120, 2000), 1440)
})

function asset(id: string, naturalWidth: number, naturalHeight: number) {
  return { id, name: id, naturalWidth, naturalHeight, mimeType: 'image/png' }
}
const assets: AssetsMap = {
  wide: asset('wide', 1000, 500), tall: asset('tall', 300, 450), square: asset('square', 10, 10),
}
function docOf(...groups: string[][]) {
  const doc = newDocument()
  doc.columns = groups.map((ids, index) => ({
    ...newColumn('col' + index),
    tiles: ids.map((id, i) => newTile(id, index + '-' + i)),
  }))
  return doc
}

test('default template has three equal columns and no extraneous height', () => {
  const doc = newDocument()
  assert.equal(doc.columns.length, 3)
  assert.equal(doc.settings.exportFormat, 'image/png')
  const l = computeLayout(doc, {}, 1200)
  near(l.totalHeight, 48)
  near(l.columns[0].width, 1120 / 3)
  near(l.columns[2].x + l.columns[2].width, 1176)
  assert.deepEqual(Object.keys(l.tiles), [])
  assert.equal(l.columns[0].height, 0)
})

test('weighted layout has precisely one gap between successive tiles', () => {
  const doc = docOf(['wide', 'tall'], ['square'])
  doc.columns[0].widthWeight = 3
  const l = computeLayout(doc, assets)
  near(l.columns[0].width, 852)
  near(l.columns[1].width, 284)
  near(l.tiles['0-0'].x, 24)
  near(l.tiles['0-1'].y, 24 + 426 + 16)
  near(l.tiles['1-0'].x, 24 + 852 + 16)
  near(l.totalHeight, 48 + 426 + 16 + 1278)
  near(l.tiles['0-0'].radius, 8)
})

test('uneven columns, rotations, custom ratios and all spacing scale linearly', () => {
  const doc = docOf(['square', 'tall'], ['tall'], ['wide'])
  doc.columns[0].tiles[1].crop.rotation = 90
  doc.columns[2].tiles[0].aspectMode = 'custom'
  doc.columns[2].tiles[0].customAspectRatio = 4 / 5
  const snapshot = JSON.stringify(doc)
  const layout = computeLayout(doc, assets, 777.75)
  for (const width of [1200, 2400, 3600, 4953]) {
    const z = width / layout.totalWidth
    const out = computeLayout(doc, assets, width)
    for (const [id, r] of Object.entries(layout.tiles)) {
      for (const k of ['x', 'y', 'width', 'height', 'radius'] as const) near(out.tiles[id][k], r[k] * z)
    }
    near(out.totalHeight, layout.totalHeight * z)
    near(out.gap, layout.gap * z)
    near(out.padding, layout.padding * z)
  }
  assert.equal(JSON.stringify(doc), snapshot)
})

test('effective ratio switches orientation and ignores an invalid or inactive custom ratio', () => {
  const t: PhotoTile = { ...newTile('wide'), customAspectRatio: 0.5 }
  for (const rotation of [0, 90, 180, 270] as const) {
    t.crop.rotation = rotation
    near(effectiveRatio(t, assets.wide), rotation % 180 ? 0.5 : 2)
  }
  t.aspectMode = 'custom'
  t.customAspectRatio = 1.7
  near(effectiveRatio(t, assets.wide), 1.7)
  t.customAspectRatio = -1
  near(effectiveRatio(t, assets.wide), 0.5)
})

test('geometry rejects unusable inputs instead of producing infinite canvas dimensions', () => {
  const doc = docOf(['unknown'])
  assert.throws(() => computeLayout(doc, assets), /素材/)
  assert.throws(() => computeLayout(doc, assets, 0), RangeError)
  doc.columns[0].widthWeight = NaN
  assert.throws(() => computeLayout(doc, assets), RangeError)
  assert.throws(() => computeImageDrawRect(200, 300, 0, 0, defaultCrop), RangeError)
})

test('cover, offsets and pan use the visible axes and preserve non-scrollable coordinates', () => {
  const r = computeImageDrawRect(200, 200, 900, 300, defaultCrop)
  near(r.baseScale, 2 / 3)
  near(r.drawW, 600)
  near(r.drawH, 200)
  near(r.maxPanX, 200)
  near(r.maxPanY, 0)
  const next = panCrop(defaultCrop, r, 50, 2000)
  near(next.panX, 0.25)
  near(next.panY, 0)
  near(computeImageDrawRect(200, 200, 900, 300, next).offsetX, 50)
  near(panCrop(next, r, 4000, 0).panX, 1)
  near(panCrop(next, r, -4000, 0).panX, -1)
})

test('quarter turns rotate the pan, swap the draw axes, and return to the start', () => {
  const crop: CropState = { scale: 2, panX: 1, panY: -0.5, rotation: 0 }
  let next = rotateCrop(crop)
  const r = computeImageDrawRect(200, 300, 400, 200, next)
  near(r.rotW, 200)
  near(r.rotH, 400)
  near(r.imageWidth, 800)
  near(r.imageHeight, 400)
  near(r.drawW, 400)
  near(r.drawH, 800)
  near(r.offsetX, 50)
  near(r.offsetY, 250)
  for (let i = 0; i < 3; i++) next = rotateCrop(next)
  assert.deepEqual(next, crop)
})

test('all rotations, zoom factors and edge pans cover the frame without losing scale invariance', () => {
  for (const rotation of [0, 90, 180, 270] as const) {
    for (const scale of [1, 1.16, 3]) for (const panX of [-1, 0, 1]) for (const panY of [-1, 0, 1]) {
      const crop = { rotation, scale, panX, panY }
      const r = computeImageDrawRect(215, 142, 317, 433, crop)
      const big = computeImageDrawRect(645, 426, 317, 433, crop)
      assert.ok(r.x <= 1e-7 && r.y <= 1e-7)
      assert.ok(r.x + r.drawW >= 215 - 1e-7 && r.y + r.drawH >= 142 - 1e-7)
      for (const k of ['centerX', 'centerY', 'imageWidth', 'imageHeight', 'x', 'y'] as const) {
        near(big[k], 3 * r[k])
      }
    }
  }
})

test('balance uses the closed-form solution including different gap counts and is non-destructive', () => {
  const doc = docOf(['square', 'square'], ['tall'], ['wide', 'wide', 'square'])
  const before = structuredClone(doc)
  const columns = balanceColumns(doc, assets)
  const l = computeLayout({ ...doc, columns }, assets)
  const H = (1120 + 16 / 2 + 32 / 2) / (1 / 2 + 1 / 1.5 + 1 / 2)
  l.columns.forEach(c => near(c.height, H))
  near(l.columns[0].width, (H - 16) / 2)
  assert.deepEqual(doc, before)
  columns.forEach((c, index) => assert.equal(c.tiles, doc.columns[index].tiles))
})

test('balance reserves average empty widths and still aligns populated columns including rotated tiles', () => {
  const doc = docOf([], ['tall'], [], ['square', 'wide'])
  doc.columns[1].tiles[0].crop.rotation = 90
  doc.columns[3].tiles[0].aspectMode = 'custom'
  doc.columns[3].tiles[0].customAspectRatio = 1.2
  const columns = balanceColumns(doc, assets)
  const l = computeLayout({ ...doc, columns }, assets, 3600)
  near(l.columns[1].height, l.columns[3].height)
  near(columns[0].widthWeight, 1)
  near(columns[2].widthWeight, 1)
  assert.deepEqual(balanceColumns(docOf([], []), assets).map(c => c.widthWeight), [1, 1])
})

test('a constrained tall column cannot shrink below ten percent after normalization', () => {
  const doc = docOf(Array(90).fill('tall'), ['wide'], ['square'], [])
  doc.settings.gap = 64
  const columns = balanceColumns(doc, assets)
  const l = computeLayout({ ...doc, columns }, assets)
  near(l.columns[0].width, 0.1 * l.usableWidth)
  near(l.columns[1].height, l.columns[2].height)
  near(l.columns[3].width, l.usableWidth * 0.25)
  near(columns.reduce((sum, c) => sum + c.widthWeight, 0), 4)
})

test('resizing preserves aggregate and unaffected widths at both limits', () => {
  const doc = docOf([], [], [])
  const left = resizePair(doc.columns, 1, -0.7)
  assert.equal(left[0], doc.columns[0])
  near(left[1].widthWeight / 3, 0.12)
  near(left[1].widthWeight + left[2].widthWeight, 2)
  const right = resizePair(left, 1, 3)
  near(right[2].widthWeight / 3, 0.12)
  assert.deepEqual(equalizePair(right, 1), doc.columns)
})

test('one to six columns across 180 different datasets always stay inside the canvas', () => {
  for (let example = 0; example < 180; example++) {
    const n = 1 + example % 6
    const doc = docOf(...Array.from({ length: n }, (_, i) =>
      Array.from({ length: (i * 7 + example * 3) % 11 }, (_, j) => ['wide', 'tall', 'square'][(i + j) % 3])))
    doc.settings.padding = example % 101
    doc.settings.gap = example % 65
    const columns = balanceColumns(doc, assets)
    const l = computeLayout({ ...doc, columns }, assets, 1600 + example)
    near(l.columns.at(-1)!.x + l.columns.at(-1)!.width, l.totalWidth - l.padding)
    const free = l.columns.filter(c => c.height && c.width > 0.1 * l.usableWidth + 1e-7)
    for (const c of l.columns) assert.ok(c.width >= 0.1 * l.usableWidth - 1e-7)
    for (const c of free) near(c.height, free[0].height)
  }
})
