import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultLabels } from '../src/engine/labels.ts'
import { newInset } from '../src/engine/insets.ts'
import { newDocument, newTile } from '../src/types/collage.ts'
import { useEditor } from '../src/state/editor.ts'
import { applyStyle, archivedAssets, availableName, encodeIndex, firstLibrary, nameError,
  nameLimit, parseIndex, planChange, projects, restoreLibrary } from '../src/storage/library.ts'

function figure() {
  const doc = newDocument()
  doc.poolAssetIds = ['main', 'second', 'inset', 'unused']
  const tile = newTile('main')
  tile.insets = [newInset(0, 'i', 'inset')]
  tile.split = { direction: 'vertical', share: .45, second: newTile('second') }
  doc.columns[0].tiles = [tile]
  doc.settings.print = { widthMm: 87.5, ppi: 600 }
  doc.settings.labels = { ...defaultLabels, enabled: true, sizePt: 7.5 }
  doc.settings.svgText = { enabled: true, sizePt: 7, font: 'Helvetica' }
  doc.settings.grid = true
  doc.settings.rowCounts = [1, 2]
  return doc
}

test('switch and duplicate keep the original files shared and panel edits independent', () => {
  const source = figure(), first = firstLibrary()
  const second = planChange(first, source, { kind: 'create', name: 'Fig 2', reuse: false })
  assert.deepEqual(second.next!.poolAssetIds, [])
  const copy = planChange(second.library, second.next!, { kind: 'duplicate', id: first.current.id, name: 'Fig 3' })
  assert.deepEqual(copy.next, source)
  copy.next!.columns[0].tiles[0].split!.share = .8
  assert.equal(source.columns[0].tiles[0].split!.share, .45)
  assert.equal(first.recent.length, 0)
  assert.deepEqual(projects(copy.library).map(p => p.name), ['Fig 3', 'Fig 2', '未命名工程'])
  const reopened = planChange(copy.library, copy.next!, { kind: 'open', id: first.current.id })
  assert.deepEqual(reopened.next, source)
  assert.deepEqual(projects(reopened.library).map(p => p.name), ['未命名工程', 'Fig 3', 'Fig 2'])
  assert.deepEqual([...archivedAssets(reopened.library)], source.poolAssetIds)
  assert.throws(() => planChange(first, source, { kind: 'delete', id: first.current.id }))
  assert.throws(() => planChange(first, source, { kind: 'duplicate', id: 'unknown', name: 'x' }))
  const dropped = planChange(reopened.library, source, { kind: 'delete', id: copy.library.current.id })
  assert.equal(archivedAssets(dropped.library).size, 0)
  assert.deepEqual(source.poolAssetIds, ['main', 'second', 'inset', 'unused'])
})

test('archive names are trimmed, unique and bounded, including Unicode and repeated imports', () => {
  const doc = figure(), first = firstLibrary()
  const renamed = planChange(first, doc, { kind: 'rename', id: first.current.id, name: '  图 1  ' }).library
  const next = planChange(renamed, doc, { kind: 'import', name: '图 1', doc: newDocument() })
  assert.equal(next.library.current.name, '图 1 2')
  assert.equal(next.library.recent[0].name, '图 1')
  assert.deepEqual(next.library.recent[0].doc, doc)
  const list = projects(next.library)
  for (const n of ['  图 1', '图 1 2', '   ', 'i\nx', 'y'.repeat(nameLimit + 1)]) assert.ok(nameError(n, list))
  assert.equal(nameError('图 1', list, first.current.id), '')
  const n = availableName('🧪'.repeat(80), list, ' 副本')
  assert.ok(n.length <= nameLimit && /^🧪+ 副本$/u.test(n))
  assert.throws(() => planChange(next.library, doc, { kind: 'rename', id: first.current.id, name: '图 1 2' }))
})

test('styles carry paper, label and SVG settings without carrying the source layout or private fields', () => {
  const source = figure(), target = newDocument()
  target.settings.grid = true
  target.settings.rowCounts = [3, 2]
  target.poolAssetIds = ['different']
  target.columns[2].tiles = [newTile('different')]
  Object.assign(source.settings, { path: 'private', preview: 'blob:test' })
  const { library } = planChange(firstLibrary(), source, { kind: 'saveStyle', name: 'ACS' })
  assert.doesNotMatch(encodeIndex(library), /private|blob:|rowCounts|main|tiles/)
  const style = library.styles[0]
  const next = applyStyle(target, style)
  assert.deepEqual(next.settings.rowCounts, [3, 2])
  assert.deepEqual(next.settings.print, source.settings.print)
  assert.deepEqual(next.settings.labels, source.settings.labels)
  assert.deepEqual(next.settings.svgText, source.settings.svgText)
  assert.deepEqual(next.poolAssetIds, target.poolAssetIds)
  assert.equal(next.columns, target.columns)
  assert.equal(target.settings.print, undefined)
  next.settings.labels!.sizePt = 9
  assert.equal(style.settings.labels!.sizePt, 7.5)
  const created = planChange(library, source, { kind: 'create', name: 'supplement', reuse: true })
  assert.deepEqual(created.next!.settings, style.settings)
  assert.deepEqual(created.next!.poolAssetIds, [])
  const renamed = planChange(library, source, { kind: 'renameStyle', id: style.id, name: 'ACS 2027' })
  assert.equal(renamed.library.styles[0].name, 'ACS 2027')
  assert.equal(planChange(renamed.library, source, { kind: 'deleteStyle', id: style.id }).library.styles.length, 0)
})

test('the compact index and every archived document must be valid before collection', () => {
  const doc = figure()
  const { library } = planChange(firstLibrary(), doc, { kind: 'create', name: 'Other', reuse: false })
  const raw = encodeIndex(library)
  assert.doesNotMatch(raw, /poolAssetIds|tiles|settings/)
  const metadata = parseIndex(raw)
  assert.deepEqual(restoreLibrary(metadata, [JSON.stringify(doc)]), library)
  for (const bad of [undefined, '{', JSON.stringify({ ...doc, version: 4 }), JSON.stringify({ ...doc, poolAssetIds: [] })])
    assert.throws(() => restoreLibrary(metadata, [bad]))
  for (const bad of [{ version: 4 }, { recent: [metadata.current] }, { styles: [null] }, { current: {} },
    { recent: [{ ...metadata.recent[0], name: metadata.current.name }] },
    { styles: [{ id: 'item', name: 'name', settings: doc.settings }] },
    { styles: [{ id: 'item', name: 'name', settings: { gap: -1 } }] }])
    assert.throws(() => parseIndex(JSON.stringify({ ...metadata, ...bad })))
})

test('local switches clear histories, while archive import keeps one reversible step', () => {
  const { load, edit, select, undo, redo } = useEditor.getState()
  const original = figure(), imported = newDocument()
  load(newDocument(), {})
  edit(() => original)
  select(original.columns[0].tiles[0].id, true)
  useEditor.setState({ onPaper: true })
  load(imported, {}, true)
  assert.equal(useEditor.getState().selected, null)
  assert.equal(useEditor.getState().cropping, null)
  assert.equal(useEditor.getState().onPaper, false)
  undo()
  undo()
  assert.equal(useEditor.getState().doc, original)
  redo()
  assert.equal(useEditor.getState().doc, imported)
  load(original, {})
  assert.deepEqual(useEditor.getState().undoStack, [])
  assert.deepEqual(useEditor.getState().redoStack, [])
})
