// TIFF 6.0 §§9 and 13. Each strip or tile has its own dictionary and a
// pre-validated decoded length. Never size a buffer using compressed data.
const bad = () => new Error('TIFF 压缩数据损坏或长度与尺寸不符')

export function tiffCheckpoint(signal?: AbortSignal) {
  let lastYield = performance.now()
  return async () => {
    if (performance.now() - lastYield > 24) {
      await new Promise(resolve => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
    signal?.throwIfAborted()
  }
}

const STEP = 512 * 1024
async function packBits(input: Uint8Array, size: number, signal?: AbortSignal) {
  const out = new Uint8Array(size)
  const checkpoint = tiffCheckpoint(signal)
  let i = 0, p = 0, limit = STEP
  while (i < input.length) {
    if (i + p >= limit) { await checkpoint(); limit += STEP }
    const n = input[i++]
    if (n < 128) {
      const count = n + 1
      if (i + count > input.length || p + count > size) throw bad()
      out.set(input.subarray(i, i + count), p)
      i += count
      p += count
    } else if (n > 128) {
      const count = 257 - n
      if (i >= input.length || p + count > size) throw bad()
      out.fill(input[i++], p, p + count)
      p += count
    }
  }
  if (p !== size) throw bad()
  return out
}

async function lzw(input: Uint8Array, size: number, signal?: AbortSignal) {
  const out = new Uint8Array(size)
  const prefix = new Uint16Array(4096), tail = new Uint8Array(4096), stack = new Uint8Array(4096)
  const checkpoint = tiffCheckpoint(signal)
  let i = 0, p = 0, bits = 0, buffer = 0, width = 9, next = 258, previous = -1, limit = STEP
  while (true) {
    if (i + p >= limit) { await checkpoint(); limit += STEP }
    // Codes are MSB first, including in little-endian TIFFs.
    while (bits < width) {
      if (i >= input.length) throw bad()
      buffer = (buffer << 8) | input[i++]
      bits += 8
    }
    bits -= width
    const code = (buffer >>> bits) & ((1 << width) - 1)
    if (code === 256) {
      width = 9
      next = 258
      previous = -1
      continue
    }
    if (code === 257) {
      if (p !== size) throw bad()
      return out
    }
    if (code > next || (previous === -1 && code >= 256)) throw bad()
    let key = code === next ? previous : code
    let n = 0
    // A prefix always names an earlier entry, bounding traversal by 4096.
    while (key >= 258) {
      stack[n++] = tail[key]
      key = prefix[key]
    }
    if (p + 1 + n + Number(code === next) > size) throw bad()
    out[p++] = key
    while (n) out[p++] = stack[--n]
    if (code === next) out[p++] = key
    if (previous !== -1 && next < 4096) {
      prefix[next] = previous
      tail[next++] = key
      // The decoder increases code width immediately after entry 510, 1022, 2046.
      if (width < 12 && next === (1 << width) - 1) width++
    }
    previous = code
  }
}

async function inflate(input: Uint8Array<ArrayBuffer>, size: number, signal?: AbortSignal) {
  if (typeof DecompressionStream !== 'function') throw new Error('当前浏览器无法读取 Deflate 压缩的 TIFF，请改用新版浏览器或另存为无压缩 TIFF')
  // Keep each compressed input chunk small even for a single huge strip.
  let offset = 0
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= input.length) return controller.close()
      controller.enqueue(input.subarray(offset, offset + 4096))
      offset += 4096
    },
  })
  const reader = source.pipeThrough(new DecompressionStream('deflate'), { signal }).getReader()
  const out = new Uint8Array(size)
  let p = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (p + value.length > size) throw bad()
      out.set(value, p)
      p += value.length
    }
    if (p !== size) throw bad()
    return out
  } catch {
    await reader.cancel().catch(() => {})
    signal?.throwIfAborted()
    throw bad()
  } finally {
    reader.releaseLock()
  }
}

export function tiffDecoder(scheme: number) {
  switch (scheme) {
    case 1: return (input: Uint8Array<ArrayBuffer>, size: number) => {
      if (input.length !== size) throw bad()
      return input
    }
    case 5: return lzw
    case 32773: return packBits
    case 8:
    case 32946: return inflate
    default: throw new Error('不支持的 TIFF 压缩方式（' + scheme + '），请另存为 LZW、Deflate、PackBits 或无压缩 TIFF')
  }
}
