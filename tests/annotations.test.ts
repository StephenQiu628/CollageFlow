import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import {
  addMark, annotationNames, defaultMark, editMark, findMark, frameFor, marks, placeMarks, resolved,
  stretch, translateMark, typesetNotes, reparentMark, duplicateMark, scaleMark, addScale,
} from '../src/engine/annotations.ts'
import { findTile, moveTile, removeTile } from '../src/engine/document.ts'
import { arrangeGrid } from '../src/engine/grid.ts'
import { newInset } from '../src/engine/insets.ts'
import { computeLayout } from '../src/engine/layout.ts'
import { exportPlan } from '../src/engine/exportPlan.ts'
import { replaceTileAsset } from '../src/engine/replace.ts'
import { modifyPair, splitCell } from '../src/engine/panels.ts'
import { parseDocument } from '../src/storage/documentCodec.ts'
import { createProjectFile, readProjectFile, rebindAssets } from '../src/storage/projectFile.ts'
import {
  defaultSettings, newColumn, newTile, type AnnotationTool, type AssetsMap, type CollageDocument,
} from '../src/types/collage.ts'

const frame = { x: 40, y: 20, width: 400, height: 200 }
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)
const make = (tool: AnnotationTool, id: string = tool, x = 240, y = 120) =>
  defaultMark(tool, frame, { x, y }, defaultSettings, id)
const assets: AssetsMap = {
  a: { id: 'a', name: 'A.png', naturalWidth: 400, naturalHeight: 200, mimeType: 'image/png' },
  b: { id: 'b', name: 'B.png', naturalWidth: 200, naturalHeight: 400, mimeType: 'image/png' },
}
const read = async (id: string) => new Blob([id], { type: 'image/png' })
function base(): CollageDocument {
  return {
    version: 1, settings: { ...defaultSettings }, poolAssetIds: ['a', 'b'],
    columns: [{ ...newColumn('left'), tiles: [newTile('a', 'main')] }, newColumn('right')],
  }
}
function annotated() {
  const doc = base()
  const main = doc.columns[0].tiles[0]
  const second = newTile('b', 'second')
  main.annotations = [make('circle'), { ...make('double'), dash: 'dash-dot', weightPt: 0.25 }]
  main.split = { direction: 'horizontal', share: 0.45, second }
  second.annotations = [{
    ...make('text'), x1: 1, y1: 1, font: 'Times New Roman', sizePt: 12, bold: true, italic: true,
    text: 'α 晶型\nΔT = 10 °C', fill: 'white',
  }]
  doc.annotations = [{ ...make('rect'), fill: 'tint', weightPt: 12, color: '#ABc123' }]
  return doc
}
const ids = (doc: CollageDocument) => marks(doc).map(({ mark }) => mark.id)
const placed = (doc: CollageDocument) => placeMarks(doc, computeLayout(doc, assets))

test('all seven tools start within the requested frame, with readable defaults at the edges', () => {
  const tools: AnnotationTool[] = ['line', 'arrow', 'double', 'rect', 'ellipse', 'circle', 'text']
  assert.equal(new Set(tools.map(tool => annotationNames[tool])).size, tools.length)
  for (const tool of tools) {
    const m = make(tool, 'item', 1000, -50)
    assert.equal(m.id, 'item')
    assert.equal(m.kind, tool === 'circle' ? 'ellipse' : tool)
    assert.deepEqual([m.x1, m.y1], [1, 0])
    if (tool === 'text') {
      assert.deepEqual([m.x2, m.y2], [1, 0])
      assert.ok(m.text.length)
    } else {
      assert.ok(m.x2 < 1 && m.x2 >= 0)
      if (['line', 'arrow', 'double'].includes(tool)) near(m.y2, 0)
      else assert.ok(m.y2 > 0 && m.y2 <= 1)
    }
  }
  const at = { x: 240, y: 120 }
  for (const font of ['Helvetica', 'original'] as const) {
    const m = defaultMark('text', frame, at, { ...defaultSettings, svgText: { enabled: true, font, sizePt: 9 } })
    assert.equal(m.font, font === 'original' ? 'Arial' : font)
    assert.equal(m.sizePt, 9)
  }
})

test('edits preserve ids, are immutable and reorder only the active owner’s stack', () => {
  const doc = annotated(), snapshot = structuredClone(doc)
  assert.equal(findMark(doc, null), undefined)
  assert.equal(findMark(doc, 'text')?.owner, 'second')
  assert.equal(findMark(doc, 'rect')?.owner, null)
  assert.equal(addMark(doc, 'missing', make('line')), doc)
  assert.equal(addMark(doc, 'main', make('line', 'text')), doc)
  assert.equal(editMark(doc, 'missing', 'remove'), doc)
  assert.equal(editMark(doc, 'circle', 'back'), doc)
  assert.equal(editMark(doc, 'double', 'front'), doc)
  assert.equal(editMark(doc, 'text', { bold: true }), doc)
  const front = editMark(doc, 'circle', 'front')
  assert.deepEqual(ids(front), ['double', 'circle', 'text', 'rect'])
  assert.deepEqual(editMark(front, 'circle', 'back'), doc)
  const more = addMark(addMark(doc, 'second', make('arrow')), null, make('ellipse'))
  assert.deepEqual(ids(more), ['circle', 'double', 'text', 'arrow', 'rect', 'ellipse'])
  const edited = editMark(more, 'text', { text: 'Updated', id: 'rect' })
  assert.equal(findMark(edited, 'text')?.mark.text, 'Updated')
  assert.equal(findMark(edited, 'rect')?.mark.kind, 'rect')
  assert.equal(findTile(editMark(doc, 'text', 'remove'), 'second')?.annotations, undefined)
  assert.equal(editMark(doc, 'rect', 'remove').annotations, undefined)
  assert.deepEqual(doc, snapshot)
})

test('batch typesetting affects only note sizes and requested fonts in all three scopes', () => {
  const doc = addMark(addMark(annotated(), 'main', make('text', 'local')), null, make('text', 'paper'))
  const snapshot = structuredClone(doc)
  for (const font of ['original', 'Helvetica'] as const) {
    const changed = typesetNotes(doc, 9, font)
    for (const { owner, mark } of marks(doc)) {
      const item = findMark(changed, mark.id)!
      assert.equal(item.owner, owner)
      if (mark.kind === 'text') {
        assert.deepEqual(item.mark, { ...mark, sizePt: 9, font: font === 'original' ? mark.font : font })
      } else assert.equal(item.mark, mark)
    }
    assert.equal(typesetNotes(changed, 9, font), changed)
  }
  const empty = base()
  assert.equal(typesetNotes(empty, 9, 'Helvetica'), empty)
  assert.deepEqual(doc, snapshot)
})

test('paper marks follow the canvas while local marks follow images across splits, swaps and grid reflow', () => {
  const doc = annotated()
  doc.columns[1].tiles.push({ ...newTile('a', 'repeat'), annotations: [make('line')] })
  const vertical = modifyPair(doc, 'main', 'vertical')
  const swapped = modifyPair(vertical, 'second', 'swap')
  const moved = moveTile(swapped, 'main', { columnId: 'right', index: 1 })
  const grid = arrangeGrid(modifyPair(moved, 'second', 'separate'), 3)
  assert.deepEqual(ids(doc), ['circle', 'double', 'text', 'line', 'rect'])
  assert.deepEqual(ids(vertical), ['circle', 'double', 'line', 'text', 'rect'])
  assert.deepEqual(ids(grid), ['line', 'text', 'circle', 'double', 'rect'])
  for (const d of [doc, vertical, swapped, moved, grid]) {
    const layout = computeLayout(d, assets, 2400)
    const items = placeMarks(d, layout)
    assert.deepEqual(frameFor(layout, null), { x: 0, y: 0, width: 2400, height: layout.totalHeight })
    assert.equal(items.at(-1)?.owner, null)
    const local = items.find(i => i.mark.id === 'double')!
    assert.equal(local.frame, layout.tiles.main)
    near(local.ink.x1, local.frame.x + local.frame.width / 2)
    near(local.ink.y1, local.frame.y + local.frame.height / 2)
    near(items.at(-1)!.ink.y1, layout.totalHeight / 2)
    const text = items.find(i => i.mark.id === 'text')!
    assert.equal(text.frame, layout.tiles.second)
    near(text.ink.x2, text.frame.x + text.frame.width)
    near(text.ink.y2, text.frame.y + text.frame.height)
  }
  const layout = computeLayout(doc, assets)
  delete layout.tiles.second
  layout.tiles.main.width = 0
  assert.deepEqual(placeMarks(doc, layout).map(i => i.mark.id), ['line', 'rect'])
})

test('splitting never copies local marks and deleting the final image clears paper marks', () => {
  const doc = addMark(addMark(base(), 'main', make('line')), null, make('arrow'))
  const pair = splitCell(doc, 'main', 'b', 'horizontal')
  const second = findTile(pair, 'main')!.split!.second
  assert.equal(second.annotations, undefined)
  const full = addMark(pair, second.id, make('ellipse'))
  assert.deepEqual(ids(removeTile(full, second.id)), ['line', 'arrow'])
  const survivor = removeTile(full, 'main')
  assert.deepEqual(ids(survivor), ['ellipse', 'arrow'])
  assert.equal(findMark(survivor, 'ellipse')?.owner, second.id)
  assert.equal(removeTile(survivor, second.id).annotations, undefined)
  assert.deepEqual(ids(doc), ['line', 'arrow'])
})

test('circles preserve their centre and direction in non-square frames after resizing and dragging', () => {
  const circle = { ...make('circle'), x1: 0.9, y1: 0.2, x2: 0.3, y2: 0.7 }
  assert.equal(circle.circle, true)
  const ellipse = make('ellipse')
  assert.equal(resolved(ellipse, frame), ellipse)
  for (const area of [frame, { ...frame, width: 120, height: 900 }]) {
    const r = resolved(circle, area)
    near(r.x1 + r.x2, 1.2)
    near(r.y1 + r.y2, 0.9)
    assert.ok(r.x1 > r.x2 && r.y1 < r.y2)
    near((r.x1 - r.x2) * area.width, (r.y2 - r.y1) * area.height)
  }
  const item = placed(addMark(base(), 'main', circle))[0]
  const p = translateMark(item, 1e5, -1e5)
  near(p.x1, 1)
  near(p.y1, 0)
  near((p.x1 - p.x2) * item.frame.width, (p.y2 - p.y1) * item.frame.height)
})

test('free and Shift endpoint edits use paper distances, clamp along the ray and preserve the other end', () => {
  for (const tool of ['line', 'arrow', 'double'] as const) {
    const m = make(tool)
    const point = { x: 320, y: 180 }
    assert.deepEqual(stretch(m, frame, point, 2), { x2: 0.7, y2: 0.8 })
    const snap = stretch(m, frame, point, 2, true)
    near((snap.x2! - 0.5) * 400, Math.SQRT1_2 * 100)
    near((snap.y2! - 0.5) * 200, Math.SQRT1_2 * 100)
    const start = stretch({ ...m, x2: 0.5, y2: 0.5 }, frame, { x: -160, y: -280 }, 1, true)
    near(start.x1!, 0.25)
    near(start.y1!, 0)
    assert.ok(!('x2' in start))
  }
  for (const tool of ['circle', 'ellipse', 'rect'] as const) {
    const r = stretch(make(tool), frame, { x: 380, y: 100 }, 2, tool !== 'circle')
    near(r.x2!, 0.75)
    near(r.y2!, 0)
  }
})

test('axis-aligned drags at the right or bottom edge must not collapse to a point', () => {
  for (const tool of ['line', 'circle', 'rect'] as const) {
    const vertical = stretch(make(tool, 'v', 440, 80), frame, { x: 440, y: 200 }, 2, tool !== 'circle')
    near(vertical.x2!, tool === 'line' ? 1 : 0.7)
    near(vertical.y2!, 0.9)
    const horizontal = stretch(make(tool, 'h', 210, 220), frame, { x: 60, y: 220 }, 2, tool !== 'circle')
    near(horizontal.x2!, 0.05)
    near(horizontal.y2!, tool === 'line' ? 1 : 0.25)
  }
})

test('whole-mark drag preserves spans and moves text from its visible fitted origin without edge jitter', () => {
  const items = placed(annotated())
  const line = items.find(i => i.mark.id === 'double')!
  const next = translateMark(line, -1e4, 1e4)
  near(next.x1, 0)
  near(next.y2, 1)
  near(next.x2 - next.x1, line.mark.x2 - line.mark.x1)
  const text = items.find(i => i.mark.id === 'text')!
  const { ink, frame: f } = text
  assert.ok(ink.x1 < f.x + f.width && ink.y1 < f.y + f.height)
  for (const delta of [-10, 0, 10000]) {
    const p = translateMark(text, delta, delta)
    near(f.x + p.x1 * f.width, ink.x1 + Math.min(delta, 0))
    near(f.y + p.y1 * f.height, ink.y1 + Math.min(delta, 0))
    assert.deepEqual([p.x1, p.y1], [p.x2, p.y2])
  }
})

// Assemble a v1 fixture independently of the current writer. Its valid checksum
// lets malformed records reach the reader's schema checks.
function archive(doc: CollageDocument) {
  const files = doc.poolAssetIds.map((id, blob) => ({ id, name: assets[id].name, type: 'image/png', blob }))
  const originals = doc.poolAssetIds.map(id => Buffer.from(id))
  const blobs = originals.map(data => ({ size: data.length, crc32: crc32(data) }))
  const json = Buffer.from(JSON.stringify({ doc, files, blobs }))
  const header = Buffer.alloc(16)
  header.write('CLGF')
  header.writeUInt16BE(1, 4)
  header.writeUInt32BE(json.length, 8)
  header.writeUInt32BE(crc32(json), 12)
  return new Blob([header, json, ...originals])
}

test('v1 documents and projects without annotations open unchanged, including old split tiles', async () => {
  const doc = splitCell(base(), 'main', 'b', 'vertical')
  assert.deepEqual(parseDocument(JSON.stringify(doc)), doc)
  const opened = await readProjectFile(archive(doc))
  assert.deepEqual(opened.doc, doc)
  assert.deepEqual(placed(opened.doc), [])
  assert.deepEqual(await Promise.all(opened.files.map(f => f.text())), doc.poolAssetIds)
  const saved = await createProjectFile(opened.doc, assets, read)
  assert.deepEqual((await readProjectFile(saved)).doc, doc)
})

test('project roundtrip preserves all annotation scopes and styles, filtering incidental UI data', async () => {
  const doc = annotated()
  assert.deepEqual(parseDocument(JSON.stringify(doc)), doc)
  const live = structuredClone(doc)
  for (const { mark } of marks(live)) Object.assign(mark, { hover: true, preview: 'blob:temporary' })
  const saved = await createProjectFile(live, assets, read)
  assert.doesNotMatch(await saved.text(), /hover|blob:temporary/)
  const opened = await readProjectFile(saved)
  assert.deepEqual(opened.doc, doc)
  const rebound = rebindAssets(opened.doc, ['new-a', 'new-b'])
  assert.deepEqual(marks(rebound), marks(doc))
  assert.equal(findTile(rebound, 'second')?.assetId, 'new-b')
  assert.deepEqual(opened.doc, doc)
})

test('autosave and both archive directions reject malformed annotations and cross-scope id collisions', async () => {
  const badFields = [
    { id: '' }, { id: '__proto__' }, { id: 'main' }, { id: 'left' }, { id: 'region' },
    { id: 'double' }, { id: 'rect' }, { kind: 'polygon' }, { circle: true }, { circle: 1 },
    { x1: -0.01 }, { x2: 1.01 }, { y1: NaN }, { y2: null }, { color: 'red' },
    { weightPt: 0.24 }, { weightPt: 12.01 }, { dash: 'dotted' }, { fill: 'red' },
    { text: 'X'.repeat(401) }, { text: 5 }, { sizePt: 2.99 }, { sizePt: 73 },
    { font: 'unknown' }, { bold: 1 }, { italic: 'true' },
  ]
  for (const fields of badFields) {
    const doc = annotated()
    doc.columns[0].tiles[0].insets = [newInset(0, 'region')]
    Object.assign(findMark(doc, 'text')!.mark, fields)
    const message = JSON.stringify(fields)
    assert.throws(() => parseDocument(JSON.stringify(doc)), /工程/, message)
    await assert.rejects(createProjectFile(doc, assets, read), /工程数据无效/, message)
    await assert.rejects(readProjectFile(archive(doc)), /工程数据无效/, message)
  }
  for (const annotations of [null, {}, [null], [make('line'), make('line')]]) {
    assert.throws(() => parseDocument(JSON.stringify({ ...base(), annotations })), /工程/)
  }
})

test('archive ids cannot carry paths in global, main or split annotations', async () => {
  for (const id of ['rect', 'circle', 'text']) {
    const doc = annotated()
    findMark(doc, id)!.mark.id = '../private'
    await assert.rejects(createProjectFile(doc, assets, read), /工程数据无效/)
    await assert.rejects(readProjectFile(archive(doc)), /工程数据无效/)
  }
})

test('detaching preserves ink locations, reattaching fits the entire arrow and offers an edge-aware copy', () => {
  const doc = annotated()
  const layout = computeLayout(doc, assets)
  const ink = (d: CollageDocument, id: string) => placeMarks(d, layout).find(m => m.mark.id === id)!
  assert.equal(reparentMark(doc, layout, 'circle', 'missing'), doc)
  assert.equal(reparentMark(doc, layout, 'circle', 'main'), doc)
  for (const [id, owner] of [['circle','main'], ['double','main'], ['text','second']]) {
    const detached = reparentMark(doc, layout, id, null)
    assert.equal(findMark(detached, id)!.owner, null)
    const attached = reparentMark(detached, layout, id, owner)
    for (const candidate of [detached, attached]) {
      assert.equal(marks(candidate).length, marks(doc).length)
      for (const key of ['x1', 'x2', 'y1', 'y2'] as const) near(ink(candidate, id).ink[key], ink(doc, id).ink[key])
    }
  }
  const copy = duplicateMark(ink(doc, 'text'), 'copy')
  assert.ok(copy.x1 < ink(doc, 'text').mark.x1 && copy.y1 < ink(doc, 'text').mark.y1)
  const moved = reparentMark(doc, layout, 'double', 'second')
  assert.deepEqual(findMark(moved, 'double')!.mark, findMark(doc, 'double')!.mark)
  const arrow = addMark(doc, null, { ...make('arrow'), x1: 1, y1: .2, x2: 0, y2: .8 })
  const pinned = reparentMark(arrow, layout, 'arrow', 'second')
  const result = ink(pinned, 'arrow').ink
  assert.ok(result.x1 > result.x2 && result.y1 < result.y2)
  near((result.y2 - result.y1) / (result.x1 - result.x2), .6 * layout.totalHeight / layout.totalWidth)
  assert.deepEqual(parseDocument(JSON.stringify(pinned)), pinned)
})

test('calibration follows the actual source, never the page, a new photo or an inset', async () => {
  const doc = base(), layout = computeLayout(doc, assets)
  const frame = layout.tiles.main
  const calibration = { pixels: 100, distance: 20, unit: 'μm' as const, length: 10 }
  const scale = scaleMark(frame, doc.settings, calibration, 'bar')
  const withBar = addScale(doc, layout, assets, 'main', scale)
  assert.equal(addMark(doc, null, scale), doc)
  assert.equal(reparentMark(withBar, layout, 'bar', null), withBar)
  const { bar } = placeMarks(withBar, layout, assets)[0].ink
  assert.equal(bar?.label, '10 μm')
  near(bar!.span, 50 * frame.width / 400)
  const plan = exportPlan(withBar, assets, 3600)
  near(plan.annotations[0].ink.bar!.span, 3 * bar!.span)
  assert.ok(placeMarks(withBar, layout)[0].ink.bar?.error)
  const rebound = await readProjectFile(await createProjectFile(withBar, assets, read))
  assert.deepEqual(rebound.doc, withBar)
  const retyped = typesetNotes(withBar, 9, 'Arial')
  assert.equal(findMark(retyped, 'bar')!.mark.sizePt, 9)
  assert.equal(findMark(retyped, 'bar')!.mark.calibration, calibration)
  const normal = addMark(withBar, 'main', make('arrow'))
  const changed = replaceTileAsset(normal, 'main', assets.a, assets.b)
  assert.deepEqual(marks(changed).map(m => m.mark.kind), ['arrow'])
  assert.equal(marks(normal).length, 2)
  const inset = { ...newInset(0, 'inset'), size: .4, x: 0, y: 1 }
  doc.columns[0].tiles[0].insets = [inset]
  const onInset = addMark(doc, 'main', scale)
  assert.ok(placeMarks(onInset, layout, assets)[0].overInset)
  const moved = addScale(doc, layout, assets, 'main', scale)
  assert.equal(placeMarks(moved, layout, assets)[0].overInset, false)
  near(placeMarks(moved, layout, assets)[0].ink.bar!.span, bar!.span)
  assert.deepEqual(findTile(moved, 'main')!.insets, [inset])
})

test('rotation, zoom and invalid units cannot yield a squeezed or invented scale bar', () => {
  const doc = base(), frame = computeLayout(doc, assets).tiles.main
  const calibration = { pixels: 80, distance: 2, length: 2, unit: 'nm' as const }
  const mark = scaleMark(frame, doc.settings, calibration, 'bar')
  const panel = doc.columns[0].tiles[0]
  panel.annotations = [mark]
  panel.crop = { ...panel.crop, rotation: 90, scale: 2 }
  const plan = exportPlan(doc, assets, 2400)
  near(plan.annotations[0].ink.bar!.span, 80 / 200 * 2 * plan.draws[0].ideal.width)
  for (const change of [{ unit: 'inch' }, { pixels: .5 }, { length: 0 }, { distance: -1 }]) {
    const altered = editMark(doc, 'bar', { calibration: { ...calibration, ...change } as typeof calibration })
    assert.throws(() => parseDocument(JSON.stringify(altered)))
  }
  const impossible = editMark(doc, 'bar', { calibration: { ...calibration, length: 20 } })
  assert.throws(() => exportPlan(impossible, assets, 2400), /标尺/)
  assert.throws(() => exportPlan(doc, { ...assets, a: { ...assets.a, mimeType: 'image/svg+xml' } }, 1200), /标尺/)
  assert.throws(() => parseDocument(JSON.stringify({ ...base(), annotations: [mark] })))
})
