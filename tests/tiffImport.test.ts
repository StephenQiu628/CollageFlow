import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { encodeTiff } from '../src/engine/tiff.ts'
import {
  autoTiffWindow, decodeTiff, fullTiffWindow, isTiffFile, isTiffWindow, openTiff, tiffPng, tiffPreview,
} from '../src/engine/tiffImport.ts'

interface Page {
  width: number
  height?: number
  bits?: number
  channels?: number
  blocks: number[][]
  extra?: Record<number, number | number[]>
}

// Small, independently assembled Classic TIFF fixtures. Each IFD has its own
// block payload and variable-length fields. Offsets are absolute file offsets.
function fixture(pages: Page[], little = true) {
  const raw = new Uint8Array(128 * 1024)
  const view = new DataView(raw.buffer)
  const s = (p: number, v: number) => view.setUint16(p, v, little)
  const l = (p: number, v: number) => view.setUint32(p, v, little)
  s(0, little ? 0x4949 : 0x4d4d)
  s(2, 42)
  l(4, 8)
  let p = 8
  for (const [index, { width, height = 1, bits = 16, channels = 1, blocks, extra = {} }] of pages.entries()) {
    const tiled = !!extra[322]
    const positions = blocks.map(() => 0)
    const tags: Record<number, number | number[]> = {
      256: width, 257: height, 258: Array(channels).fill(bits), 259: 1, 262: channels < 3 ? 1 : 2,
      277: channels, [tiled ? 324 : 273]: positions, [tiled ? 325 : 279]: blocks.map(b => b.length), ...extra,
    }
    s(p, Object.keys(tags).length)
    const link = p + 2 + Object.keys(tags).length * 12
    let after = link + 4
    blocks.forEach((block, i) => {
      positions[i] = after
      raw.set(block, after)
      after += block.length + block.length % 2
    })
    p += 2
    for (const [id, value] of Object.entries(tags)) {
      const values = Array.isArray(value) ? value : [value]
      const bytes = [256, 257, 273, 279, 324, 325].includes(Number(id)) ? 4 : 2
      s(p, +id)
      s(p + 2, bytes === 4 ? 4 : 3)
      l(p + 4, values.length)
      let offset = p + 8
      if (values.length * bytes > 4) {
        l(offset, after)
        offset = after
        after += values.length * bytes
      }
      values.forEach((v, i) => (bytes === 2 ? s : l)(offset + i * bytes, v))
      p += 12
    }
    if (index < pages.length - 1) l(link, after)
    p = after
  }
  return new Blob([raw.slice(0, p)], { type: 'image/tiff' })
}

function words(values: number[], little = true) {
  return values.flatMap(v => little ? [v & 255, v >>> 8] : [v >>> 8, v & 255])
}

function codes(...values: number[]) {
  // One initial clear, then enough literal codes to cross the TIFF early-change boundaries.
  const bits = [256, ...values, 257].map((v, i) => v.toString(2).padStart(
    i <= 254 ? 9 : i <= 766 ? 10 : i <= 1790 ? 11 : 12, '0')).join('')
  return bits.match(/.{1,8}/g)!.map(b => parseInt(b.padEnd(8, '0'), 2))
}

test('identifies TIFF by browser MIME or filename and validates optional persisted metadata', () => {
  assert.ok(isTiffFile(new File([], 'SCAN.TiF')))
  assert.ok(isTiffFile(new Blob([], { type: 'image/x-tiff' })))
  assert.equal(isTiffFile(new File([], 'scan.tif.svg')), false)
  const range = { page: 2, black: 30, white: 4095 }
  assert.ok(isTiffWindow(range))
  assert.ok(isTiffWindow({ ...range, bits: 16, pages: 3 }))
  for (const override of [{ white: 30 }, { black: 1.2 }, { white: 65536 }, { black: -1 },
    { page: 0 }, { pages: 1 }, { pages: '2' }, { bits: 8 }, { bits: 32 }]) {
    assert.equal(isTiffWindow({ ...range, ...override }), false)
  }
})

test('16-bit microscopy values map linearly through adjustable black and white points without changing source samples', async () => {
  const values = [100, 500, 900, 1300, 1700]
  const frame = await decodeTiff(fixture([{ width: 5, blocks: [words(values)] }]))
  assert.deepEqual(autoTiffWindow(frame), { page: 1, black: 100, white: 1700 })
  assert.deepEqual(fullTiffWindow(frame), { page: 1, black: 0, white: 65535 })
  const preview = tiffPreview(frame, { page: 1, black: 500, white: 1300 })
  assert.deepEqual([...preview.data], [0, 0, 128, 255, 255].flatMap(v => [v, v, v, 255]))
  assert.deepEqual([...frame.samples], values)
  assert.throws(() => tiffPreview(frame, { ...fullTiffWindow(frame), page: 2 }), /黑白点/)
  const flat = await decodeTiff(fixture([{ width: 2, blocks: [words([32768, 32768])] }]))
  assert.deepEqual(autoTiffWindow(flat), fullTiffWindow(flat))
  assert.equal(tiffPreview(flat, autoTiffWindow(flat)).data[0], 128)
})

test('big-endian WhiteIsZero, 16-bit differencing modulo 65536 and per-row resets across strips', async () => {
  for (const compression of [8, 32946, 32773]) {
    const raw = [words([65530, 10, 0, 65535, 8, 65535], false), words([200, 0, 2], false)]
    const blocks = raw.map(b => compression === 32773 ? [128, b.length - 1, ...b] : [...deflateSync(Uint8Array.from(b))])
    const image = fixture([{ width: 3, height: 3, blocks, extra: { 259: compression, 262: 0, 278: 2, 317: 2 } }], false)
    const frame = await decodeTiff(image)
    assert.equal(frame.whiteIsZero, true)
    assert.deepEqual([...frame.samples], [5, 65531, 65531, 0, 65528, 65529, 65335, 65335, 65333])
  }
})

test('LZW handles 9 through 12-bit codes, dictionary references and the not-yet-entered string', async () => {
  const literals = Array.from({ length: 2054 }, (_, i) => (i * 59) & 255)
  const large = await decodeTiff(fixture([{ bits: 8, width: literals.length, blocks: [codes(...literals)], extra: { 259: 5 } }]))
  assert.deepEqual([...large.samples], literals)
  const repeated = await decodeTiff(fixture([{ bits: 8, width: 6, blocks: [codes(65, 258, 259)], extra: { 259: 5 } }]))
  assert.deepEqual([...repeated.samples], Array(6).fill(65))
})

test('planar RGB16, tiled right/bottom padding, horizontal predictor and associated 8-bit alpha', async () => {
  const blocks = [[1, 2, 6, 4], [5, 20, 7, 20], [30, 3, 60, 6], [35, 20, 71, 20], [300, 30, 600, 60], [350, 20, 710, 20]]
  const rgb = await decodeTiff(fixture([{ width: 3, height: 2, channels: 3,
    blocks: blocks.map(b => words(b)), extra: { 284: 2, 317: 2, 322: 2, 323: 2 } }]))
  assert.deepEqual([...rgb.samples], [1, 30, 300, 3, 33, 330, 5, 35, 350, 6, 60, 600, 10, 66, 660, 7, 71, 710])
  assert.deepEqual(autoTiffWindow(rgb), { page: 1, black: 1, white: 710 })
  const bottom = await decodeTiff(fixture([{ width: 2, height: 1, extra: { 322: 3, 323: 2 },
    blocks: [words([15, 17, 0, 0, 0, 0])] }]))
  assert.deepEqual([...bottom.samples], [15, 17])
  const rgba = await decodeTiff(fixture([{ width: 2, bits: 8, channels: 4,
    blocks: [[64, 32, 16, 128, 0, 0, 0, 0]], extra: { 338: 1 } }]))
  assert.deepEqual(autoTiffWindow(rgba), { page: 1, black: 0, white: 255 })
  assert.deepEqual([rgba.min, rgba.max], [32, 128])
  assert.deepEqual([...tiffPreview(rgba, autoTiffWindow(rgba)).data], [128, 64, 32, 128, 0, 0, 0, 0])
  const rgba16 = await decodeTiff(fixture([{ width: 1, channels: 4,
    blocks: [words([50, 150, 250, 32768])], extra: { 338: 2 } }]))
  assert.deepEqual([...tiffPreview(rgba16, autoTiffWindow(rgba16)).data], [0, 128, 255, 128])
})

test('all eight TIFF orientations are reflected in both sample order and displayed dimensions', async () => {
  const expected = ['123456', '321654', '654321', '456123', '142536', '415263', '635241', '362514']
  for (const [i, sequence] of expected.entries()) {
    const frame = await decodeTiff(fixture([{ width: 3, height: 2, bits: 8,
      blocks: [[1, 2, 3, 4, 5, 6]], extra: { 274: i + 1 } }]))
    assert.deepEqual([frame.width, frame.height], i < 4 ? [3, 2] : [2, 3])
    assert.equal(frame.samples.join(''), sequence)
  }
})

test('main IFDs are selectable even if a different page has unsupported data', async () => {
  const first = { width: 1, blocks: [words([12])] }
  const second = { width: 2, blocks: [words([0, 65535])] }
  const file = fixture([first, second])
  await assert.rejects(tiffPng(file), /选择导入页码/)
  const doc = await openTiff(fixture([{ ...first, extra: { 339: 3 } }, second]))
  assert.equal(doc.pages, 2)
  await assert.rejects(doc.read(1), /浮点/)
  const frame = await doc.read(2)
  assert.deepEqual([frame.page, frame.pages, ...frame.samples], [2, 2, 0, 65535])
  await assert.rejects(doc.read(3), /页码/)
})

test('single-IFD ImageJ stacks and embedded profiles are reported, never parsed as ordinary complete stacks', async () => {
  const base = fixture([{ width: 1, blocks: [words([900])], extra: { 270: 0, 330: 1, 34675: 1 } }])
  const data = new Uint8Array(await base.arrayBuffer())
  const view = new DataView(data.buffer)
  const text = new TextEncoder().encode('ImageJ=1.54\nimages=7\nslices=7\n\0')
  for (let p = 10; p < 10 + view.getUint16(8, true) * 12; p += 12) {
    if (view.getUint16(p, true) !== 270) continue
    view.setUint16(p + 2, 2, true)
    view.setUint32(p + 4, text.length, true)
    view.setUint32(p + 8, data.length, true)
  }
  const frame = await decodeTiff(new Blob([data, text]))
  assert.equal(frame.pages, 1)
  assert.match(frame.notices.join(' '), /ImageJ.*7 帧.*子图像.*ICC/)
})

test('large multipage files are read in ranges without reading unrelated page data into memory', async () => {
  const small = { width: 1, blocks: [words([120])] }
  const big = { width: 300, height: 120, blocks: [Array(300 * 120 * 2).fill(0)] }
  const selected = new class extends Blob {
    override async arrayBuffer(): Promise<ArrayBuffer> { throw new Error('Unexpected full-file read') }
    override slice(start?: number, end?: number) {
      const part = super.slice(start, end)
      assert.ok(part.size < 32000)
      return part
    }
  }([fixture([small, big])])
  const frame = await decodeTiff(selected)
  assert.deepEqual([frame.pages, ...frame.samples], [2, 120])
})

test('CollageFlow RGB and grayscale TIFF exports round-trip without implicit contrast changes', async () => {
  for (const gray of [true, false]) for (const uncompressed of [true, false]) {
    const width = 1037, height = 255
    const ctx = {
      canvas: { width, height },
      getImageData: (_x: number, y: number, w: number, rows: number) => {
        const data = new Uint8ClampedArray(w * rows * 4)
        for (let i = 0; i < w * rows; i++) data.set([15, 20 + (y > 0 ? 5 : 0), 65, 255], i * 4)
        return { data }
      },
      putImageData() {},
    } as unknown as CanvasRenderingContext2D
    const frame = await decodeTiff(await encodeTiff(ctx, 600, new AbortController().signal, { gray, uncompressed }))
    assert.equal(frame.bits, 8)
    assert.deepEqual(autoTiffWindow(frame), fullTiffWindow(frame))
    assert.deepEqual([...frame.samples.slice(0, frame.channels)], gray ? [24] : [15, 20, 65])
    assert.deepEqual([...frame.samples.slice(-frame.channels)], gray ? [27] : [15, 25, 65])
  }
})

test('corrupt IFD chains, dangerous sizes, decompression overruns, ambiguous channels and cancellation fail explicitly', async () => {
  const base = { width: 1, blocks: [words([1])] }
  const invalid = async (page: Page) => assert.rejects(decodeTiff(fixture([page])))
  for (const [tag, value] of [[259, 7], [262, 3], [266, 2], [317, 3], [339, 2], [273, 0xfffffffe], [279, 10000]]) {
    await invalid({ ...base, extra: { [tag]: value } })
  }
  await invalid({ ...base, channels: 2, blocks: [[1, 2, 3, 4]] })
  await invalid({ ...base, width: 32767, height: 32767 })
  await invalid({ ...base, extra: { 259: 8 }, blocks: [[...deflateSync(new Uint8Array(1024 * 1024))]] })
  await invalid({ ...base, extra: { 259: 32773 }, blocks: [[129, 255]] })
  await invalid({ ...base, extra: { 259: 5 }, blocks: [codes(12, 260)] })
  const bytes = new Uint8Array(await fixture([base]).arrayBuffer())
  const view = new DataView(bytes.buffer)
  view.setUint32(10 + view.getUint16(8, true) * 12, 8, true)
  await assert.rejects(openTiff(new Blob([bytes])), /目录/)
  view.setUint16(2, 43, true)
  await assert.rejects(openTiff(new Blob([bytes])), /BigTIFF/)
  const abort = new AbortController()
  const reading = decodeTiff(fixture([base]), 1, abort.signal)
  abort.abort()
  await assert.rejects(reading, { name: 'AbortError' })
})
