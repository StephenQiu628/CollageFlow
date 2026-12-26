import type { Inset, PhotoAsset, PhotoTile, Settings } from '../types/collage.ts'
import { decodeSource, displayBlob, originalBlob, toBlob } from '../storage/assetStore.ts'
import { formats, type ExportPlan } from './exportPlan.ts'
import { drawInsetBorder, drawInsetGuide, type InsetBox, type InsetGeometry } from './insets.ts'
import { renderPdfPage } from './pdfImport.ts'
import { pdfViewport } from './pdfGeometry.ts'
import { paintLabel } from './labels.ts'
import { svgMime, svgPlacement, svgStyle } from './svgText.ts'
import { encodeTiff, type TiffOptions } from './tiff.ts'
import { tiffPpi } from './print.ts'
import { paintAnnotation } from './annotationInk.ts'
import { desktopInvoke, nativeSave } from '../storage/nativeSave.ts'

async function placedSource(asset: PhotoAsset, displayWidth: number, tile: PhotoTile, settings: Settings, signal: AbortSignal, inset?: Inset) {
  const blob = await displayBlob(asset, undefined, signal)
  signal.throwIfAborted()
  const input = asset.mimeType === svgMime
    ? await svgPlacement(blob, asset, svgStyle(asset, tile, displayWidth, settings, inset)) : blob
  signal.throwIfAborted()
  const src = await decodeSource(input)
  if (src.width !== asset.naturalWidth || src.height !== asset.naturalHeight) {
    src.close()
    throw new Error('原图尺寸与工程记录不符，请重新导入 ' + asset.name)
  }
  return src
}

async function drawPlacement(ctx: CanvasRenderingContext2D, asset: PhotoAsset, draw: InsetGeometry['draw'],
  rotation: InsetGeometry['rotation'], box: InsetBox, signal: AbortSignal, image?: CanvasImageSource) {
  const { imageWidth: w, imageHeight: h } = draw
  ctx.save()
  try {
    ctx.translate(draw.centerX, draw.centerY)
    ctx.rotate(rotation * Math.PI / 180)
    if (asset.pdf) {
      const clip = pdfViewport(draw, rotation, box)
      const detail = await renderPdfPage(await originalBlob(asset.id), asset.pdf.page, Math.max(w, h), signal, clip)
      try {
        signal.throwIfAborted()
        ctx.drawImage(detail, clip.x - w/2, clip.y - h/2)
      } finally { detail.width = detail.height = 0 }
    } else if (image) ctx.drawImage(image, -w/2, -h/2, w, h)
    else throw new Error('无法读取原图 ' + asset.name)
  } finally {
    ctx.restore()
  }
}

async function drawTile(ctx: CanvasRenderingContext2D, item: ExportPlan['draws'][number], image: CanvasImageSource | undefined,
  settings: Settings, signal: AbortSignal) {
  const { rect, draw, tile, ideal } = item
  ctx.save()
  ctx.translate(rect.x, rect.y)
  ctx.beginPath()
  const radius = Math.min(rect.radius, rect.width / 2, rect.height / 2)
  if (radius > 0) {
    ctx.roundRect(0, 0, rect.width, rect.height, radius)
  } else {
    ctx.rect(0, 0, rect.width, rect.height)
  }
  ctx.clip()
  // Quantise only the final frame. Recomputing cover after rounding its height
  // could cut off the ends of a very wide chart or a thin scale bar.
  ctx.scale(rect.width / ideal.width, rect.height / ideal.height)
  await drawPlacement(ctx, item.asset, draw, tile.crop.rotation, { ...ideal, x: 0, y: 0 }, signal, image)
  for (const g of item.insets) {
    signal.throwIfAborted()
    const ownProof = g.inset.assetId || (svgStyle(g.asset, tile, g.displayWidth, settings, g.inset)?.textZoom ?? 1) > 1
    const proof = ownProof && !g.asset.pdf ? await placedSource(g.asset, g.displayWidth, tile, settings, signal, g.inset) : null
    try {
      signal.throwIfAborted()
      drawInsetGuide(ctx, g)
      ctx.save()
      ctx.beginPath()
      ctx.rect(g.box.x, g.box.y, g.box.width, g.box.height)
      ctx.clip()
      await drawPlacement(ctx, g.asset, g.draw, g.rotation, g.box, signal, proof?.image ?? image)
      ctx.restore()
      drawInsetBorder(ctx, g)
    } finally {
      proof?.close()
    }
  }
  ctx.restore()
  // Panel text is upright, independent of crop and rotation, and may be above the frame.
  if (item.label) {
    ctx.save()
    ctx.translate(item.label.x, item.label.y)
    paintLabel(ctx, item.label)
    ctx.restore()
  }
}

/** Keep one original and at most one independent inset decoded. Editor handles never enter the file. */
export async function renderCanvas(
  plan: ExportPlan, settings: Settings, signal: AbortSignal, progress: (count: number) => void,
  tiffProof?: (png: Blob) => void, tiffOptions?: TiffOptions,
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  try {
    canvas.width = plan.width
    canvas.height = plan.height
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx || ctx.isContextLost?.()) throw new Error('画布分配失败，请降低输出宽度')
    ctx.fillStyle = settings.backgroundColor
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    for (const [index, item] of plan.draws.entries()) {
      signal.throwIfAborted()
      const src = item.asset.pdf ? null : await placedSource(item.asset, item.displayWidth, item.tile, settings, signal)
      try {
        signal.throwIfAborted()
        await drawTile(ctx, item, src?.image, settings, signal)
      } finally {
        src?.close()
      }
      progress(index + 1)
    }
    for (const item of plan.annotations) {
      const source = item.ink.bar && plan.draws.find(d => d.tile.id === item.owner)
      if (!source) { paintAnnotation(ctx, item.ink); continue }
      // Pixel-aligned frames can differ fractionally from the mathematical
      // layout. Apply the very same final transform to the micrograph's bar.
      const { rect, ideal } = source
      ctx.save()
      ctx.translate(rect.x, rect.y)
      ctx.scale(rect.width / ideal.width, rect.height / ideal.height)
      ctx.translate(-ideal.x, -ideal.y)
      paintAnnotation(ctx, item.ink)
      ctx.restore()
    }
    if (ctx.isContextLost?.()) throw new Error('浏览器内存不足，请降低输出宽度')
    signal.throwIfAborted()
    const mime = settings.exportFormat
    if (mime === 'image/tiff') {
      const file = await encodeTiff(ctx, tiffPpi(plan.width, settings), signal, tiffOptions)
      if (tiffProof) tiffProof(await toBlob(canvas, 'image/png'))
      return file
    }
    const result = await toBlob(canvas, mime, mime === 'image/png' ? undefined : settings.exportQuality)
    signal.throwIfAborted()
    const invoke = desktopInvoke()
    if (mime === 'image/webp' && result.type === 'image/png' && invoke) {
      const packet = new Blob([Uint8Array.of(Math.round(settings.exportQuality * 100)), result])
      const data = await invoke<ArrayBuffer>('encode_webp', await packet.arrayBuffer())
        .catch(e => { throw new Error(String(e)) })
      signal.throwIfAborted()
      return new Blob([data], { type: mime })
    }
    if (result.type !== mime) throw new Error('此浏览器无法编码 ' + formats[mime].label + '，请改用 PNG')
    return result
  } finally {
    canvas.width = canvas.height = 0
  }
}

export function saveDownload(blob: Blob, plan: ExportPlan, format: Settings['exportFormat'], signal?: AbortSignal) {
  const now = new Date()
  const timestamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(v => String(v).padStart(2, '0')).join('')
  return downloadBlob(blob, 'CollageFlow-' + timestamp + '-' + plan.width + 'x' + plan.height + '.' + formats[format].extension, signal)
}

export async function downloadBlob(blob: Blob, name: string, signal?: AbortSignal) {
  const invoke = desktopInvoke()
  if (invoke) return nativeSave(invoke, blob, name, signal)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return true
}
