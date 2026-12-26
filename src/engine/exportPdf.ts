import {
  PDFDocument, type PDFName, type PDFRef, appendBezierCurve, clip, closePath,
  concatTransformationMatrix as matrix, drawObject, endPath, fill, lineTo, moveTo,
  popGraphicsState as restore, pushGraphicsState as save, rectangle, setFillingRgbColor,
  setLineWidth, setStrokingRgbColor, stroke, translate,
} from 'pdf-lib'
import type { PhotoAsset, Settings } from '../types/collage.ts'
import { decodeSource, displayBlob, originalBlob, toBlob } from '../storage/assetStore.ts'
import { checkStill, pdfOverlay, plotForPdf } from './exportSvg.ts'
import { importPdfPage, importSvgPages, PdfFormError } from './pdfForms.ts'
import { pdfPlacement } from './pdfGeometry.ts'
import { pdfMime } from './pdfImport.ts'
import { SvgBook } from './pdfSvg.ts'
import type { ExportPlan } from './exportPlan.ts'
import { insetStroke, type InsetBox, type InsetGeometry } from './insets.ts'
import { DEFAULT_PRINT } from './print.ts'
import { svgMime } from './svgText.ts'

type Panel = ExportPlan['draws'][number]
type Art = Panel | InsetGeometry

function rgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16)
  return [(value >> 16) / 255, (value >> 8 & 255) / 255, (value & 255) / 255]
}

function crop({ x, y, width, height }: InsetBox, radius = 0) {
  const r = Math.min(radius, width / 2, height / 2)
  if (!r) return [rectangle(x, y, width, height), clip(), endPath()]
  const k = r * 0.5522847498307936
  const b = y + height, t = x + width
  return [
    moveTo(x+r, y), lineTo(t-r, y), appendBezierCurve(t-r+k, y, t, y+r-k, t, y+r),
    lineTo(t, b-r), appendBezierCurve(t, b-r+k, t-r+k, b, t-r, b),
    lineTo(x+r, b), appendBezierCurve(x+r-k, b, x, b-r+k, x, b-r),
    lineTo(x, y+r), appendBezierCurve(x, y+r-k, x+r-k, y, x+r, y), closePath(), clip(), endPath(),
  ]
}

function border(g: InsetGeometry, guide: boolean) {
  const weight = guide ? g.guideWeight : g.weight
  const bounds = guide ? g.source : g.box
  if (!bounds || !weight) return []
  const { x, y, width, height } = insetStroke(bounds, weight)
  const line = guide && g.line
  return [save(), setStrokingRgbColor(...rgb(g.inset.stroke)), setLineWidth(weight),
    rectangle(x, y, width, height), ...(line ? [moveTo(line.x1, line.y1), lineTo(line.x2, line.y2)] : []),
    stroke(), restore()]
}

// PDF readers do not apply EXIF rotation reliably. Preserve ordinary JPEG
// streams verbatim; let the browser orient EXIF sources before lossless packing.
function hasExif(bytes: Uint8Array) {
  for (let i = 2; i + 4 < bytes.length && bytes[i] === 255;) {
    if (bytes[i+1] === 0xda || bytes[i+1] === 0xd9) break
    if (bytes[i+1] === 0xe1) return true
    i += 2 + bytes[i+2] * 256 + bytes[i+3]
  }
  return false
}

async function embedSource(pdf: PDFDocument, asset: PhotoAsset, signal: AbortSignal) {
  if (asset.pdf) {
    const bytes = await (await originalBlob(asset.id)).arrayBuffer()
    signal.throwIfAborted()
    try {
      return await importPdfPage(pdf, bytes, asset.pdf)
    } catch (error) {
      if (error instanceof PdfFormError) throw new Error(asset.name + ' · ' + error.message)
      throw new Error(asset.name + ' 第 ' + asset.pdf.page + ' 页无法保留为矢量 PDF，请检查原件或改用 TIFF。')
    }
  }
  const file = await displayBlob(asset, undefined, signal)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const mime = file.type.split(';')[0].slice(6)
  checkStill(bytes, mime)
  if (mime === 'jpeg' && !hasExif(bytes)) return (await pdf.embedJpg(bytes)).ref
  if (mime === 'png') return (await pdf.embedPng(bytes)).ref
  const src = await decodeSource(file)
  const canvas = document.createElement('canvas')
  try {
    canvas.width = src.width
    canvas.height = src.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('位图过大，请减小图片尺寸')
    ctx.drawImage(src.image, 0, 0)
    const png = await toBlob(canvas, 'image/png')
    return (await pdf.embedPng(await png.arrayBuffer())).ref
  } finally {
    src.close()
    canvas.width = canvas.height = 0
  }
}

/** Compose a single, physically sized PDF page. Original pages, SVG plots
 * and text are Form XObjects. Only actual photos use Image XObjects. */
export async function renderPdf(plan: ExportPlan, settings: Settings, signal: AbortSignal, progress: (n: number) => void) {
  const svg = new SvgBook()
  try {
    return await composePdf(plan, settings, signal, progress, svg)
  } finally {
    svg.dispose()
  }
}

async function composePdf(plan: ExportPlan, settings: Settings, signal: AbortSignal, progress: (n: number) => void,
  svg: SvgBook) {
  const width = (settings.print ?? DEFAULT_PRINT).widthMm / 25.4 * 72
  const scale = width / plan.width
  const height = scale * plan.height
  if (height > 14400) throw new RangeError('PDF 页面过长，请减小版面宽度或增加栏数。')
  const pdf = await PDFDocument.create()
  pdf.setCreator('CollageFlow')
  pdf.setProducer('CollageFlow')
  const page = pdf.addPage([width, height])
  const names = new Map<string, PDFName>()
  const charts = new Map<Art, number>()
  for (const [i, row] of plan.draws.entries()) {
    for (const art of [row, ...row.insets]) {
      signal.throwIfAborted()
      const { asset } = art
      if (asset.mimeType === svgMime) {
        const element = await plotForPdf(row, settings, 'inset' in art ? art : undefined)
        charts.set(art, await svg.add(element, asset.naturalWidth, asset.naturalHeight))
      } else if (!names.has(asset.id)) {
        const ref = await embedSource(pdf, asset, signal)
        names.set(asset.id, page.node.newXObject(asset.pdf ? 'Page' : 'Image', ref))
      }
    }
    progress(i+1)
  }
  signal.throwIfAborted()
  const overlay = plan.annotations.length || plan.labelCount ? await svg.add(pdfOverlay(plan), plan.width, plan.height) : null
  const chartsPdf = svg.finish()
  const plots = chartsPdf ? (await importSvgPages(pdf, chartsPdf)).map((ref: PDFRef) => page.node.newXObject('Plot', ref)) : []
  const paint = (art: Art) => {
    const name = charts.has(art) ? plots[charts.get(art)!] : names.get(art.asset.id)
    if (!name) throw new Error('未能写入 ' + art.asset.name)
    const rotation = 'tile' in art ? art.tile.crop.rotation : art.rotation
    return [save(), matrix(...pdfPlacement(art.draw, rotation)), drawObject(name), restore()]
  }
  // Operate in the same unrounded, y-down coordinates as the editor and SVG.
  page.pushOperators(save(), matrix(scale, 0, 0, -scale, 0, height), setFillingRgbColor(...rgb(settings.backgroundColor)),
    rectangle(0, 0, plan.width, plan.height), fill())
  for (const row of plan.draws) {
    const { ideal } = row
    page.pushOperators(save(), translate(ideal.x, ideal.y),
      ...crop({ ...ideal, x: 0, y: 0 }, ideal.radius), ...paint(row))
    for (const g of row.insets) {
      page.pushOperators(...border(g, true), save(), ...crop(g.box), ...paint(g), restore(), ...border(g, false))
    }
    page.pushOperators(restore())
  }
  if (overlay !== null) page.pushOperators(matrix(plan.width, 0, 0, -plan.height, 0, plan.height), drawObject(plots[overlay]))
  page.pushOperators(restore())
  signal.throwIfAborted()
  const file = await pdf.save()
  signal.throwIfAborted()
  return new Blob([file as Uint8Array<ArrayBuffer>], { type: pdfMime })
}
