import { tiffCheckpoint, tiffDecoder } from './tiffCompression.ts'

/** One-based main IFD. Values are in the source bit depth, after photometric
 * inversion for WhiteIsZero. A single linear window is shared by R/G/B. */
export interface TiffWindow { page: number; black: number; white: number }

export interface TiffFrame {
  page: number
  pages: number
  width: number
  height: number
  bits: 8 | 16
  channels: number
  whiteIsZero: boolean
  samples: Uint8Array | Uint16Array
  histogram: Uint32Array
  min: number
  max: number
  notices: string[]
}

const MAX_PAGES = 4096
const MAX_BLOCKS = 131072
const MAX_BYTES = 256 * 1024 * 1024
const MAX_EDGE = 32767
const MAX_PIXELS = 64 * 1024 * 1024
const malformed = () => new Error('TIFF 文件不完整，或目录与图像数据不匹配')
const tooBig = () => new Error('这页 TIFF 超出本机解码限制，请裁切图像或分开保存各通道')

export function isTiffFile(file: Blob) {
  return /^image\/(?:x-)?tiff?(?:;|$)/i.test(file.type) || ('name' in file && /\.tiff?$/i.test(String(file.name)))
}

export function isTiffWindow(value: unknown): value is TiffWindow {
  if (value === null || typeof value !== 'object') return false
  const { page, black, white, bits = 16, pages = MAX_PAGES } = value as TiffWindow & Partial<TiffFrame>
  return [page, black, white, pages].every(Number.isInteger) && page >= 1 && page <= pages && pages <= MAX_PAGES
    && (bits === 8 || bits === 16) && black >= 0 && black < white && white < (1 << bits)
}

// Read the selected frame only. A small read-ahead avoids one disk request per
// field or short strip, without bringing an entire microscopy stack into RAM.
function fileReader(file: Blob, signal?: AbortSignal) {
  let start = 0, cache = new Uint8Array()
  return async (offset: number, length: number) => {
    signal?.throwIfAborted()
    if (offset < 0 || length < 1 || offset + length > file.size) throw malformed()
    if (offset < start || offset + length > start + cache.length) {
      start = offset
      cache = new Uint8Array(await file.slice(offset, offset + Math.max(length, 16384)).arrayBuffer())
      signal?.throwIfAborted()
      if (cache.length < length) throw malformed()
    }
    return cache.subarray(offset - start, offset - start + length)
  }
}
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

async function directories(file: Blob, signal?: AbortSignal) {
  const read = fileReader(file, signal)
  const header = viewOf(await read(0, 8))
  const order = header.getUint16(0), little = order === 0x4949
  if (!little && order !== 0x4d4d) throw malformed()
  const version = header.getUint16(2, little)
  if (version === 43) throw new Error('暂不支持 BigTIFF，请将需要的帧另存为普通 TIFF')
  if (version !== 42) throw malformed()
  const pages = new Set<number>()
  let offset = header.getUint32(4, little)
  while (offset !== 0) {
    if (offset < 8 || pages.has(offset)) throw malformed()
    if (pages.size >= MAX_PAGES) throw new Error('TIFF 页数超过 4096，请拆分文件后导入')
    pages.add(offset)
    const n = viewOf(await read(offset, 2)).getUint16(0, little)
    if (!n || n > 4096) throw malformed()
    offset = viewOf(await read(offset + 2 + n * 12, 4)).getUint32(0, little)
  }
  if (!pages.size) throw malformed()
  return { little, offsets: [...pages] }
}

type Reader = ReturnType<typeof fileReader>
const scalars = new Set([256, 257, 259, 262, 266, 274, 277, 278, 284, 317, 322, 323, 32997, 32998])
const arrays = new Set([273, 279, 324, 325])
const samples = new Set([258, 338, 339])

async function directoryTags(read: Reader, offset: number, little: boolean, pages: number) {
  const count = viewOf(await read(offset, 2)).getUint16(0, little)
  const entries = viewOf(await read(offset + 2, 12 * count))
  const tags = new Map<number, number[]>()
  const notices = new Set<string>()
  for (let i = 0; i < 12 * count; i += 12) {
    const id = entries.getUint16(i, little)
    if (id === 330) notices.add('本页含子图像目录，仅导入主图像。')
    if (id === 34675) notices.add('图像包含 ICC 配置文件。此处按 sRGB 显示，未进行色彩转换。')
    if (id === 270 && entries.getUint16(i + 2, little) === 2) {
      // Large ImageJ stacks may have only one real IFD. Avoid suggesting that
      // all slices can be selected or that the file contains just one image.
      const length = entries.getUint32(i + 4, little)
      if (length > 4) {
        const prefix = await read(entries.getUint32(i + 8, little), Math.min(1024, length))
        const description = new TextDecoder().decode(prefix)
        const images = Number(description.match(/^images=(\d+)/m)?.[1])
        if (description.startsWith('ImageJ=') && images > pages) {
          notices.add('ImageJ 标记了 ' + images + ' 帧，仅能选择 ' + pages + ' 个标准 TIFF 页面。其他帧请在 ImageJ 中单独另存。')
        }
      }
    }
    const max = scalars.has(id) ? 1 : arrays.has(id) ? MAX_BLOCKS : samples.has(id) ? 4 : 0
    if (!max) continue // Never allocate based on arbitrary maker notes or metadata.
    const type = entries.getUint16(i + 2, little), n = entries.getUint32(i + 4, little)
    if (tags.has(id) || !n || n > max || (type !== 3 && type !== 4)) throw malformed()
    const size = type === 3 ? 2 : 4
    const position = n * size <= 4 ? offset + 2 + i + 8 : entries.getUint32(i + 8, little)
    const data = viewOf(await read(position, n * size))
    tags.set(id, Array.from({ length: n }, (_, k) => size === 2 ? data.getUint16(k * 2, little) : data.getUint32(k * 4, little)))
  }
  const get = (tag: number, fallback?: number) => {
    const value = tags.get(tag)?.[0] ?? fallback
    if (value === undefined) throw malformed()
    return value
  }
  return { tags, get, notices: [...notices] }
}

async function readFrame(file: Blob, dirs: Awaited<ReturnType<typeof directories>>, page: number, signal?: AbortSignal): Promise<TiffFrame> {
  const { little, offsets } = dirs
  if (!Number.isInteger(page) || page < 1 || page > offsets.length) throw new Error('所选 TIFF 页码超出范围')
  const read = fileReader(file, signal)
  const { tags, get, notices } = await directoryTags(read, offsets[page - 1], little, offsets.length)
  const w = get(256), h = get(257), channels = get(277, 1), color = get(262)
  const bits = get(258, 1), orientation = get(274, 1), planar = get(284, 1)
  const predictor = get(317, 1), compression = get(259, 1)
  const decode = tiffDecoder(compression)
  if (!w || !h || orientation < 1 || orientation > 8 || (planar !== 1 && planar !== 2)) throw malformed()
  if (w > MAX_EDGE || h > MAX_EDGE || w * h > MAX_PIXELS) throw tooBig()
  if ((bits !== 8 && bits !== 16) || tags.get(258)?.some(v => v !== bits) || tags.get(339)?.some(v => v !== 1)) {
    throw new Error('请使用 8 位或 16 位无符号整数 TIFF，暂不支持有符号、浮点或混合位深')
  }
  for (const id of [258, 339]) {
    const count = tags.get(id)?.length ?? 1
    if (count !== 1 && count !== channels) throw malformed()
  }
  const colors = color === 2 ? 3 : 1, alpha = get(338, 0)
  if (color > 2 || (channels !== colors && channels !== colors + 1)) {
    throw new Error('仅支持灰度和 RGB TIFF，可带透明度。请先转换调色板、CMYK 或多光谱图像')
  }
  if (channels !== colors && (tags.get(338)?.length !== 1 || (alpha !== 1 && alpha !== 2))) {
    throw new Error('TIFF 额外通道未标明为透明度，请将各通道分开保存或指定 Alpha 通道')
  }
  if (channels === colors && tags.has(338)) throw malformed()
  if (get(266, 1) !== 1 || (predictor !== 1 && predictor !== 2) || get(32997, 1) !== 1 || get(32998, 1) !== 1) {
    throw new Error('暂不支持这种 TIFF 数据排列，请另存为普通二维 TIFF')
  }

  const tiled = tags.has(324)
  const bw = tiled ? get(322) : w, bh = tiled ? get(323) : Math.min(get(278, h), h)
  if (!bw || !bh || bw > MAX_EDGE || bh > MAX_EDGE) throw malformed()
  const across = Math.ceil(w / bw), perPlane = across * Math.ceil(h / bh)
  const planes = planar === 2 ? channels : 1, stride = channels / planes, bytes = bits / 8
  const positions = tags.get(tiled ? 324 : 273), lengths = tags.get(tiled ? 325 : 279)
  if (!positions || !lengths || positions.length !== perPlane * planes || positions.length !== lengths.length) throw malformed()
  if (tiled && (tags.has(273) || tags.has(279))) throw malformed()
  // Account for padded tiles and repeated offsets before allocating or decoding.
  if ((tiled ? perPlane * bw * bh : w * h) * channels * bytes > MAX_BYTES) throw tooBig()
  let total = 0
  for (let i = 0; i < positions.length; i++) {
    if (!lengths[i] || positions[i] < 8 || positions[i] + lengths[i] > file.size) throw malformed()
    const top = Math.floor((i % perPlane) / across) * bh
    const size = (tiled ? bh : Math.min(bh, h - top)) * bw * stride * bytes
    if (compression === 1 && lengths[i] !== size) throw malformed()
    if (lengths[i] > size * 3 + 65536) throw malformed()
    if (w * h * channels * bytes + lengths[i] + (compression === 1 ? 0 : size) > 2 * MAX_BYTES) throw tooBig()
    total += lengths[i]
  }
  if (total > MAX_BYTES * 2) throw tooBig()

  const width = orientation >= 5 ? h : w, height = orientation >= 5 ? w : h
  const flipX = [2, 3, 6, 7].includes(orientation), flipY = [3, 4, 7, 8].includes(orientation)
  const data = bits === 16 ? new Uint16Array(w * h * channels) : new Uint8Array(w * h * channels)
  const full = (1 << bits) - 1
  const checkpoint = tiffCheckpoint(signal)
  const row = new Uint32Array(stride)
  for (let block = 0; block < positions.length; block++) {
    const tile = block % perPlane, plane = Math.floor(block / perPlane)
    const left = (tile % across) * bw, top = Math.floor(tile / across) * bh
    const rows = tiled ? bh : Math.min(bh, h - top)
    const packed = await read(positions[block], lengths[block])
    const unpacked = viewOf(await decode(packed, rows * bw * stride * bytes, signal))
    for (let y = top; y < Math.min(top + rows, h); y++) {
      let index = (y - top) * bw * stride * bytes
      row.fill(0)
      for (let x = left; x < Math.min(left + bw, w); x++) {
        const u = orientation >= 5 ? y : x, v = orientation >= 5 ? x : y
        const px = flipX ? width - 1 - u : u, py = flipY ? height - 1 - v : v
        const dest = (py * width + px) * channels + plane
        for (let c = 0; c < stride; c++, index += bytes) {
          let value = bytes === 2 ? unpacked.getUint16(index, little) : unpacked.getUint8(index)
          if (predictor === 2) value = row[c] = (value + row[c]) & full
          data[dest + c] = value
        }
      }
      if ((y & 63) === 0) await checkpoint()
    }
    await checkpoint()
  }

  // Exclude fully transparent pixels and the alpha channel from the window.
  const histogram = new Uint32Array(full + 1)
  let min = full, max = 0
  for (let pos = 0; pos < data.length; pos += channels) {
    if ((pos & 0x3ffff) === 0) await checkpoint()
    const opacity = alpha ? data[pos + colors] : full
    if (!opacity) continue
    for (let c = 0; c < colors; c++) {
      let value = data[pos + c]
      if (alpha === 1 && opacity < full) value = Math.min(full, Math.round(value * full / opacity))
      if (color === 0) value = full - value
      data[pos + c] = value
      histogram[value]++
      min = Math.min(value, min)
      max = Math.max(value, max)
    }
  }
  if (min > max) min = max = 0
  return { page, pages: offsets.length, width, height, bits, channels, whiteIsZero: color === 0,
    samples: data, min, max, histogram, notices }
}

/** Index main IFDs once so a supported page remains accessible even if the
 * first page uses a different, unsupported codec. */
export async function openTiff(file: Blob, signal?: AbortSignal) {
  const dirs = await directories(file, signal)
  return {
    pages: dirs.offsets.length,
    read: (page: number, signal?: AbortSignal) => readFrame(file, dirs, page, signal),
  }
}

export async function decodeTiff(file: Blob, page = 1, signal?: AbortSignal) {
  return (await openTiff(file, signal)).read(page, signal)
}

export function fullTiffWindow(frame: TiffFrame): TiffWindow {
  return { page: frame.page, black: 0, white: (1 << frame.bits) - 1 }
}

export function autoTiffWindow(frame: TiffFrame): TiffWindow {
  // Keep already display-ready 8-bit files unaltered on first import. Constant
  // frames retain their intensity instead of becoming entirely black or white.
  return frame.bits === 16 && frame.min < frame.max
    ? { page: frame.page, black: frame.min, white: frame.max }
    : fullTiffWindow(frame)
}

function lookup(frame: TiffFrame, range: TiffWindow) {
  if (!isTiffWindow(range) || range.page !== frame.page || range.white >= frame.histogram.length) {
    throw new Error('TIFF 的黑白点与当前页面或位深不匹配')
  }
  const lut = new Uint8ClampedArray(frame.histogram.length)
  for (let i = range.black + 1; i < range.white; i++) {
    lut[i] = Math.round((i - range.black) * 255 / (range.white - range.black))
  }
  lut.fill(255, range.white)
  return lut
}

function rgbaRows(frame: TiffFrame, lut: Uint8ClampedArray, width: number, height: number, y: number, rows: number) {
  const { samples, channels, bits } = frame
  const data = new Uint8ClampedArray(width * rows * 4)
  const gray = channels < 3, alpha = channels % 2 === 0, full = (1 << bits) - 1
  let p = 0
  for (let j = y; j < y + rows; j++) {
    const start = Math.floor((j + 0.5) * frame.height / height) * frame.width
    for (let x = 0; x < width; x++) {
      const index = (start + Math.floor((x + 0.5) * frame.width / width)) * channels
      data[p++] = lut[samples[index]]
      data[p++] = lut[samples[index + (gray ? 0 : 1)]]
      data[p++] = lut[samples[index + (gray ? 0 : 2)]]
      data[p++] = alpha ? Math.round(samples[index + channels - 1] * 255 / full) : 255
    }
  }
  return data
}

/** Downsample only the preview. The PNG uses the same linear mapping at the
 * original pixel dimensions, independent of display zoom. */
export function tiffPreview(frame: TiffFrame, range: TiffWindow) {
  const scale = Math.min(1, 1024 / Math.max(frame.width, frame.height))
  const width = Math.max(1, Math.round(frame.width * scale)), height = Math.max(1, Math.round(frame.height * scale))
  return { width, height, data: rgbaRows(frame, lookup(frame, range), width, height, 0, height) }
}

export async function tiffFramePng(frame: TiffFrame, range: TiffWindow, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted()
  const lut = lookup(frame, range)
  const { width, height } = frame
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw tooBig()
    const rows = Math.max(1, Math.floor(1024 * 1024 / (4 * width)))
    const checkpoint = tiffCheckpoint(signal)
    for (let y = 0; y < height; y += rows) {
      signal?.throwIfAborted()
      if (ctx.isContextLost?.()) throw tooBig()
      const data = rgbaRows(frame, lut, width, height, y, Math.min(rows, height - y))
      ctx.putImageData(new ImageData(data, width), 0, y)
      await checkpoint()
    }
    signal?.throwIfAborted()
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    signal?.throwIfAborted()
    if (!png || ctx.isContextLost?.()) throw tooBig()
    return png
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function tiffPng(file: Blob, range?: TiffWindow, signal?: AbortSignal) {
  const frame = await decodeTiff(file, range?.page, signal)
  if (!range && frame.pages > 1) throw new Error('多页 TIFF 需要先选择导入页码')
  return tiffFramePng(frame, range ?? autoTiffWindow(frame), signal)
}
