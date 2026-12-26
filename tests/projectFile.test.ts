import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import { newDocument, newTile, type PhotoAsset } from '../src/types/collage.ts'
import { newInset } from '../src/engine/insets.ts'
import { defaultLabels } from '../src/engine/labels.ts'
import { createProjectFile, readProjectFile, rebindAssets } from '../src/storage/projectFile.ts'

function fixture() {
  const doc = newDocument()
  doc.poolAssetIds = ['a', 'b', 'c', 'unused']
  const main = newTile('a', 'main')
  main.crop = { scale: 2.25, panX: 0.525, panY: -0.48, rotation: 270 }
  main.aspectMode = 'custom'
  main.customAspectRatio = 1.75
  main.label = { text: '图甲', position: { x: 0.12, y: 0.55 } }
  main.insets = [newInset(0, 'region'), newInset(1, 'inset', 'c')]
  const second = newTile('b', 'second')
  second.keepSvgText = true
  second.svgAdjust = { margin: 7.5, offsets: { '0': { x: -0.01, y: 0.03 }, '16': { x: 0.1, y: -0.2 } } }
  second.insets = [newInset(0, 'region2'), newInset(1, 'other', 'b')]
  main.split = { direction: 'horizontal', share: 0.45, second }
  doc.columns[0].tiles.push(main)
  doc.columns[1].tiles.push(newTile('a', 'repeat'))
  Object.assign(doc.settings, {
    grid: true, print: { widthMm: 87.5, ppi: 600 }, exportMode: 'print',
    labels: { ...defaultLabels, enabled: true }, svgText: { enabled: true, font: 'Arial', sizePt: 8, spacing: false, mode: 'relative' },
  })
  const assets: Record<string, PhotoAsset> = {}
  const blobs: Record<string, Blob> = {}
  for (const [index, id] of doc.poolAssetIds.entries()) {
    assets[id] = { id, name: '图 ' + id + '.png', mimeType: 'image/png', naturalWidth: 600, naturalHeight: 450,
      thumbUrl: 'blob:private-preview-' + id }
    blobs[id] = new Blob([Uint8Array.from([137,80,78,71,13,10,26,10,0,255,0,index])], { type: 'image/png' })
  }
  assets.b.name = '曲线图📈.svg'
  assets.b.mimeType = 'image/svg+xml'
  blobs.b = new Blob(['<svg><text>仅作为文件数据</text></svg>'], { type: 'image/svg+xml' })
  const read = async (id: string) => blobs[id]
  const save = () => createProjectFile(doc, assets, read)
  return { doc, main, assets, blobs, read, save }
}

async function unpack(file: Blob) {
  const bytes = Buffer.from(await file.arrayBuffer())
  const end = 16 + bytes.readUInt32BE(8)
  const json = bytes.subarray(16, end)
  assert.equal(bytes.readUInt32BE(12), crc32(json))
  return { header: bytes.subarray(0, 16), manifest: JSON.parse(json.toString()), payload: bytes.subarray(end) }
}

// Rewrite a test manifest with a valid checksum to exercise structural validation separately.
async function rewrite(file: Blob, edit: (manifest: Awaited<ReturnType<typeof unpack>>['manifest']) => void) {
  const { header, manifest, payload } = await unpack(file)
  edit(manifest)
  const json = Buffer.from(JSON.stringify(manifest))
  header.writeUInt32BE(json.length, 8)
  header.writeUInt32BE(crc32(json), 12)
  return new Blob([header, json, payload])
}

test('project roundtrip preserves original bytes, library order, split panels and unused assets', async () => {
  const { doc, assets, read, blobs } = fixture()
  const calls: string[] = []
  const project = await createProjectFile(doc, assets, async id => { calls.push(id); return read(id) })
  assert.deepEqual(calls, doc.poolAssetIds)
  const { header, manifest, payload } = await unpack(project)
  assert.equal(header.toString('ascii', 0, 4), 'CLGF')
  assert.equal(header.readUInt16BE(4), 1)
  assert.deepEqual(manifest.doc, doc)
  const originals = await Promise.all(calls.map(async id => Buffer.from(await blobs[id].arrayBuffer())))
  assert.deepEqual(payload, Buffer.concat(originals))
  const result = await readProjectFile(project)
  assert.deepEqual(result.doc, doc)
  assert.equal(result.files.length, calls.length)
  for (const [i, file] of result.files.entries()) {
    assert.equal(file.name, assets[calls[i]].name)
    assert.equal(file.type, assets[calls[i]].mimeType)
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), originals[i])
  }
})

test('backup omits incidental local fields and stores one binary copy even for identical imports with different names', async () => {
  const { doc, assets, blobs, save } = fixture()
  Object.assign(doc, { authToken: 'private-token', path: '/Users/local/path' })
  Object.assign(doc.settings, { preview: 'data:image/png;base64,abcd' })
  Object.assign(assets.a, { thumbnail: 'not-for-backup', password: 'private-secret' })
  blobs.c = blobs.a.slice(0, blobs.a.size, blobs.a.type)
  const project = await save()
  const { payload, manifest } = await unpack(project)
  assert.doesNotMatch(JSON.stringify(manifest), /blob:|private-|thumbnail|thumbUrl|base64|\/Users\//)
  assert.equal(payload.length, blobs.a.size + blobs.b.size + blobs.unused.size)
  const { files } = await readProjectFile(project)
  assert.notEqual(files[0].name, files[2].name)
  assert.deepEqual(await files[0].arrayBuffer(), await files[2].arrayBuffer())
})

test('the reader rejects empty, truncated, oversized, corrupt, unknown and trailing data', async () => {
  const project = await fixture().save()
  for (const n of [0, 3, 15, 16, 18, project.size - 1]) await assert.rejects(readProjectFile(project.slice(0, n)))
  for (const offset of [0, 5, 7, 8, 12, 20, project.size - 1]) {
    const data = new Uint8Array(await project.arrayBuffer())
    data[offset] ^= 0xff
    await assert.rejects(readProjectFile(new Blob([data])))
  }
  await assert.rejects(readProjectFile(new Blob([project, 'extra'])))
  const { header, payload } = await unpack(project)
  const badUtf8 = Buffer.from([0xff, 0xfe])
  header.writeUInt32BE(badUtf8.byteLength, 8)
  header.writeUInt32BE(crc32(badUtf8), 12)
  await assert.rejects(readProjectFile(new Blob([header, badUtf8, payload])))
})

test('invalid references, repeated ids, bad lengths and filename paths fail even with a valid manifest CRC', async () => {
  const file = await fixture().save()
  for (const edit of [
    (m: { doc: { version: number } }) => { m.doc.version++ },
    (m: { files: unknown[] }) => { m.files.pop() },
    (m: { files: { id: string }[] }) => { m.files[0].id = m.files[1].id },
    (m: { files: { blob: number }[] }) => { m.files[1].blob = -1 },
    (m: { files: { blob: number }[] }) => { m.files[1].blob = 0 },
    (m: { blobs: { size: number }[] }) => { m.blobs[1].size = 0 },
    (m: { blobs: { size: number }[] }) => { m.blobs[1].size = Number.MAX_SAFE_INTEGER },
    (m: { files: { type: string }[] }) => { m.files[0].type = 'text/html' },
    (m: { doc: { poolAssetIds: string[] } }) => { m.doc.poolAssetIds[0] = 'b' },
    (m: { doc: { poolAssetIds: string[] } }) => { m.doc.poolAssetIds[2] = 'missing' },
  ]) await assert.rejects(readProjectFile(await rewrite(file, edit)))
  await assert.rejects(readProjectFile(await rewrite(file, m => {
    m.doc.columns[0].tiles[0].split.second.svgAdjust.offsets['16'].x = 1.7
  })))
  for (const name of ['', '..', 'a/b.png', '../图.png', 'C:\\tmp\\image.jpg', 'nul\0.png', '/private/image.jpg']) {
    await assert.rejects(readProjectFile(await rewrite(file, m => { m.files[0].name = name })))
    const { assets, save } = fixture()
    assets.a.name = name
    await assert.rejects(save())
  }
})

test('the writer refuses incomplete libraries, missing originals and malformed document references', async () => {
  const { doc, assets, blobs, main, save } = fixture()
  await assert.rejects(createProjectFile(doc, {}, async () => new Blob(['unexpected'])))
  await assert.rejects(createProjectFile(doc, assets, async () => new Blob()))
  main.split!.second.insets![1].assetId = 'missing'
  await assert.rejects(save())
  main.split!.second.insets![1].assetId = 'b'
  delete blobs.unused
  await assert.rejects(save())
})

test('rebind is immutable and replaces library, split, repeated and independent inset references only', () => {
  const { doc } = fixture()
  const before = structuredClone(doc)
  const ids = ['new-a', 'new-b', 'new-c', 'new-d']
  const result = rebindAssets(doc, ids)
  assert.deepEqual(doc, before)
  assert.deepEqual(result.poolAssetIds, ids)
  const main = result.columns[0].tiles[0]
  assert.equal(main.assetId, ids[0])
  assert.equal(main.split!.second.assetId, ids[1])
  assert.equal(main.insets![0].assetId, undefined)
  assert.equal(main.insets![1].assetId, ids[2])
  assert.equal(main.split!.second.insets![1].assetId, ids[1])
  assert.deepEqual(main.split!.second.svgAdjust, before.columns[0].tiles[0].split!.second.svgAdjust)
  assert.equal(result.columns[1].tiles[0].assetId, ids[0])
  assert.deepEqual(result.settings, doc.settings)
  const sparse = ids.slice()
  delete sparse[1]
  for (const bad of [ids.slice(1), [...ids, 'extra'], ['a', ...ids.slice(1)], [ids[2], ...ids.slice(1)],
    sparse, ['__proto__', ...ids.slice(1)], ['', ...ids.slice(1)]]) assert.throws(() => rebindAssets(doc, bad))
})

test('CRC-32 is incremental and both directions read bounded chunks even for repeated large originals', async () => {
  const maxRead = 1024 * 1024
  let reads = 0
  class GuardedBlob extends Blob {
    override slice(start?: number, end?: number, type?: string): Blob {
      return new GuardedBlob([super.slice(start, end)], { type })
    }
    override arrayBuffer() {
      assert.ok(this.size <= maxRead, 'unbounded read of ' + this.size + ' bytes')
      reads++
      return super.arrayBuffer()
    }
  }
  const { blobs, save } = fixture()
  const bytes = new Uint8Array(maxRead * 2 + 17)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 101 + 5) % 251
  blobs.a = new GuardedBlob([bytes])
  blobs.c = new GuardedBlob([bytes])
  const backup = await save()
  const { manifest } = await unpack(backup)
  assert.equal(manifest.blobs[0].crc32, crc32(bytes))
  assert.equal(manifest.files[0].blob, manifest.files[2].blob)
  const { files } = await readProjectFile(new GuardedBlob([backup]))
  assert.equal(files[0].size, bytes.length)
  assert.equal(files[2].size, bytes.length)
  assert.ok(reads >= 15)
})

test('an empty template with valid settings roundtrips without allocating image records', async () => {
  const doc = newDocument()
  doc.settings.print = { widthMm: 180, ppi: 600 }
  const backup = await createProjectFile(doc, {}, async () => assert.fail('unnecessary read'))
  assert.deepEqual(await readProjectFile(backup), { doc, files: [] })
  assert.deepEqual(rebindAssets(doc, []), doc)
})

test('PDF selections share original bytes, TIFF windows are projected and damaged metadata is refused', async () => {
  const { assets, blobs, save } = fixture()
  const info = { page: 2, count: 3, width: 125, height: 320, rotation: 90 as const,
    view: [-10, 12, 310, 137] as [number, number, number, number], userUnit: 1 }
  assets.a = { ...assets.a, mimeType: 'application/pdf', name: 'polymer.pdf', pdf: info }
  assets.c = { ...assets.a, id: 'c', pdf: { ...info, page: 1 } }
  assets.b = { ...assets.b, name: 'microscope.tif', mimeType: 'image/tiff',
    tiff: { bits: 16, pages: 9, page: 2, black: 650, white: 2300 } }
  blobs.c = blobs.a = new Blob(['%PDF-'], { type: 'application/pdf' })
  const backup = await save()
  const { manifest } = await unpack(backup)
  assert.equal(manifest.blobs.length, 3)
  assert.equal(manifest.files[0].blob, manifest.files[2].blob)
  assert.deepEqual((await readProjectFile(backup)).choices, [
    { pdfPage: 2 }, { tiff: { page: 2, black: 650, white: 2300 } }, { pdfPage: 1 }, {},
  ])
  for (const page of [0, -1, 1.5, '2', null, undefined]) {
    await assert.rejects(readProjectFile(await rewrite(backup, m => { m.files[0].pdfPage = page })))
  }
  for (const values of [{ black: -1 }, { white: 65536 }, { white: 650 }, { page: 0 }, { black: '1' }]) {
    await assert.rejects(readProjectFile(await rewrite(backup, m => { Object.assign(m.files[1].tiff, values) })))
  }
  await assert.rejects(readProjectFile(await rewrite(backup, m => { m.files[3].pdfPage = 1 })))
  await assert.rejects(readProjectFile(await rewrite(backup, m => { m.files[1].type = 'image/png' })))
  await assert.rejects(readProjectFile(await rewrite(backup, m => { m.files[0].tiff = m.files[1].tiff })))
})
