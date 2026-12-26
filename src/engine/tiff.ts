// TIFF 6.0 §§2, 7 and Adobe Photoshop TIFF Technical Notes (Deflate).
// Keep the working copy of each RGBA strip at or below 1 MiB.
const STRIP_BYTES = 1024 * 1024
const UINT32_MAX = 0xffffffff
const SHORT = 3, LONG = 4, RATIONAL = 5
const tooLarge = () => new RangeError('画布超出 TIFF 文件容量，请降低导出尺寸')

/** A single little-endian image file directory. With one strip its offset
 * and byte count fit directly in the two LONG tags, without offset tables. */
function assemble(width: number, height: number, ppi: number, rows: number, strips: Blob[], compressed: boolean, gray: boolean) {
  const count = strips.length
  const entries = 14
  const bitsAt = 8 + 2 + entries * 12 + 4 // zero next-directory pointer
  const xResAt = bitsAt + 6
  const yResAt = xResAt + 8
  const offsetsAt = yResAt + 8
  const lengthsAt = offsetsAt + (count > 1 ? count * 4 : 0)
  const firstStrip = lengthsAt + (count > 1 ? count * 4 : 0)
  const header = new DataView(new ArrayBuffer(firstStrip))
  const short = (pos: number, value: number) => header.setUint16(pos, value, true)
  const long = (pos: number, value: number) => header.setUint32(pos, value, true)
  short(0, 0x4949)
  short(2, 42)
  long(4, 8)
  short(8, entries)
  let p = 10
  function tag(id: number, type: number, n: number, valueOrOffset: number) {
    short(p, id)
    short(p + 2, type)
    long(p + 4, n)
    long(p + 8, valueOrOffset) // inline SHORT lands in the first two bytes
    p += 12
  }
  tag(256, LONG, 1, width)
  tag(257, LONG, 1, height)
  tag(258, SHORT, gray ? 1 : 3, gray ? 8 : bitsAt)
  tag(259, SHORT, 1, compressed ? 8 : 1)
  tag(262, SHORT, 1, gray ? 1 : 2) // BlackIsZero or RGB
  tag(273, LONG, count, count > 1 ? offsetsAt : firstStrip)
  tag(274, SHORT, 1, 1) // top-left
  tag(277, SHORT, 1, gray ? 1 : 3)
  tag(278, LONG, 1, rows)
  tag(279, LONG, count, count > 1 ? lengthsAt : strips[0].size)
  tag(282, RATIONAL, 1, xResAt)
  tag(283, RATIONAL, 1, yResAt)
  tag(284, SHORT, 1, 1) // interleaved samples
  tag(296, SHORT, 1, 2) // inches
  for (let i = 0; i < 3; i++) short(bitsAt + i * 2, 8)
  for (const pos of [xResAt, yResAt]) {
    long(pos, ppi)
    long(pos + 4, 1)
  }
  const parts: BlobPart[] = [header]
  let offset = firstStrip
  for (const [i, strip] of strips.entries()) {
    if (offset + strip.size > UINT32_MAX) throw tooLarge()
    if (count > 1) {
      long(offsetsAt + i * 4, offset)
      long(lengthsAt + i * 4, strip.size)
    }
    parts.push(strip)
    offset += strip.size
    if (i + 1 < count && offset % 2) {
      parts.push(new Uint8Array(1))
      offset++
    }
  }
  return new Blob(parts, { type: 'image/tiff' })
}

/** getImageData returns an independent copy. Compact that copy in place.
 * The editor already composites its background. A standalone transparent
 * context is flattened onto white so hidden RGB never turns into black ink. */
function pixelStrip(ctx: CanvasRenderingContext2D, width: number, y: number, rows: number, gray: boolean) {
  const image = ctx.getImageData(0, y, width, rows)
  const { data } = image
  if (data.length !== width * rows * 4 || data.BYTES_PER_ELEMENT !== 1) {
    throw new Error('无法读取画布的 8 位颜色通道')
  }
  if (gray) {
    // Apply the same luma transform to the proof and encoded samples.
    const samples = new Uint8Array(width * rows)
    for (let i = 0, j = 0; i < data.length; i += 4, j++) {
      const luma = (299 * data[i] + 587 * data[i + 1] + 114 * data[i + 2]) / 1000
      samples[j] = Math.round(255 - (255 - luma) * data[i + 3] / 255)
      data[i] = data[i+1] = data[i+2] = samples[j]
      data[i+3] = 255
    }
    ctx.putImageData(image, 0, y)
    return new Blob([samples])
  }
  let dst = 0
  for (let src = 0; src < data.length; src += 4) {
    const alpha = data[src + 3]
    if (alpha === 255) {
      data[dst++] = data[src]
      data[dst++] = data[src + 1]
      data[dst++] = data[src + 2]
    } else {
      for (let c = 0; c < 3; c++) data[dst++] = Math.round(data[src + c] * alpha / 255) + 255 - alpha
    }
  }
  return new Blob([data.subarray(0, dst)])
}

export type TiffOptions = { gray?: boolean; uncompressed?: boolean }

/** Encode one page without asking the browser's Canvas encoder for TIFF.
 * Each Deflate strip is a complete zlib stream, never raw RFC 1951 bytes. */
export async function encodeTiff(
  ctx: CanvasRenderingContext2D, ppi: number, signal: AbortSignal,
  { gray = false, uncompressed = false }: TiffOptions = {},
): Promise<Blob> {
  signal.throwIfAborted()
  const { width, height } = ctx.canvas
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError('画布尺寸无效')
  if (width * height * 3 > UINT32_MAX || width * 4 > STRIP_BYTES) throw tooLarge()
  if (!Number.isInteger(ppi) || ppi < 1 || ppi > 65535) throw new RangeError('TIFF 分辨率须为 1 至 65535 的整数')
  const rows = Math.min(height, Math.floor(STRIP_BYTES / (width * 4)))
  const compressed = !uncompressed && typeof CompressionStream === 'function'
  const strips: Blob[] = []
  let lastYield = performance.now()
  for (let y = 0; y < height; y += rows) {
    signal.throwIfAborted()
    if (ctx.isContextLost?.()) throw new Error('画布不可用，请降低导出尺寸')
    const raw = pixelStrip(ctx, width, y, Math.min(rows, height - y), gray)
    signal.throwIfAborted()
    if (compressed) {
      const stream = raw.stream().pipeThrough(new CompressionStream('deflate'), { signal })
      strips.push(await new Response(stream).blob())
    } else {
      strips.push(raw)
    }
    if (performance.now() - lastYield >= 24 && y + rows < height) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
  }
  signal.throwIfAborted()
  if (ctx.isContextLost?.()) throw new Error('画布不可用，请降低导出尺寸')
  return assemble(width, height, ppi, rows, strips, compressed, gray)
}
