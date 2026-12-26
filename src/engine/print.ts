import type { Settings } from '../types/collage.ts'

export const DEFAULT_PRINT = { widthMm: 180, ppi: 300 }
export const MAX_PPI = 65535 // JFIF stores each axis as an unsigned 16-bit value.
const MM_PER_INCH = 25.4

/** In pixel mode preserve the saved physical width to the nearest whole ppi. */
export function tiffPpi(width: number, { print, exportMode }: Pick<Settings, 'print' | 'exportMode'>) {
  if (!print) return DEFAULT_PRINT.ppi
  if (exportMode !== 'pixels') return print.ppi
  return Math.min(MAX_PPI, Math.max(1, Math.round(width * MM_PER_INCH / print.widthMm)))
}

function checkPpi(ppi: number) {
  if (!Number.isInteger(ppi) || ppi < 1 || ppi > MAX_PPI) {
    throw new RangeError('分辨率须为 1 至 ' + MAX_PPI + ' 之间的整数，单位为 ppi')
  }
}

/** Meet the requested minimum ppi. Ignore last-bit noise at exact pixel boundaries. */
export function toPixels(widthMm: number, ppi: number): number {
  checkPpi(ppi)
  if (!Number.isFinite(widthMm) || widthMm <= 0) throw new RangeError('版面宽度必须大于 0 mm')
  const raw = widthMm * ppi / MM_PER_INCH
  if (!Number.isFinite(raw)) throw new RangeError('版面宽度过大')
  return Math.max(1, Math.ceil(raw - 2 * Number.EPSILON * raw))
}

/** Points measure 1/72 inch on the printed page. canvasWidth may be in logical or output units. */
export function ptToUnits(pt: number, widthMm: number, canvasWidth: number): number {
  if (![pt, widthMm, canvasWidth].every(n => Number.isFinite(n) && n > 0)) {
    throw new RangeError('字号、版面宽度和画布宽度必须为正数')
  }
  return (pt / 72 * MM_PER_INCH) * (canvasWidth / widthMm)
}

// W3C PNG 3, sections 5.5 and 11.3.4.3. CRC covers the type and nine data bytes.
function physicalChunk(ppi: number) {
  const bytes = new Uint8Array(21)
  const view = new DataView(bytes.buffer)
  const perMetre = Math.round(ppi * 1000 / MM_PER_INCH)
  view.setUint32(0, 9)
  bytes.set([0x70, 0x48, 0x59, 0x73], 4) // pHYs
  view.setUint32(8, perMetre)
  view.setUint32(12, perMetre)
  bytes[16] = 1 // metres
  let crc = 0xffffffff
  for (const byte of bytes.subarray(4, 17)) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  view.setUint32(17, ~crc)
  return bytes
}

/** Only inspect the pre-IDAT headers. Blob slices reuse the encoded pixel data. */
async function pngDensity(blob: Blob, ppi: number) {
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
  const expected = [137,80,78,71,13,10,26,10, 0,0,0,13, 73,72,68,82]
  const invalid = new Error('PNG 文件头不完整，无法写入分辨率')
  if (!expected.every((value, i) => header[i] === value)) throw invalid
  const parts: BlobPart[] = []
  let start = 0
  let pos = 33 // signature + IHDR
  while (pos + 12 <= blob.size) {
    const chunk = new DataView(await blob.slice(pos, pos + 8).arrayBuffer())
    const next = pos + chunk.getUint32(0) + 12
    if (next > blob.size) throw invalid
    const name = chunk.getUint32(4)
    if (name === 0x49444154) { // IDAT
      parts.push(blob.slice(start, pos), physicalChunk(ppi), blob.slice(pos))
      return new Blob(parts, { type: blob.type })
    }
    if (name === 0x70485973) { // remove any previous pHYs
      parts.push(blob.slice(start, pos))
      start = next
    }
    pos = next
  }
  throw invalid
}

/** ITU-T T.871 §10.1. A JFIF APP0 segment immediately follows SOI.
 * Retain any existing JFIF version, thumbnails and unrelated marker segments. */
async function jpegDensity(blob: Blob, ppi: number) {
  const header = new Uint8Array(await blob.slice(0, 20).arrayBuffer())
  const invalid = new Error('JPEG 文件头不完整，无法写入分辨率')
  if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) throw invalid
  const jfif = [0x4a, 0x46, 0x49, 0x46, 0]
  const existing = header[3] === 0xe0 && jfif.every((value, i) => header[i + 6] === value)
  if (existing) {
    const segmentLength = new DataView(header.buffer).getUint16(4)
    if (segmentLength < 16 || segmentLength + 4 > blob.size) throw invalid
  }
  const output = existing ? header : new Uint8Array([
    0xff,0xd8, 0xff,0xe0, 0,16, ...jfif, 1,2, 1, 0,0, 0,0, 0,0,
  ])
  const view = new DataView(output.buffer)
  output[13] = 1 // dots per inch
  view.setUint16(14, ppi)
  view.setUint16(16, ppi)
  return new Blob([output, blob.slice(existing ? 20 : 2)], { type: blob.type })
}

/** Tag an already encoded Canvas image. WebP remains pixel-only in this editor. */
export async function withDensity(blob: Blob, ppi: number): Promise<Blob> {
  checkPpi(ppi)
  if (blob.type === 'image/png') return pngDensity(blob, ppi)
  if (blob.type === 'image/jpeg') return jpegDensity(blob, ppi)
  return blob
}
