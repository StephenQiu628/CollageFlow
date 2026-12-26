import assert from 'node:assert/strict'
import { test } from 'node:test'
import { balanceColumns } from '../src/engine/balanceColumns.ts'
import { unusedIds } from '../src/engine/document.ts'
import { exportPlan } from '../src/engine/exportPlan.ts'
import { rowOrder } from '../src/engine/grid.ts'
import { newInset } from '../src/engine/insets.ts'
import { defaultLabels, formatLabel, labelMap, sequence } from '../src/engine/labels.ts'
import { computeLayout } from '../src/engine/layout.ts'
import { clearCanvas, paperPreset } from '../src/engine/paperPreset.ts'
import { replaceTileAsset } from '../src/engine/replace.ts'
import { compose, svgStyle, viewScale, withImportedText } from '../src/engine/svgText.ts'
import { fontPixels, mainSize } from '../src/engine/svgTypography.ts'
import { resetSvgExceptions, svgExceptions } from '../src/engine/typography.ts'
import { parseDocument } from '../src/storage/documentCodec.ts'
import { newDocument, newTile, type PhotoAsset } from '../src/types/collage.ts'

const main: PhotoAsset = {
  id: 'main', name: 'main.svg', mimeType: 'image/svg+xml', naturalWidth: 1800, naturalHeight: 900,
  svg: { texts: 7, embedded: false, complex: false },
}
const detail = { ...main, id: 'detail', name: 'detail.svg', naturalWidth: 1200, naturalHeight: 800 }
const paths = { ...main, id: 'paths', name: 'paths.svg', svg: { texts: 0, embedded: false, complex: false } }
const photo = { id: 'photo', name: 'photo.png', mimeType: 'image/png', naturalWidth: 900, naturalHeight: 900 }
const assets = { main, detail, paths, photo }
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)

test('SVG type hierarchy uses CSS units, inherited script ratios and the common label size', () => {
  near(fontPixels('12pt', 20), 16)
  near(fontPixels('0.7em', 20), 14)
  near(fontPixels('65%', 20), 13)
  near(fontPixels('1.2mm', 20), 1.2 * 96 / 25.4)
  near(fontPixels('inherit', 20), 20)
  near(mainSize([9, 11, 12, 18, 11, 11, NaN]), 11)
  near(mainSize([19, 12, 9]), 12)
})

function mixedPanels() {
  const doc = newDocument()
  doc.poolAssetIds = ['photo', 'paths', 'main', 'detail']
  doc.settings.labels = { ...defaultLabels, enabled: true, start: 25, series: 'upper', wrapper: 'square' }
  doc.settings.print = { widthMm: 127, ppi: 600 }
  doc.settings.svgText = { enabled: true, sizePt: 9, font: 'Helvetica', spacing: false }
  const top = newTile('main', 'a')
  const bottom = newTile('detail', 'b')
  bottom.label = { text: 'Inset B', position: { x: 0.4, y: 0.75 } }
  bottom.svgAdjust = { margin: 5.5, offsets: { '0': { x: 0.03, y: -0.09 } } }
  bottom.insets = [newInset(0, 'region'), newInset(1, 'zoom', 'paths')]
  top.split = { direction: 'vertical', share: 0.5, second: bottom }
  const left = newTile('photo', 'c')
  const right = newTile('main', 'd')
  right.crop = { scale: 1.75, panX: 0.25, panY: -0.4, rotation: 90 }
  right.label = { hidden: true, text: 'Omitted' }
  left.split = { direction: 'horizontal', share: 0.38, second: right }
  const last = newTile('main', 'e')
  last.split = { direction: 'vertical', share: 0.5, second: newTile('photo', 'f') }
  doc.columns[0].tiles = [top, newTile('photo', 'g')]
  doc.columns[1].tiles = [left, newTile('detail', 'h')]
  doc.columns[2].tiles = [last]
  return doc
}

test('SVG exceptions follow panel labels and split partners and clear only the listed placements', () => {
  const doc = mixedPanels()
  const bottom = doc.columns[0].tiles[0].split!.second
  const photo = doc.columns[1].tiles[0]
  const right = photo.split!.second
  bottom.keepSvgText = true
  bottom.insets![0].keepSvgText = true
  bottom.insets![1].keepSvgText = true // text already outlined
  right.keepSvgText = true
  photo.insets = [{ ...newInset(0, 'standalone', 'main'), keepSvgText: true }]
  const before = structuredClone(doc)
  const rows = svgExceptions(doc, assets)
  assert.deepEqual(rows.map(r => r.location), ['[Z] 小图 1', '子图 3 主图', 'Inset B 主图', 'Inset B 小图 1'])
  assert.deepEqual(rows.map(r => r.filename), ['main.svg', 'main.svg', 'detail.svg', 'detail.svg'])
  assert.equal(rows[3].reason, '文字放大 3 倍')
  const next = resetSvgExceptions(doc, assets)
  assert.deepEqual(doc, before)
  assert.deepEqual(svgExceptions(next, assets), [])
  assert.equal(resetSvgExceptions(next, assets), next)
  const edited = next.columns[0].tiles[0].split!.second
  assert.equal(edited.svgAdjust, bottom.svgAdjust)
  assert.equal(edited.insets![1], bottom.insets![1])
  assert.equal(edited.insets![0].zoom, 3)
  assert.equal(next.columns[1].tiles[0].split!.second.crop, right.crop)
  assert.equal(next.columns[2].tiles[0], doc.columns[2].tiles[0])
  assert.equal(next.settings,doc.settings)
  assert.equal(exportPlan(next,assets,2400,'image/png').skipped,0)
})

test('turning off uniform text or using 1× zoom leaves inactive overrides alone', () => {
  const doc = mixedPanels()
  const first = doc.columns[0].tiles[0]
  first.insets = [{ ...newInset(0,'one'), keepSvgText: true, zoom: 1 }]
  assert.deepEqual(svgExceptions(doc, assets), [])
  assert.equal(resetSvgExceptions(doc, assets),doc)
  first.keepSvgText = true
  doc.settings.svgText!.enabled = false
  assert.deepEqual(svgExceptions(doc, assets), [])
  assert.equal(resetSvgExceptions(doc, assets),doc)
})

test('paper preset consumes an empty artboard in library order, without extra columns or duplicate history', () => {
  const doc = newDocument()
  assert.equal(paperPreset(doc), doc)
  for (const ids of [['z'], ['z', 'a'], ['z', 'a', '5', '4', '2', '1', 'B']]) {
    const blank = { ...doc, poolAssetIds: ids }
    const next = paperPreset(blank)
    assert.equal(next.columns.length, Math.min(ids.length, 3))
    assert.deepEqual(rowOrder(next).map(t => t.assetId), ids)
    assert.equal(new Set(rowOrder(next).map(t => t.id)).size, ids.length)
    assert.equal(next.settings.grid, true)
    assert.equal(next.settings.backgroundColor, '#ffffff')
    assert.equal(next.settings.borderRadius, 0)
    assert.equal(next.settings.exportMode, 'print')
    assert.deepEqual(next.settings.print, { widthMm: 180, ppi: 300 })
    assert.deepEqual(next.settings.labels, { ...defaultLabels, enabled: true, outside: true })
    assert.equal(paperPreset(next), next)
    assert.equal(clearCanvas(blank), blank)
    assert.deepEqual(rowOrder(blank), [])
  }
})

test('an existing composition keeps pairs, crop, insets, custom labels and unused assets through the preset', () => {
  const doc = mixedPanels()
  doc.poolAssetIds.splice(1, 0, 'unused')
  const [first, second, third] = doc.columns
  third.tiles.push(second.tiles.pop()!)
  first.widthWeight = 2
  doc.settings.backgroundColor = '#000000'
  doc.settings.labels = { ...doc.settings.labels!, outside: false, color: '#FFFFFF', sizePt: 9.6 }
  const before = structuredClone(doc)
  const next = paperPreset(doc)
  assert.deepEqual(doc, before)
  assert.deepEqual(next.columns.map(c => c.tiles.map(t => t.id)), [['a', 'g'], ['c', 'h'], ['e']])
  assert.deepEqual(next.columns.map(c => c.widthWeight), [1, 1, 1])
  assert.deepEqual(rowOrder(next), rowOrder(before))
  assert.deepEqual(labelMap(next), labelMap(doc))
  assert.deepEqual(next.poolAssetIds, before.poolAssetIds)
  assert.deepEqual(unusedIds(next), ['unused'])
  assert.deepEqual(next.settings.print, before.settings.print)
  assert.deepEqual(next.settings.svgText, before.settings.svgText)
  assert.deepEqual(next.settings.labels, { ...before.settings.labels, outside: true, color: '#000000' })
  assert.equal(paperPreset(next), next)
  const cleared = clearCanvas(doc)
  assert.deepEqual(cleared.columns, before.columns.map(c => ({ ...c, tiles: [] })))
  assert.deepEqual(cleared.settings, before.settings)
  assert.deepEqual(unusedIds(cleared), before.poolAssetIds)
  assert.equal(clearCanvas(cleared), cleared)
  assert.deepEqual(doc, before)
})

test('letter carry, Roman subtractive notation and each punctuation option have explicit boundaries', () => {
  assert.deepEqual([1, 26, 27, 52, 53, 702, 703].map(i => sequence(i, 'lower')),
    ['a', 'z', 'aa', 'az', 'ba', 'zz', 'aaa'])
  assert.equal(formatLabel(27, 'upper', 'square'), '[AA]')
  assert.equal(formatLabel(105, 'number', 'dot'), '105.')
  assert.equal(formatLabel(944, 'roman', 'right'), 'cmxliv)')
  assert.equal(formatLabel(3999, 'roman-upper', 'round'), '(MMMCMXCIX)')
  assert.equal(formatLabel(4000, 'roman', 'none'), '4000')
  for (const n of [0, -1, 1.2, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => sequence(n, 'upper'), RangeError)
  }
})

test('row and column numbering interleave split members, consume overrides and skip hidden panels', () => {
  const doc = mixedPanels()
  assert.deepEqual({ ...labelMap(doc) }, {
    a: '[Y]', c: '[Z]', e: '[AA]', b: 'Inset B', f: '[AC]', g: '[AD]', h: '[AE]',
  })
  doc.settings.labels!.order = 'column'
  assert.deepEqual({ ...labelMap(doc) }, {
    a: '[Y]', b: 'Inset B', g: '[AA]', c: '[AB]', h: '[AC]', e: '[AD]', f: '[AE]',
  })
  const child = doc.columns[0].tiles[0].split!.second
  child.label = { text: '[Y]' }
  const plan = exportPlan(doc, assets, 1200)
  assert.equal(plan.repeated, true)
  assert.equal(plan.labelCount, 7)
  assert.equal(plan.draws.find(d => d.tile.id === 'd')?.label, null)
  doc.settings.labels!.enabled = false
  assert.deepEqual(Object.keys(labelMap(doc)), [])
  assert.equal(exportPlan(doc, assets, 1200).repeated, false)
})

test('free columns balance mixed split gutters and outside label bands without altering any frame', () => {
  const doc = mixedPanels()
  const before = structuredClone(doc)
  const columns = balanceColumns(doc, assets)
  assert.deepEqual(doc, before)
  assert.deepEqual(columns.map(c => c.tiles), before.columns.map(c => c.tiles))
  for (const width of [371.5, 1200, 2357]) {
    const layout = computeLayout({ ...doc, columns }, assets, width)
    const { a, b, c, d, f, g, h } = layout.tiles
    const band = 9 / 72 * 25.4 / 127 * width * 1.45
    near(b.y - (a.y + a.height), band + layout.gap / 2)
    near(d.x - (c.x + c.width), layout.gap / 2)
    near(g.y - (b.y + b.height), band + layout.gap)
    for (const end of [g, h, f]) near(end.y + end.height, layout.totalHeight - layout.padding)
  }
})

test('only editable SVG text enables unified sizing, with explicit preferences taking precedence', () => {
  const doc = newDocument()
  assert.equal(withImportedText(doc, [photo, paths]), doc)
  const enabled = withImportedText(doc, [paths, main])
  assert.equal(doc.settings.svgText, undefined)
  assert.deepEqual(enabled.settings.svgText, { enabled: true, sizePt: 8, font: 'original' })
  assert.deepEqual(enabled.settings.print, { widthMm: 180, ppi: 300 })
  assert.equal(withImportedText(enabled, [detail]), enabled)
  doc.settings.print = { widthMm: 85, ppi: 600 }
  assert.deepEqual(withImportedText(doc, [main]).settings.print, doc.settings.print)
  doc.settings.svgText = { enabled: false, font: 'Arial', sizePt: 7.8, spacing: false }
  assert.equal(withImportedText(doc, [main]), doc)
  assert.equal(svgStyle(main, newTile(main.id), 500, doc.settings), undefined)
})

function typography() {
  const doc = newDocument()
  doc.columns = doc.columns.slice(0, 1)
  doc.poolAssetIds = [main.id, detail.id, paths.id]
  doc.settings.padding = 0
  doc.settings.print = { widthMm: 127, ppi: 600 }
  doc.settings.svgText = { enabled: true, font: 'Helvetica', sizePt: 9, spacing: false }
  const tile = newTile(main.id, 'plot')
  tile.crop = { rotation: 90, scale: 1.5, panX: -0.5, panY: 0.1 }
  tile.svgAdjust = { margin: 12, offsets: { '1': { x: 0.05, y: -0.025 } } }
  const region = { ...newInset(0, 'local'), zoom: 4 }
  const separate = { ...newInset(1, 'external', detail.id), size: 0.25, zoom: 2 }
  tile.insets = [region, separate, newInset(2, 'outlined', paths.id)]
  doc.columns[0].tiles.push(tile)
  return { doc, tile, region, separate }
}

test('logical SVG type stays at 9 pt across output sizes, crop, quarter turn and both kinds of inset', () => {
  const { doc, tile } = typography()
  for (const width of [600, 1200, 2519]) {
    const plan = exportPlan(doc, assets, width)
    assert.deepEqual([plan.svgCount, plan.adjusted, plan.outlined, plan.skipped], [3, 2, 1, 0])
    const [frame] = plan.draws
    const [local, external] = frame.insets
    near(frame.displayWidth, 3600)
    near(local.displayWidth, frame.displayWidth)
    near(external.displayWidth, 600)
    const base = svgStyle(main, tile, frame.displayWidth, doc.settings)!
    const linked = svgStyle(main, tile, local.displayWidth, doc.settings, local.inset)!
    const independent = svgStyle(detail, tile, external.displayWidth, doc.settings, external.inset)!
    assert.deepEqual([base.textZoom, linked.textZoom, independent.textZoom], [1, 4, 1])
    assert.deepEqual([base.adjust, linked.adjust, independent.adjust], [tile.svgAdjust, tile.svgAdjust, undefined])
    // A 127 mm figure is exactly 5 inches wide. The displayed em must span 1/40 of the page.
    for (const [style, draw, asset] of [
      [base, frame.draw, main], [linked, local.draw, main], [independent, external.draw, detail],
    ] as const) {
      assert.equal(style.font, 'Helvetica')
      assert.equal(style.spacing, false)
      near(style.fontPx / style.textZoom * draw.imageWidth / asset.naturalWidth, width / 40)
    }
  }
  const typeSize = () => svgStyle(main, tile, 3600, doc.settings)!.fontPx
  near(typeSize(), 15)
  doc.settings.print!.ppi = 300
  near(typeSize(), 15)
  doc.settings.print!.widthMm = 254
  near(typeSize(), 7.5)
})

test('linked text may magnify with the parent while independent SVGs opt out separately', () => {
  const { doc, tile, region, separate } = typography()
  const style = (asset: PhotoAsset, inset?: typeof region) => svgStyle(asset, tile, 600, doc.settings, inset)
  assert.equal(style(photo), undefined)
  assert.equal(style(paths), undefined)
  assert.equal(style(main, { ...separate, assetId: main.id })!.adjust, undefined)
  region.keepSvgText = true
  assert.deepEqual(style(main, region), style(main))
  assert.equal(style(main, region)!.textZoom, 1)
  tile.keepSvgText = true
  assert.equal(style(main), undefined)
  assert.equal(style(main, region), undefined)
  assert.equal(style(detail, separate)!.font, 'Helvetica')
  const plan = exportPlan(doc, assets, 1200)
  assert.deepEqual([plan.adjusted, plan.skipped], [1, 1])
  separate.keepSvgText = true
  assert.equal(style(detail, separate), undefined)
  assert.equal(exportPlan(doc, assets, 1200).skipped, 2)
  const next = replaceTileAsset(doc, tile.id, main, detail)
  const swapped = next.columns[0].tiles[0]
  assert.equal(swapped.svgAdjust, undefined)
  assert.equal(swapped.keepSvgText, undefined)
  assert.deepEqual(swapped.insets, tile.insets)
  assert.equal(tile.svgAdjust!.margin, 12)
})

test('viewBox scaling respects meet, slice and nonuniform axes before a rotated text transform', () => {
  assert.deepEqual(viewScale(600, 300, 100, 100, 'xMaxYMin meet'), { a: 3, b: 0, c: 0, d: 3 })
  assert.deepEqual(viewScale(600, 300, 100, 100, 'xMidYMid slice'), { a: 6, b: 0, c: 0, d: 6 })
  const stretched = viewScale(600, 300, 100, 100, 'none')
  assert.deepEqual(stretched, { a: 6, b: 0, c: 0, d: 3 })
  const rotated = compose(stretched, { a: 0, b: 1, c: -1, d: 0 })
  assert.deepEqual(rotated, { a: 0, b: 3, c: -6, d: 0 })
})

test('paper settings and nested panel fields survive JSON and malformed edits are rejected', () => {
  const doc = paperPreset(mixedPanels())
  assert.deepEqual(parseDocument(JSON.stringify(doc)), doc)
  const corruptions: Record<string, (d: typeof doc) => void> = {
    'background coerced from array': d => Object.assign(d.settings, { backgroundColor: ['#ffffff'] }),
    'non-boolean grid': d => Object.assign(d.settings, { grid: 'false' }),
    'invalid print width': d => { d.settings.print!.widthMm = 0 },
    'fractional ppi': d => { d.settings.print!.ppi = 299.9 },
    'invalid label series': d => Object.assign(d.settings.labels!, { series: 'invalid' }),
    'fractional start': d => { d.settings.labels!.start = 0.5 },
    'start beyond Roman range': d => { d.settings.labels!.start = 4000 },
    'non-boolean spacing': d => Object.assign(d.settings.svgText!, { spacing: 0 }),
    'invalid SVG size hierarchy': d => Object.assign(d.settings.svgText!, { mode: 'unknown' }),
    'unsupported typeface': d => Object.assign(d.settings.svgText!, { font: 'unsupported' }),
    'overlarge margin': d => { d.columns[0].tiles[0].split!.second.svgAdjust!.margin = 31 },
    'noncanonical text index': d => { d.columns[0].tiles[0].split!.second.svgAdjust!.offsets['01'] = { x: 0, y: 0 } },
    'invalid split share': d => { d.columns[1].tiles[0].split!.share = 0.1 },
    'nested split': d => {
      d.columns[0].tiles[0].split!.second.split = { direction: 'horizontal', share: 0.5, second: newTile(main.id) }
    },
    'multi-line label': d => { d.columns[0].tiles[0].split!.second.label!.text = 'A\nB' },
    'label outside frame': d => { d.columns[0].tiles[0].split!.second.label!.position!.y = 1.01 },
    'inset shares panel id': d => { d.columns[0].tiles[0].split!.second.insets![0].id = 'h' },
    'unknown inset source': d => { d.columns[0].tiles[0].split!.second.insets![1].assetId = 'missing' },
    'inset opt-out type': d => Object.assign(d.columns[0].tiles[0].split!.second.insets![1], { keepSvgText: 1 }),
  }
  for (const [name, corrupt] of Object.entries(corruptions)) {
    const bad = structuredClone(doc)
    corrupt(bad)
    assert.throws(() => parseDocument(JSON.stringify(bad)), name)
  }
})
