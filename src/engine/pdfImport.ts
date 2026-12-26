export const pdfMime = 'application/pdf'
export const maxPdfSelection = 100

export function isPdfFile(blob: Blob) {
  return blob.type.split(';')[0].trim().toLowerCase() === pdfMime ||
    (typeof File !== 'undefined' && blob instanceof File && /\.pdf$/i.test(blob.name))
}

export interface PdfPageInfo {
  page: number
  count: number
  /** Physical size in points, after applying /UserUnit and /Rotate. */
  width: number
  height: number
  rotation: 0 | 90 | 180 | 270
  /** Intersection of MediaBox and CropBox in original PDF user coordinates. */
  view: [number, number, number, number]
  userUnit: number
}

/** Pixels in the rotated, scaled page, measured from its top left. Areas
 * outside the CropBox stay transparent. Only this rectangle is allocated. */
export interface PdfClip { x: number; y: number; width: number; height: number }

export interface PdfReader {
  count: number
  inspect(page: number): Promise<PdfPageInfo>
  /** The caller owns the returned canvas. Set both dimensions to zero after use. */
  render(page: number, maxEdge: number, signal?: AbortSignal, clip?: PdfClip): Promise<HTMLCanvasElement>
  close(): Promise<void>
}

/** One-based page order matches the author's input. Never expand an unbounded range. */
export function parsePdfPages(input: string, count: number): number[] {
  const pages = new Set<number>()
  for (const part of input.normalize('NFKC').split(/[,、]/)) {
    const match = /^\s*(\d+)\s*(?:[-–—~至]\s*(\d+)\s*)?$/.exec(part)
    if (!match) throw new RangeError('请填写页码或连续范围，例如 1，3–5')
    const start = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (!Number.isSafeInteger(count) || count < 1 || start < 1 || start > count || end < 1 || end > count) {
      throw new RangeError('页码须在 1 至 ' + count + ' 之间')
    }
    if (start > end) throw new RangeError('请将连续页码从小到大填写')
    if (end - start >= maxPdfSelection) throw new RangeError('一次最多导入 ' + maxPdfSelection + ' 页')
    for (let page = start; page <= end; page++) pages.add(page)
    if (pages.size > maxPdfSelection) throw new RangeError('一次最多导入 ' + maxPdfSelection + ' 页')
  }
  return [...pages]
}

/** Keep the field readable as pages are picked one at a time. Don't sort it:
 * '4，1–2' may be the intended order in the finished figure. */
export function formatPdfPages(pages: number[]) {
  const ranges: string[] = []
  for (let i = 0; i < pages.length; i++) {
    const first = pages[i]
    while (pages[i + 1] === pages[i] + 1) i++
    ranges.push(first === pages[i] ? String(first) : first + '–' + pages[i])
  }
  return ranges.join('，')
}

/** Loading the browser decoder lazily also keeps document/file validation DOM-free.
 * The standalone build inlines this local module into the same HTML file. */
export async function openPdfDocument(file: Blob, signal?: AbortSignal): Promise<PdfReader> {
  signal?.throwIfAborted()
  if (!file.size) throw new Error('PDF 文件为空')
  const { open } = await import('./pdfRuntime.ts')
  return open(file, signal)
}

export async function withPdfDocument<T>(
  file: Blob, use: (reader: PdfReader) => Promise<T>, signal?: AbortSignal,
): Promise<T> {
  const reader = await openPdfDocument(file, signal)
  try {
    return await use(reader)
  } finally {
    await reader.close()
  }
}

export function inspectPdf(file: Blob, page = 1, signal?: AbortSignal) {
  return withPdfDocument(file, reader => reader.inspect(page), signal)
}

export function renderPdfPage(file: Blob, page = 1, maxEdge = 1200, signal?: AbortSignal, clip?: PdfClip) {
  return withPdfDocument(file, reader => reader.render(page, maxEdge, signal, clip), signal)
}
