import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { DEFAULT_PRINT, ptToUnits, toPixels, withDensity } from '../src/engine/print.ts'

test('target width always meets the requested sampling density without rounding up exact integers', () => {
  assert.deepEqual(DEFAULT_PRINT, { widthMm: 180, ppi: 300 })
  assert.equal(toPixels(180, 300), 2126)
  assert.equal(toPixels(180, 600), 4252)
  assert.equal(toPixels(85, 300), 1004)
  assert.equal(toPixels(88.5, 450), 1568)
  assert.equal(toPixels(25.4, 300), 300)
  for (let i = 1; i <= 35; i++) assert.equal(toPixels(25.4 * i, 600), 600 * i)
  for (const bad of [NaN, Infinity, 0, -12]) {
    assert.throws(() => toPixels(bad, 300), RangeError)
    assert.throws(() => toPixels(180, bad), RangeError)
  }
  for (const ppi of [300.5, 65536]) assert.throws(() => toPixels(85, ppi), RangeError)
})

test('point conversion follows physical page width, independent of display zoom or output density', () => {
  assert.ok(Math.abs(ptToUnits(72, 25.4, 1200) - 1200) < 1e-9)
  assert.ok(Math.abs(ptToUnits(9, 180, 1200) - 21.1666666667) < 1e-9)
  assert.equal(ptToUnits(8, 90, 1200), 2 * ptToUnits(8, 180, 1200))
  assert.equal(ptToUnits(8, 180, 2400), 2 * ptToUnits(8, 180, 1200))
  assert.throws(() => ptToUnits(9, 0, 100), RangeError)
  assert.throws(() => ptToUnits(9, 180, NaN), RangeError)
})

function pngChunk(type: string, data: Uint8Array) {
  const chunk = Buffer.alloc(data.length + 12)
  chunk.writeUInt32BE(data.length)
  chunk.write(type, 4)
  chunk.set(data, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

function pngBlob() {
  const ihdr = Buffer.from([0,0,0,1, 0,0,0,1, 8,2,0,0,0])
  return new Blob([
    Buffer.from([137,80,78,71,13,10,26,10]), pngChunk('IHDR', ihdr),
    pngChunk('tEXt', Buffer.from('Comment\0pHYs')),
    pngChunk('IDAT', deflateSync(Buffer.from([0, 15, 23, 255]))),
    pngChunk('IEND', Buffer.alloc(0)),
  ], { type: 'image/png' })
}

test('PNG pHYs is inserted once before IDAT with correct CRC and both pixels-per-metre values', async () => {
  const source = pngBlob()
  const original = Buffer.from(await source.arrayBuffer())
  let blob = source
  for (const [ppi, ppm] of [[300, 11811], [600, 23622], [450, 17717]]) {
    blob = await withDensity(blob, ppi)
    assert.equal(blob.type, source.type)
    const bytes = Buffer.from(await blob.arrayBuffer())
    assert.equal(bytes.length, original.length + 21)
    const names: string[] = []
    let pos = 8
    while (pos < bytes.length) {
      const length = bytes.readUInt32BE(pos)
      const type = bytes.toString('ascii', pos + 4, pos + 8)
      names.push(type)
      if (type === 'pHYs') {
        assert.equal(length, 9)
        assert.equal(bytes.readUInt32BE(pos + 8), ppm)
        assert.equal(bytes.readUInt32BE(pos + 12), ppm)
        assert.equal(bytes[pos + 16], 1)
        assert.equal(bytes.readUInt32BE(pos + 17), crc32(bytes.subarray(pos + 4, pos + 17)))
        assert.deepEqual(Buffer.concat([bytes.subarray(0, pos), bytes.subarray(pos + 21)]), original)
      }
      pos += length + 12
    }
    assert.equal(names.filter(name => name === 'pHYs').length, 1)
    assert.ok(names.indexOf('pHYs') < names.indexOf('IDAT'))
  }
})

test('JPEG adds JFIF after SOI and rewrites its units without disturbing other marker segments', async () => {
  const source = Buffer.from([255,216, 255,225,0,6, 1,2,3,4, 255,219,0,4, 7,9, 255,217])
  let blob = new Blob([source], { type: 'image/jpeg' })
  for (const ppi of [300, 600, 65535]) {
    blob = await withDensity(blob, ppi)
    const bytes = Buffer.from(await blob.arrayBuffer())
    assert.equal(blob.type, 'image/jpeg')
    assert.equal(bytes.length, source.length + 18)
    assert.deepEqual([...bytes.subarray(0, 6)], [255,216,255,224,0,16])
    assert.equal(bytes.toString('ascii', 6, 11), 'JFIF\0')
    assert.equal(bytes[13], 1)
    assert.equal(bytes.readUInt16BE(14), ppi)
    assert.equal(bytes.readUInt16BE(16), ppi)
    assert.deepEqual(bytes.subarray(20), source.subarray(2))
  }
})

test('existing JPEG thumbnails and version bytes survive a density change', async () => {
  const header = Buffer.from([255,216,255,224,0,19, 74,70,73,70,0, 1,1, 2, 0,96,0,96, 1,1, 12,99,4, 255,217])
  const blob = await withDensity(new Blob([header], { type: 'image/jpeg' }), 450)
  const bytes = Buffer.from(await blob.arrayBuffer())
  assert.deepEqual(bytes.subarray(0, 13), header.subarray(0, 13))
  assert.deepEqual([...bytes.subarray(13, 18)], [1,1,194,1,194])
  assert.deepEqual(bytes.subarray(18), header.subarray(18))
})

test('unsupported WebP metadata is left alone and bad density inputs or invalid headers fail visibly', async () => {
  const webp = new Blob(['RIFF'], { type: 'image/webp' })
  assert.equal(await withDensity(webp, 300), webp)
  for (const ppi of [0, -1, 1.5, 65536, NaN, Infinity]) {
    await assert.rejects(withDensity(pngBlob(), ppi), RangeError)
  }
  await assert.rejects(withDensity(new Blob(['bad'], { type: 'image/png' }), 300), /PNG/)
  await assert.rejects(withDensity(new Blob(['bad'], { type: 'image/jpeg' }), 300), /JPEG/)
  await assert.rejects(withDensity(pngBlob().slice(0, 40, 'image/png'), 300), /PNG/)
})
