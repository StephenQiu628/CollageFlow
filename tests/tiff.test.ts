import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { encodeTiff } from '../src/engine/tiff.ts'

const rgb = (x: number, y: number) => [(x * 7 + y) & 255, (y * 3 + 18) & 255, (x ^ y) & 255]
function canvas(width: number, height: number, onRead?: (row: number, height: number) => void) {
  return {
    canvas: { width, height },
    getImageData(x: number, row: number, w: number, rows: number) {
      assert.equal(x, 0)
      assert.equal(w, width)
      assert.ok(row + rows <= height)
      onRead?.(row, rows)
      const data = new Uint8ClampedArray(w * rows * 4)
      let p = 0
      for (let y = row; y < row + rows; y++) for (let x = 0; x < width; x++) {
        const [r, g, b] = rgb(x, y)
        data[p++] = r
        data[p++] = g
        data[p++] = b
        data[p++] = 255
      }
      return { data }
    },
  } as unknown as CanvasRenderingContext2D
}

// Read a classic TIFF independently and verify both inline and indirect values.
async function parse(blob: Blob) {
  assert.equal(blob.type, 'image/tiff')
  const bytes = Buffer.from(await blob.arrayBuffer())
  assert.equal(bytes.toString('ascii', 0, 2), 'II')
  assert.equal(bytes.readUInt16LE(2), 42)
  const offset = bytes.readUInt32LE(4)
  const count = bytes.readUInt16LE(offset)
  const tags = new Map<number, number[]>()
  let previous = 0
  let p = offset + 2
  for (let i = 0; i < count; i++, p += 12) {
    const id = bytes.readUInt16LE(p), type = bytes.readUInt16LE(p + 2), n = bytes.readUInt32LE(p + 4)
    assert.ok(id > previous)
    previous = id
    assert.ok([3, 4, 5].includes(type))
    const size = type === 3 ? 2 : type === 4 ? 4 : 8
    const start = size * n <= 4 ? p + 8 : bytes.readUInt32LE(p + 8)
    assert.equal(start % 2, 0)
    assert.ok(start + n * size <= bytes.length)
    tags.set(id, Array.from({ length: n }, (_, j) => {
      const a = start + j * size
      if (type === 3) return bytes.readUInt16LE(a)
      return bytes.readUInt32LE(a) / (type === 5 ? bytes.readUInt32LE(a + 4) : 1)
    }))
  }
  assert.equal(bytes.readUInt32LE(p), 0)
  const get = (tag: number) => tags.get(tag)!
  const strips = get(273).map((pos, i) => {
    const end = pos + get(279)[i]
    assert.ok(pos >= p + 4 && end <= (get(273)[i + 1] ?? bytes.length))
    const block = bytes.subarray(pos, end)
    return get(259)[0] === 8 ? inflateSync(block) : block
  })
  return { get, strips }
}

test('grayscale TIFF stores one byte per pixel and shares exact samples with the proof', async () => {
  for (const uncompressed of [false, true]) {
    const ctx = canvas(7, 4)
    const pixels: number[] = []
    ctx.putImageData = (image: ImageData) => {
      for (let i = 0; i < image.data.length; i += 4) {
        assert.equal(image.data[i], image.data[i + 1])
        assert.equal(image.data[i], image.data[i + 2])
        pixels.push(image.data[i])
      }
    }
    const { get, strips } = await parse(await encodeTiff(ctx, 600, new AbortController().signal, { gray: true, uncompressed }))
    assert.deepEqual(get(258), [8])
    assert.deepEqual(get(259), [uncompressed ? 1 : 8])
    assert.deepEqual(get(262), [1])
    assert.deepEqual(get(277), [1])
    assert.equal(strips[0].length, 28)
    assert.equal(strips[0][0], 11)
    assert.deepEqual([...strips[0]], pixels)
  }
})

test('RGB single-strip TIFF contains 8-bit samples, correct inch density, top-left orientation and one page', async () => {
  const file = await encodeTiff(canvas(7, 5), 600, new AbortController().signal)
  const { get, strips } = await parse(file)
  assert.deepEqual(get(256), [7])
  assert.deepEqual(get(257), [5])
  assert.deepEqual(get(258), [8, 8, 8])
  assert.deepEqual(get(259), [8])
  assert.deepEqual(get(262), [2])
  assert.deepEqual(get(274), [1])
  assert.deepEqual(get(277), [3])
  assert.deepEqual(get(282), [600])
  assert.deepEqual(get(283), [600])
  assert.deepEqual(get(284), [1])
  assert.deepEqual(get(296), [2])
  assert.equal(strips.length, 1)
  const original = Array.from({ length: 35 }, (_, i) => rgb(i % 7, Math.floor(i / 7))).flat()
  assert.deepEqual([...strips[0]], original)
})

test('large odd-sized canvases use bounded reads and independently decodable strips including the final short strip', async () => {
  const width = 1013, height = 787
  const reads: number[] = []
  let next = 0
  const ctx = canvas(width, height, (y, rows) => {
    assert.equal(y, next)
    assert.ok(rows * width * 4 <= 1024 * 1024)
    next += rows
    reads.push(rows)
  })
  const { get, strips } = await parse(await encodeTiff(ctx, 1200, new AbortController().signal))
  assert.equal(next, height)
  assert.ok(reads.length > 1)
  assert.ok(reads.at(-1)! < reads[0])
  assert.equal(strips.length, reads.length)
  assert.deepEqual(get(278), [reads[0]])
  assert.deepEqual(get(282), [1200])
  let row = 0
  strips.forEach((bytes, index) => {
    assert.equal(bytes.length, reads[index] * width * 3)
    for (let y = 0; y < reads[index]; y++) for (const x of [0, 7, width - 1]) {
      const pos = 3 * (width * y + x)
      assert.deepEqual([...bytes.subarray(pos, pos + 3)], rgb(x, row + y))
    }
    row += reads[index]
  })
})

test('TIFF cancellation before and during encoding stops further canvas reads', async () => {
  const controller = new AbortController()
  let reads = 0
  const ctx = canvas(1200, 1200, () => { reads++; controller.abort() })
  await assert.rejects(encodeTiff(ctx, 300, controller.signal), { name: 'AbortError' })
  assert.equal(reads, 1)
  await assert.rejects(encodeTiff(ctx, 300, controller.signal), { name: 'AbortError' })
  assert.equal(reads, 1)
  const duringCompression = new AbortController()
  const queued = canvas(1200, 1200, () => {
    reads++
    queueMicrotask(() => duringCompression.abort())
  })
  await assert.rejects(encodeTiff(queued, 300, duringCompression.signal), { name: 'AbortError' })
  assert.equal(reads, 2)
})

test('transparent input is flattened onto white while opaque background colors pass through unchanged', async () => {
  const ctx = canvas(3, 1)
  ctx.getImageData = () => ({
    data: new Uint8ClampedArray([11, 16, 3, 0, 0, 64, 255, 128, 55, 80, 23, 255]),
  }) as ImageData
  const { strips } = await parse(await encodeTiff(ctx, 450, new AbortController().signal))
  assert.deepEqual([...strips[0]], [255,255,255, 127,159,255, 55,80,23])
})

test('invalid dimensions, unsupported ppi and lost contexts fail before reading pixels', async () => {
  const signal = new AbortController().signal
  const fail = () => assert.fail('attempted to read an invalid canvas')
  for (const n of [0, -1, 0.3, Infinity, NaN, 65536]) {
    await assert.rejects(encodeTiff(canvas(2, 2, fail), n, signal), RangeError)
  }
  for (const n of [0, -1, 0.3, Infinity, NaN, 100000]) {
    await assert.rejects(encodeTiff(canvas(n, n, fail), 300, signal), RangeError)
  }
  const lost = canvas(2, 2, fail)
  lost.isContextLost = () => true
  await assert.rejects(encodeTiff(lost, 300, signal), /画布/)
})

test('without CompressionStream a one-pixel file uses uncompressed RGB with the requested resolution', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'CompressionStream')!
  t.after(() => { Object.defineProperty(globalThis, 'CompressionStream', descriptor) })
  Object.defineProperty(globalThis, 'CompressionStream', { configurable: true, value: undefined })
  const { get, strips } = await parse(await encodeTiff(canvas(1, 1), 300, new AbortController().signal))
  assert.deepEqual(get(259), [1])
  assert.deepEqual(get(282), [300])
  assert.deepEqual([...strips[0]], rgb(0, 0))
})
