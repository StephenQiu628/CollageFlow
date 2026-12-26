import {
  AnnotationMode, getDocument, PDFWorker, type PDFDocumentLoadingTask, type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import PdfDecoderWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs?worker&inline'
import { MAX_EDGE, MAX_PIXELS } from './exportPlan.ts'
import type { PdfClip, PdfPageInfo, PdfReader } from './pdfImport.ts'

// Inline the licensed binary assets once, decoding only those needed by this PDF.
// Never resolve a filename supplied by the document as a URL.
const files = import.meta.glob<string>([
  '/node_modules/pdfjs-dist/cmaps/*.bcmap',
  '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
  '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
], { eager: true, import: 'default', query: '?url&inline', exhaustive: true })
const folders = { cMapUrl: 'cmaps', standardFontDataUrl: 'standard_fonts', wasmUrl: 'wasm' }

class LocalPdfData {
  async fetch({ kind, filename }: { kind: keyof typeof folders; filename: string }) {
    const url = files['/node_modules/pdfjs-dist/' + folders[kind] + '/' + filename]
    if (!url?.startsWith('data:') || !url.includes(';base64,')) throw new Error('缺少 PDF 解码资源')
    const bytes = atob(url.slice(url.indexOf(',') + 1))
    return Uint8Array.from(bytes, char => char.charCodeAt(0))
  }
}

class PdfError extends Error {}
const encrypted = () => new PdfError('无法导入加密或受密码保护的 PDF，请选用未加密的原图')
function failure(error: unknown) {
  if (error instanceof Error) {
    if (error instanceof PdfError || error.name === 'AbortError') return error
    if (error.name === 'PasswordException') return encrypted()
    if (error.message.includes('Image exceeded maximum allowed size')) {
      return new PdfError('PDF 内含过大的位图，请降低原图分辨率后重新导入')
    }
  }
  return new PdfError('无法读取 PDF，请检查文件是否损坏，或从原软件重新导出')
}

function describe(source: PDFPageProxy, count: number): PdfPageInfo {
  const { width, height } = source.getViewport({ scale: 1 })
  const { rotate, view, userUnit } = source
  if (![width, height, userUnit].every(n => Number.isFinite(n) && n > 0) ||
    view.length !== 4 || !view.every(Number.isFinite) || ![0, 90, 180, 270].includes(rotate)) {
    throw new PdfError('PDF 页面尺寸或旋转角度无效')
  }
  return {
    page: source.pageNumber, count, width, height, rotation: rotate as PdfPageInfo['rotation'],
    view: [view[0], view[1], view[2], view[3]], userUnit,
  }
}

async function draw(source: PDFPageProxy, maxEdge: number, signal?: AbortSignal, clip?: PdfClip) {
  signal?.throwIfAborted()
  const original = source.getViewport({ scale: 1 })
  const scale = (clip ? maxEdge : Math.ceil(maxEdge)) / Math.max(original.width, original.height)
  const viewport = source.getViewport({ scale })
  const width = clip?.width ?? Math.max(1, Math.round(viewport.width))
  const height = clip?.height ?? Math.max(1, Math.round(viewport.height))
  const x = clip?.x ?? 0, y = clip?.y ?? 0
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
    ![x, y].every(Number.isFinite) || !Number.isFinite(scale) || scale <= 0 ||
    Math.max(width, height) > MAX_EDGE || width * height > MAX_PIXELS) {
    throw new PdfError('PDF 子图的渲染尺寸过大，请降低输出分辨率或缩小放大倍数')
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    // Passing just "canvas" asks PDF.js 6 for an opaque context. A transparent
    // background on that context renders black, even on a blank PDF page.
    const canvasContext = canvas.getContext('2d', { alpha: true })
    if (!canvasContext) throw new PdfError('无法创建 PDF 画布，请降低输出分辨率')
    if (clip) {
      canvasContext.beginPath()
      canvasContext.rect(-x, -y, viewport.width, viewport.height)
      canvasContext.clip()
      canvasContext.beginPath()
    }
    const task = source.render({
      // Print intent keeps proofs and output consistent and lets rendering
      // finish without requestAnimationFrame when a tab or WebView is hidden.
      canvas: null, canvasContext, viewport, intent: 'print',
      transform: clip ? [1, 0, 0, 1, -x, -y] : [width / viewport.width, 0, 0, height / viewport.height, 0, 0],
      background: 'rgba(0,0,0,0)', annotationMode: AnnotationMode.DISABLE,
    })
    const cancel = () => task.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      await task.promise
      signal?.throwIfAborted()
      return canvas
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  } catch (error) {
    canvas.width = canvas.height = 0
    signal?.throwIfAborted()
    throw failure(error)
  } finally {
    source.cleanup()
  }
}

/** Vite bundles an inline classic worker: file:// in Chrome rejects module workers.
 * An explicit port avoids PDF.js's cross-origin import wrapper.
 * PDF.js 6 includes no eval path in its decoder. Do not load its scripting sandbox,
 * XFA viewer, external fetchers, or optional secondary renderer worker. */
export async function open(file: Blob, signal?: AbortSignal): Promise<PdfReader> {
  signal?.throwIfAborted()
  const data = new Uint8Array(await file.arrayBuffer())
  signal?.throwIfAborted()
  let port: Worker
  try {
    port = new PdfDecoderWorker()
  } catch {
    throw new PdfError('无法启动本地 PDF 解码器，请使用新版浏览器或桌面版')
  }
  const worker = PDFWorker.create({ port })
  let task: PDFDocumentLoadingTask | undefined
  let closing: Promise<void> | undefined
  const lifetime = new AbortController()
  const close = () => closing ??= dispose()
  async function dispose() {
    signal?.removeEventListener('abort', close)
    lifetime.abort()
    // A worker that failed to start cannot acknowledge a destroy message.
    let timeout: number | undefined
    try {
      await Promise.race([task?.destroy(), new Promise(resolve => { timeout = window.setTimeout(resolve, 1000) })])
    } catch { /* Still terminate a crashed worker. */ }
    window.clearTimeout(timeout)
    worker.destroy()
    port.terminate()
  }
  function fail(reason: string) {
    lifetime.abort(new PdfError(reason))
    void close()
  }
  port.onerror = () => fail('本地 PDF 解码失败，请使用新版浏览器或桌面版')
  // Even with stopAtErrors, PDF.js 6 reports an undecodable image to the
  // renderer as a null object. Don't import a figure with a silently missing panel.
  port.addEventListener('message', ({ data: message }) => {
    const kind = message?.action === 'obj' ? 2 : message?.action === 'commonobj' ? 1 : 0
    if (kind && message.data[kind] === 'Image' && message.data[kind + 1] === null) {
      fail('PDF 中有图像无法解码，请从原软件重新导出')
    }
  })
  signal?.addEventListener('abort', close, { once: true })
  async function wait<T>(work: Promise<T>) {
    const active = lifetime.signal
    let stop: () => void
    const ended = new Promise<never>((_, reject) => {
      stop = () => reject(active.reason)
      if (active.aborted) stop()
      else active.addEventListener('abort', stop, { once: true })
    })
    try {
      return await Promise.race([work, ended])
    } catch (error) {
      throw failure(error)
    } finally {
      active.removeEventListener('abort', stop!)
    }
  }
  try {
    task = getDocument({
      data, worker, stopAtErrors: true, enableXfa: false, disableWorkerRendering: true,
      useWorkerFetch: false, BinaryDataFactory: LocalPdfData, useSystemFonts: false,
      useWasm: true, maxImageSize: MAX_PIXELS, canvasMaxAreaInBytes: MAX_PIXELS * 4,
    })
    const pdf = await wait(task.promise)
    const { info } = await wait(pdf.getMetadata())
    if ('EncryptFilterName' in info && info.EncryptFilterName) throw encrypted()
    if ('IsXFAPresent' in info && info.IsXFAPresent) throw new PdfError('请先将 PDF 中的 XFA 表单导出为静态页面')
    const count = pdf.numPages
    if (!Number.isSafeInteger(count) || count < 1) throw new PdfError('PDF 没有可导入的页面')
    async function at(page: number) {
      lifetime.signal.throwIfAborted()
      if (!Number.isSafeInteger(page) || page < 1 || page > count) throw new PdfError('PDF 页码超出范围')
      return wait(pdf.getPage(page))
    }
    return {
      count, close,
      inspect: async page => describe(await at(page), count),
      render: async (page, edge, stop, clip) => wait(draw(await at(page), edge, stop, clip)),
    }
  } catch (error) {
    await close()
    throw failure(error)
  }
}
