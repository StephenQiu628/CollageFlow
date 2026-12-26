import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newColumn, newDocument, newTile, type AssetsMap, type CollageDocument, type JournalTarget } from '../src/types/collage.ts'
import { figureHeight, journalById, journals, targetFor } from '../src/engine/journals.ts'
import { compareLayouts, journalBase, type JournalOptions } from '../src/engine/journalLayout.ts'
import { journalScore, type PaperReport } from '../src/engine/journalScore.ts'
import { rowOrder } from '../src/engine/grid.ts'
import { newInset } from '../src/engine/insets.ts'
import { defaultLabels, labelMap } from '../src/engine/labels.ts'
import { defaultMark } from '../src/engine/annotations.ts'
import { exportPlan } from '../src/engine/exportPlan.ts'
import { parseDocument } from '../src/storage/documentCodec.ts'
import { createProjectFile, readProjectFile, rebindAssets } from '../src/storage/projectFile.ts'

function photo(id: string, naturalWidth: number, naturalHeight: number) {
  return { id, name: id + '.png', naturalWidth, naturalHeight, mimeType: 'image/png' }
}
function plot(id: string, embedded = false) {
  return { id, name: id + '.svg', naturalWidth: 1800, naturalHeight: 900, mimeType: 'image/svg+xml',
    svg: { texts: 8, embedded, complex: false } }
}
const assets: AssetsMap = {
  field: photo('field', 6000, 3000), tall: photo('tall', 2400, 3600), tiny: photo('tiny', 120, 60),
  half: photo('half', 2446, 1001), plot: plot('plot'), hybrid: plot('hybrid', true),
}
function project(...groups: string[][]) {
  const doc = newDocument()
  doc.settings.padding = doc.settings.gap = 0
  doc.poolAssetIds = Object.keys(assets)
  doc.columns = groups.map((ids, i) => ({
    ...newColumn('column-' + i), tiles: ids.map((id, j) => newTile(id, i + '-' + j)),
  }))
  return doc
}
const keep: JournalOptions = { flow: 'keep', number: true, unify: true }
const target = (id: string, doc: CollageDocument) => targetFor(journalById(id), doc, assets)
const prepared = (doc: CollageDocument, t: JournalTarget) => compareLayouts(doc, assets, t, keep).best.doc
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)
function item(report: PaperReport, name: string) {
  const row = report.items.find(i => i.name === name)
  assert.ok(row, name)
  return row
}
function passes(report: PaperReport, name: string) {
  const row = item(report, name)
  return row.points === row.weight
}

test('every preset produces a measurable print layout with a distinct, persistent target', async () => {
  const doc = project(['field'], ['plot'])
  const initial = structuredClone(doc)
  const ids = new Set(journals.map(j => j.id))
  assert.equal(ids.size, journals.length)
  for (const id of ['mamobx', 'aapmcd', 'amlccd', 'aamick', 'jps', 'mrc', 'mme', 'mcp', 'advmat', 'wiley',
    'pj', 'ncomms', 'nature', 'polymer', 'european-polymer-journal', 'polymer-degradation-and-stability',
    'bomaf6', 'apaccd', 'mbs', 'afm', 'carbohydrate-polymers', 'composites-science-and-technology',
    'elsevier', 'custom']) assert.ok(ids.has(id), id)

  for (const spec of journals) {
    const goal = targetFor(spec, doc, assets)
    assert.equal(goal.kind, spec.publisher === 'ACS' ? 'color' : 'mixed', spec.id)
    assert.equal(goal.ppi, spec.kinds[goal.kind])
    if (spec.widths.length) assert.ok(spec.widths.includes(goal.widthMm))
    if (spec.id !== 'custom') assert.ok(spec.sources.some(([, link]) => link.startsWith('https://')))
    const { best, variants } = compareLayouts(doc, assets, goal, keep)
    assert.equal(variants.length, 1)
    assert.equal(best.preserve, true)
    assert.deepEqual(best.doc.columns, doc.columns)
    assert.deepEqual(best.doc.settings.print, { widthMm: goal.widthMm, ppi: goal.ppi })
    assert.deepEqual(best.doc.settings.journal, goal)
    assert.equal(best.doc.settings.exportMode, 'print')
    assert.equal(best.report.error, undefined, spec.id)
    assert.equal(best.report.score, 100, spec.id + JSON.stringify(best.report.items))
    assert.equal(best.report.points, best.report.total)
    assert.equal(best.report.pixelWidth, Math.ceil(goal.widthMm * goal.ppi / 25.4 - 1e-8))
    const saved = parseDocument(JSON.stringify(best.doc))
    const archive = await createProjectFile(saved, assets, async id => new Blob([id]))
    const restored = await readProjectFile(archive)
    assert.deepEqual(restored.doc, best.doc)
    const rebound = rebindAssets(restored.doc, restored.files.map((_, i) => 'new-' + i))
    assert.deepEqual(rebound.settings.journal, goal)
    assert.deepEqual(doc, initial)
  }
})

test('polymer titles keep their own size, lettering, inset, and artwork requirements', () => {
  const doc = project(['field'], ['plot'])
  doc.settings.print = { widthMm: 85, ppi: 600 }
  near(target('bomaf6', doc).widthMm, 82.5)
  assert.match(journalById('afm').sources[0][1], /advanced.*16163028/)
  assert.match(journalById('mbs').sources[0][1], /16165195/)
  const goal = target('apaccd', doc)
  const d = prepared(doc, goal)
  d.settings.svgText!.sizePt = 7
  d.settings.labels!.sizePt = 7
  const before = journalScore(d, assets, goal)
  assert.equal(passes(before, 'SVG 字号'), false)
  assert.match(item(before, '子图编号').detail, /8 pt/)
  assert.ok(before.manual.some(note => note.includes('小图')))
  const other = journalScore(d, assets, target('mamobx', d))
  assert.ok(passes(other, 'SVG 字号') && passes(other, '子图编号'))
})

test('manual notes are typeset in the proposal only and checked for fitting, line weight and contrast', () => {
  const base = project(['field'], ['plot'])
  const area = { x: 0, y: 0, width: 300, height: 300 }
  const note = defaultMark('text', area, { x: 50, y: 50 }, base.settings, 'word')
  const arrow = defaultMark('arrow', area, { x: 150, y: 50 }, base.settings, 'tip')
  base.annotations = [{ ...arrow, weightPt: .25 }]
  base.columns[0].tiles[0].annotations = [{ ...note, text: 'α', bold: true, sizePt: 14 }]
  const goal = target('mamobx', base)
  const { before, best } = compareLayouts(base, assets, goal, keep)
  assert.match(item(before, '手动标注').detail, /8 pt.*0.5 pt/)
  assert.equal(item(best.report, '手动标注').detail, '1 处细于 0.5 pt')
  assert.equal(best.doc.columns[0].tiles[0].annotations![0].bold, true)
  assert.equal(base.columns[0].tiles[0].annotations![0].sizePt, 14)
  assert.equal(compareLayouts(base, assets, goal, { ...keep, unify: false }).best.doc.columns, base.columns)
  base.annotations[0].weightPt = 1
  assert.equal(compareLayouts(base, assets, goal, keep).best.report.score, 100)
  base.annotations.push({ ...note, id: 'blank', text: '文字', fill: 'white', color: '#FFFFFF' })
  base.annotations.push({ ...note, id: 'big', text: 'α'.repeat(200) })
  const r = compareLayouts(base, assets, goal, keep).best.report
  assert.match(item(r, '手动标注').detail, /未填写.*缩小.*白字白底/)
  assert.ok(r.manual.some(message => message.includes('整图标注')))
})

test('Macromolecules uses its checklist widths and reserves twelve points per caption line', () => {
  const doc = project(['field'])
  doc.settings.print = { widthMm: 85, ppi: 600 }
  const single = target('mamobx', doc)
  near(single.widthMm, 82.55)
  assert.equal(prepared(doc, single).settings.exportFormat, 'image/tiff')
  doc.settings.print.widthMm = 180
  const goal = target('mamobx', doc)
  near(goal.widthMm, 177.8)
  assert.equal(goal.captionLines, 2)
  near(figureHeight(goal), (660 - 24) * 25.4 / 72)
  const tile = doc.columns[0].tiles[0]
  tile.aspectMode = 'custom'
  tile.customAspectRatio = goal.widthMm / figureHeight(goal)
  const ready = prepared(doc, goal)
  assert.ok(passes(journalScore(ready, assets, goal), '成图尺寸'))
  const over = journalScore(ready, assets, { ...goal, captionLines: 3 })
  assert.ok(!passes(over, '成图尺寸'))
  assert.match(item(over, '成图尺寸').detail, /图高上限/)
  assert.deepEqual(journalById('mamobx').kinds, { color: 300, gray: 600, line: 1200 })
})

test('Wiley journal line art selects 1200 ppi TIFF and differs from generic Wiley guidance', () => {
  const doc = project(['plot'], ['plot'])
  for (const id of ['jps', 'mrc', 'mme', 'mcp', 'advmat']) {
    const goal = target(id, doc)
    assert.deepEqual([goal.kind, goal.ppi, goal.textPt, goal.labelPt], ['line', 1200, 10, 12])
    const ready = prepared(doc, goal)
    assert.equal(ready.settings.exportFormat, 'image/tiff')
    assert.deepEqual(Object.values(labelMap(ready)), ['a', 'b'])
    const report = journalScore(ready, assets, goal)
    assert.equal(report.score, 100)
    assert.ok(!report.items.some(i => i.name === '原图清晰度'))
    ready.settings.exportFormat = 'image/png'
    assert.ok(journalScore(ready, assets, goal).score < report.score)
  }
  assert.equal(target('wiley', doc).ppi, 600)
  const mimeOnly = { ...assets, plot: { ...assets.plot, svg: undefined, mimeType: 'image/svg+xml' } }
  const inferred = targetFor(journalById('jps'), doc, mimeOnly)
  assert.deepEqual([inferred.kind, inferred.ppi], ['line', 1200])
  assert.ok(compareLayouts(doc, mimeOnly, inferred, keep).best.report.quality.every(q => q.type === 'svg'))
})

test('Elsevier takes the active artwork into account, including independent insets and embedded images', () => {
  const doc = project(['plot'])
  const root = doc.columns[0].tiles[0]
  assert.equal(target('polymer', doc).kind, 'line')
  root.insets = [newInset(0, 'local')]
  assert.equal(target('polymer', doc).kind, 'line')
  root.insets.push(newInset(1, 'photo', 'field'))
  const goal = target('polymer', doc)
  assert.deepEqual([goal.kind, goal.ppi], ['mixed', 500])
  const ready = prepared(doc, goal)
  const report = journalScore(ready, assets, goal)
  assert.equal(report.sourcePpi, 300)
  assert.equal(report.ppi, 500)
  ready.settings.print!.ppi = 300
  assert.ok(!passes(journalScore(ready, assets, goal), '文件与分辨率'))
  const hybrid = project(['hybrid'])
  const mixed = target('elsevier', hybrid)
  assert.equal(mixed.kind, 'mixed')
  assert.ok(journalScore(hybrid, assets, mixed).manual.some(note => note.includes('内嵌位图')))
  assert.equal(target('polymer', project(['field'])).kind, 'photo')
})

test('Nature uses 8 pt panel labels while Nature Communications matches its active 7 pt text', () => {
  const doc = project(['plot'], ['plot'])
  for (const id of ['nature', 'ncomms']) {
    const goal = target(id, doc)
    const ready = prepared(doc, goal)
    const labels = ready.settings.labels!
    assert.equal(ready.settings.svgText!.sizePt, 7)
    assert.equal(labels.sizePt, id === 'nature' ? 8 : 7)
    assert.deepEqual([labels.bold, labels.italic, labels.series, labels.wrapper], [true, false, 'lower', 'none'])
    assert.ok(passes(journalScore(ready, assets, goal), '子图编号'))
    labels.sizePt = id === 'nature' ? 7 : 8
    assert.ok(!passes(journalScore(ready, assets, goal), '子图编号'))
  }
  const photos = project(['field'], ['field'])
  const goal = target('ncomms', photos)
  const ready = prepared(photos, goal)
  ready.settings.svgText = { enabled: false, sizePt: 19, font: 'Arial' }
  assert.ok(passes(journalScore(ready, assets, goal), '子图编号'))
})

test('named presets retain publisher bounds even if stored target values have been altered', () => {
  const doc = project(['field'], ['field'])
  const acs = { ...target('mamobx', doc), widthMm: 190, labelPt: 3 }
  const report = journalScore(prepared(doc, acs), assets, acs)
  assert.ok(!passes(report, '成图尺寸'))
  assert.ok(!passes(report, '子图编号'))
  const nature = { ...target('nature', doc), labelPt: 3 }
  assert.ok(!passes(journalScore(prepared(doc, nature), assets, nature), '子图编号'))
  const tall = project(['tall'])
  const unlimited = { ...target('nature', tall), maxHeightMm: 0 }
  assert.ok(!passes(journalScore(prepared(tall, unlimited), assets, unlimited), '成图尺寸'))
})

test('custom and Polymer Journal compare the actual panel size with the requested point size', () => {
  const doc = project(['field'], ['field'])
  doc.settings.labels = { ...defaultLabels, enabled: true, sizePt: 4 }
  for (const id of ['custom', 'pj']) {
    const goal = { ...target(id, doc), labelPt: 12 }
    const kept = compareLayouts(doc, assets, goal, { ...keep, number: false }).best
    assert.equal(kept.doc.settings.labels!.sizePt, 4)
    assert.ok(!passes(kept.report, '子图编号'))
    const adapted = compareLayouts(doc, assets, goal, keep).best
    assert.equal(adapted.doc.settings.labels!.sizePt, 12)
    assert.ok(passes(adapted.report, '子图编号'))
    assert.ok(adapted.report.score > kept.report.score)
  }
})

test('manual layout preserves all edits and auto compares heights without losing groups, exceptions or unused assets', () => {
  const doc = project(['field', 'tall', 'field', 'plot'], ['plot', 'field'])
  doc.columns[0].widthWeight = 2
  doc.settings.labels = { ...defaultLabels, enabled: true, series: 'upper', order: 'column' }
  doc.settings.svgText = { enabled: true, font: 'original', sizePt: 11, spacing: false }
  const first = doc.columns[0].tiles[0]
  first.crop = { rotation: 90, scale: 1.75, panX: -0.5, panY: 0.4 }
  first.aspectMode = 'custom'
  first.customAspectRatio = 1.6
  first.label = { text: 'z', position: { x: 0.65, y: 0.3 } }
  first.insets = [newInset(0, 'magnify')]
  const partner = newTile('plot', 'partner')
  partner.keepSvgText = true
  partner.svgAdjust = { margin: 5, offsets: { '0': { x: 0.1, y: -0.2 } } }
  partner.insets = [{ ...newInset(0, 'independent', 'plot'), keepSvgText: true }]
  first.split = { direction: 'horizontal', share: 0.35, second: partner }
  doc.columns[1].tiles[1].label = { hidden: true }
  const original = structuredClone(doc)
  const goal = target('nature', doc)
  assert.equal(journalBase(doc), doc)
  const kept = compareLayouts(doc, assets, goal, { flow: 'keep', number: false, unify: false }).best
  assert.equal(kept.preserve, true)
  assert.deepEqual(kept.doc.columns, original.columns)
  assert.deepEqual(kept.doc.settings.labels, original.settings.labels)
  assert.deepEqual(kept.doc.settings.svgText, original.settings.svgText)
  assert.ok(kept.report.height > 170)
  const { best, variants } = compareLayouts(doc, assets, goal, { ...keep, flow: 'auto' })
  assert.equal(best.preserve, false)
  assert.ok(best.report.height <= 170 && !best.report.error)
  assert.equal(best.loss, Math.min(...variants.map(v => v.loss)))
  assert.deepEqual(variants.filter(v => !v.preserve).map(v => v.doc.columns.length), [1, 2, 3, 4, 5, 6])
  const expected = rowOrder(original)
  assert.deepEqual(expected.map(t => t.id), ['0-0', '1-0', '0-1', '1-1', '0-2', '0-3'])
  for (const v of variants) {
    assert.deepEqual(rowOrder(v.doc), expected)
    assert.deepEqual(v.doc.poolAssetIds, original.poolAssetIds)
    assert.ok(!v.report.quality.some(q => q.assetId === 'tiny' || q.assetId === 'hybrid'))
    assert.equal(v.report.quality.length, 9)
    assert.equal(v.doc.settings.svgText?.spacing, false)
    assert.deepEqual(parseDocument(JSON.stringify(v.doc)), v.doc)
  }
  const forced = compareLayouts(doc, assets, goal, { ...keep, flow: 3 })
  assert.equal(forced.variants.length, 1)
  assert.equal(forced.best.doc.columns.length, 3)
  assert.deepEqual(rowOrder(forced.best.doc), expected)
  assert.deepEqual(doc, original)
})

test('automatic layout breaks ties in favor of the current valid layout and penalizes actual text collisions', () => {
  const doc = project(['plot'], ['plot'])
  const goal = target('ncomms', doc)
  const auto = { ...keep, flow: 'auto' as const }
  const clean = compareLayouts(doc, assets, goal, auto)
  assert.ok(clean.best.preserve)
  // Only the original two-column layout is too narrow for the simulated tick labels.
  const measured = compareLayouts(doc, assets, goal, auto, (_d, _tile, width) => width < 800 ? '刻度重叠' : '')
  const narrow = measured.variants.find(v => v.preserve)!
  assert.equal(narrow.report.conflicts, 2)
  assert.ok(!passes(narrow.report, '图格与文字'))
  assert.equal(measured.best.doc.columns.length, 1)
  assert.equal(measured.best.report.conflicts, 0)
  assert.ok(measured.best.report.score > narrow.report.score)
})

test('manual exceptions survive adaptation and the report distinguishes missing, duplicate and undersized labels', () => {
  const doc = project(['plot'], ['plot'])
  const goal = { ...target('jps', doc), widthMm: 85 }
  const first = doc.columns[0].tiles[0]
  first.keepSvgText = true
  first.label = { text: 'b' }
  const adapted = prepared(doc, goal)
  const duplicate = journalScore(adapted, assets, goal)
  assert.ok(!passes(duplicate, 'SVG 字号'))
  assert.match(item(duplicate, 'SVG 字号').detail, /保留原字号/)
  assert.match(item(duplicate, '子图编号').detail, /重复/)
  assert.deepEqual(adapted.columns[0].tiles[0].label, { text: 'b' })
  first.label = { hidden: true }
  const skipped = journalScore(prepared(doc, goal), assets, goal)
  assert.match(item(skipped, '子图编号').detail, /跳过/)
  first.label = { text: 'abcdefghijklmnopqrstuvwx' }
  const fitted = journalScore(prepared(doc, goal), assets, goal)
  assert.match(item(fitted, '子图编号').detail, /缩小/)
})

test('weak image and linked zoom are scored independently of export PPI', () => {
  const doc = project(['field'])
  const goal = { ...target('custom', doc), widthMm: 101.6, ppi: 300 }
  const ready = prepared(doc, goal)
  const clean = journalScore(ready, assets, goal)
  assert.ok(passes(clean, '原图清晰度'))
  ready.columns[0].tiles[0].insets = [
    { ...newInset(0, 'near'), zoom: 10 },
    { ...newInset(1, 'external', 'tiny'), size: 0.5, zoom: 2 },
  ]
  const low = journalScore(ready, assets, goal)
  assert.deepEqual(low.weak.map(q => q.insetId), ['external', 'near'])
  near(low.weak[0].ppi!, 30)
  near(low.weak[1].ppi!, 150)
  assert.ok(low.score < clean.score && !passes(low, '原图清晰度'))
  ready.settings.print!.ppi = 600
  const higher = journalScore(ready, assets, goal)
  assert.equal(higher.pixelWidth, 2 * low.pixelWidth)
  assert.deepEqual(higher.quality, low.quality)
  assert.deepEqual(higher.weak, low.weak)
  assert.equal(item(higher, '原图清晰度').points, item(low, '原图清晰度').points)
})

test('native resolution exactly at the boundary passes, but rounding a near miss never grants full points', () => {
  const doc = project(['field'])
  // 6000 px over 20 inches is exactly 300 ppi.
  const goal = { ...target('custom', doc), widthMm: 508, ppi: 300 }
  const exact = journalScore(prepared(doc, goal), assets, goal)
  assert.deepEqual(exact.weak, [])
  assert.ok(passes(exact, '原图清晰度'))
  const wider = { ...goal, widthMm: 508.01 }
  const miss = journalScore(prepared(doc, wider), assets, wider)
  assert.equal(miss.weak.length, 1)
  assert.ok(miss.weak[0].ppi! < 300 && Math.round(miss.weak[0].ppi!) === 300)
  assert.ok(!passes(miss, '原图清晰度'))
})

test('custom PPI is authoritative, half pixels agree with the exporter, and oversized plans are flagged', () => {
  const doc = project(['half'])
  const goal = { ...target('custom', doc), widthMm: 85, ppi: 150 }
  const ready = prepared(doc, goal)
  const report = journalScore(ready, assets, goal)
  assert.equal(report.sourcePpi, 150)
  assert.ok(passes(report, '文件与分辨率'))
  ready.settings.exportMode = 'pixels'
  ready.settings.exportWidth = 1223
  const pixels = journalScore(ready, assets, goal)
  near(pixels.ppi, 1223 * 25.4 / 85)
  assert.equal(pixels.pixelHeight, 501)
  assert.equal(pixels.pixelHeight, exportPlan(ready, assets, 1223).height)
  ready.settings.exportMode = 'print'
  ready.settings.print!.ppi = 65535
  const impossible = journalScore(ready, assets, goal)
  assert.ok(impossible.error)
  assert.equal(item(impossible, '文件与分辨率').points, 0)
})

test('only an empty canvas uses the library and an entirely empty project receives no score', () => {
  const doc = newDocument()
  const goal = target('nature', doc)
  assert.equal(journalBase(doc), doc)
  const empty = compareLayouts(doc, {}, goal, { ...keep, flow: 'auto' })
  assert.equal(empty.best.report.score, 0)
  assert.deepEqual(empty.best.report.quality, [])
  doc.poolAssetIds = ['field', 'plot']
  assert.equal(target('nature', doc).kind, 'mixed')
  const filled = journalBase(doc)
  assert.equal(filled.columns.length, 2)
  assert.deepEqual(rowOrder(filled).map(t => t.assetId), ['field', 'plot'])
  assert.deepEqual(rowOrder(doc), [])
  assert.equal(journalBase(filled), filled)
})

test('legacy and future projects retain usable settings while corrupt or incompatible journal targets fail validation', async () => {
  const doc = project(['field'])
  assert.deepEqual(parseDocument(JSON.stringify(doc)), doc)
  const goal = target('mamobx', doc)
  const json = (journal: unknown) => JSON.stringify({ ...doc, settings: { ...doc.settings, journal } })
  const future = { ...goal, id: 'future-journal' }
  const recovered = parseDocument(json(future)).settings.journal!
  assert.equal(journalById(recovered.id).id, 'custom')
  assert.equal(recovered.widthMm, goal.widthMm)
  for (const patch of [
    { id: '' }, { id: 'bad/target' }, { id: 'x'.repeat(49) }, { kind: 'unsupported' },
    { kind: 'mixed' }, { id: 'nature', kind: 'gray' }, { id: 'custom', kind: 'gray' },
    { widthMm: 0 }, { widthMm: 1001 },
    { maxHeightMm: -1 }, { maxHeightMm: 2001 }, { captionLines: 1.5 }, { captionLines: 41 },
    { ppi: 0 }, { ppi: 300.5 }, { ppi: 65536 }, { ppi: '300' }, { textPt: 2 }, { labelPt: 37 },
    { textPt: null }, { labelPt: undefined },
  ]) {
    const bad = { ...goal, ...patch }
    assert.throws(() => parseDocument(json(bad)), /工程/, JSON.stringify(patch))
    const broken = JSON.parse(json(bad))
    await assert.rejects(createProjectFile(broken, assets, async id => new Blob([id])), /工程/)
  }
  for (const invalid of [null, [], 100, 'mamobx']) assert.throws(() => parseDocument(json(invalid)))
})
