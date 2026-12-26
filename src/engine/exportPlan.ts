import { computeImageDrawRect } from './cropMath.ts'
import { computeLayout, type TileRect } from './layout.ts'
import type { AssetsMap, CollageDocument, Settings } from '../types/collage.ts'
import { insetGeometry } from './insets.ts'
import { labelMap, placeLabel } from './labels.ts'
import { panels } from './panels.ts'
import { svgStyle } from './svgText.ts'
import { placeMarks } from './annotations.ts'

export const formats = {
  'image/png': { label: 'PNG', extension: 'png' },
  'image/jpeg': { label: 'JPG', extension: 'jpg' },
  'image/webp': { label: 'WebP', extension: 'webp' },
  'image/tiff': { label: 'TIFF', extension: 'tif' },
} satisfies Record<Settings['exportFormat'], { label: string; extension: string }>

export const MAX_EDGE = 32767
export const MAX_WEBP_EDGE = 16383
// Keep a single RGBA buffer within a reasonable desktop memory budget (~384 MiB).
export const MAX_PIXELS = 96 * 1024 * 1024

// Equal edges can straddle a half pixel when sums are evaluated in a different
// order. Apply the same subpixel tolerance to the canvas and every tile edge.
const pixelEdge = (value: number) => Math.round(value + 1e-8)

/** Round shared edges, never individual widths. Otherwise adjacent clips on a
 * fractional pixel each blend with the background and leave a one-pixel seam.
 * Retain full precision in the shared layout and resolution diagnostics. */
export function rasterBounds(rect: TileRect): TileRect {
  const x = pixelEdge(rect.x)
  const y = pixelEdge(rect.y)
  const width = pixelEdge(rect.x + rect.width) - x
  const height = pixelEdge(rect.y + rect.height) - y
  if (width < 1 || height < 1) throw new RangeError('导出宽度过小，部分图片不足一个像素')
  return { ...rect, x, y, width, height }
}

export function exportPlan(
  doc: CollageDocument, assets: AssetsMap, width: number,
  format: Settings['exportFormat'] | 'image/svg+xml' | 'application/pdf' = doc.settings.exportFormat,
) {
  const vector = format === 'image/svg+xml' || format === 'application/pdf'
  const edge = format === 'image/webp' ? MAX_WEBP_EDGE : MAX_EDGE
  if (!Number.isInteger(width) || width < 1 || width > MAX_EDGE) {
    throw new RangeError('请输入 1 至 ' + edge + ' 之间的整数宽度')
  }
  const layout = computeLayout(doc, assets, width)
  const height = vector ? layout.totalHeight : Math.max(1, pixelEdge(layout.totalHeight))
  if (!vector && (width > edge || height > edge || height * width > MAX_PIXELS)) {
    const aspect = layout.totalHeight / width
    const safeWidth = Math.floor(Math.min(edge, edge / aspect, Math.sqrt(MAX_PIXELS / aspect)))
    if (format === 'image/webp' && height <= MAX_EDGE && height * width <= MAX_PIXELS) {
      const resize = safeWidth > 0 ? '将宽度降至 ' + safeWidth + ' px 以内，或' : ''
      throw new RangeError('WebP 单边最多 ' + edge + ' px，请' + resize + '改用 PNG')
    }
    throw new RangeError(safeWidth > 0 ? '画布过大，请将宽度降至 ' + safeWidth + ' px 以内'
      : '画布过长，请增加栏数或减少图块')
  }
  let upscaled = 0
  let cropped = 0
  let maxScale = 0
  const tiles = panels(doc)
  const labels = labelMap(doc)
  const names = Object.values(labels)
  const repeated = new Set(names).size < names.length
  let fitted = 0
  let insetUpscaled = 0
  let adjusted = 0
  let outlined = 0
  let complex = 0
  let skipped = 0
  const files = new Set<string>()
  if (!tiles.length) throw new Error('请先放入图片')
  const draws = tiles.map(tile => {
    const asset = assets[tile.assetId]
    const ideal = layout.tiles[tile.id]
    const draw = computeImageDrawRect(ideal.width, ideal.height, asset.naturalWidth, asset.naturalHeight, tile.crop)
    const scale = draw.baseScale * tile.crop.scale
    if (!asset.pdf && asset.mimeType !== 'image/svg+xml') {
      if (scale > 1.000001) upscaled++
      maxScale = Math.max(scale, maxScale)
    }
    if (draw.maxPanX > 1e-6 || draw.maxPanY > 1e-6) cropped++
    const rect = vector ? ideal : rasterBounds(ideal)
    const insets = insetGeometry(tile, ideal, draw, assets, layout.ratioScale)
    for (const g of insets) {
      if (g.asset.pdf || g.asset.mimeType === 'image/svg+xml') continue
      const factor = g.draw.imageWidth / g.asset.naturalWidth
      maxScale = Math.max(maxScale, factor)
      if (factor > 1.000001) insetUpscaled++
    }
    for (const view of [{ asset, inset: undefined, displayWidth: draw.imageWidth / layout.ratioScale },
      ...insets.filter(g => g.inset.assetId)]) {
      const item = view.asset
      if (item.mimeType !== 'image/svg+xml') continue
      files.add(item.id)
      if (!item.svg?.texts) outlined++
      else if (doc.settings.svgText?.enabled) {
        if (!svgStyle(item, tile, view.displayWidth, doc.settings, view.inset)) skipped++
        else {
          adjusted++
          if (item.svg.complex || item.svg.embedded) complex++
        }
      }
    }
    const label = labels[tile.id] ? placeLabel(doc.settings, tile, ideal, width, labels[tile.id]) : null
    if (label?.fitted) fitted++
    return { tile, asset, rect, draw, ideal, insets, label, displayWidth: draw.imageWidth / layout.ratioScale }
  })
  const annotations = placeMarks(doc, layout, assets)
  for (const { ink, owner } of annotations) {
    if (!ink.bar || !owner) continue
    const issue = ink.bar.error || (!vector && ink.bar.span < 1 ? '标尺不足一个输出像素，请增大输出尺寸或标尺长度。' : '')
    if (issue) throw new Error((labels[owner] || assets[layout.tiles[owner].assetId].name) + ' · ' + issue)
  }
  return {
    annotations,
    width, height, draws, upscaled, cropped, maxNativeWidth: maxScale ? Math.floor(width / maxScale + 1e-6) : null,
    insetUpscaled, fitted, repeated, adjusted, skipped, outlined, complex, svgCount: files.size, labelCount: names.length,
  }
}
export type ExportPlan = ReturnType<typeof exportPlan>
