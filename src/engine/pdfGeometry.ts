import type { InsetBox, InsetGeometry } from './insets.ts'
import type { PdfPageInfo } from './pdfImport.ts'

export type Matrix6 = [number, number, number, number, number, number]

/** Original PDF coordinates (bottom left, y up) to a unit square in the
 * same coordinates. CropBox can be offset or negative. /UserUnit cancels
 * because placement is by physical aspect, not source-point count. */
export function pdfPageMatrix({ view, rotation }: Pick<PdfPageInfo, 'view' | 'rotation'>): Matrix6 {
  const [l, b, r, t] = view
  if (!view.every(Number.isFinite) || r <= l || t <= b) throw new Error('PDF 页面边界无效')
  const w = 1 / (r - l), h = 1 / (t - b)
  switch (rotation) {
    case 0: return [w, 0, 0, h, -l * w, -b * h]
    case 90: return [0, -w, h, 0, -b * h, r * w]
    case 180: return [-w, 0, 0, -h, r * w, t * h]
    case 270: return [0, w, -h, 0, t * h, -l * w]
    default: throw new Error('PDF 页面旋转角度无效')
  }
}

const quarterTurns = [[1, 0], [0, 1], [-1, 0], [0, -1]]

/** Placement of a bottom-left unit square on a top-left, y-down print layout. */
export function pdfPlacement(draw: InsetGeometry['draw'], rotation: InsetGeometry['rotation']): Matrix6 {
  const { centerX: x, centerY: y, imageWidth: w, imageHeight: h } = draw
  const [c, s] = quarterTurns[rotation / 90]
  return [c*w, s*w, s*h, -c*h, x - (c*w+s*h)/2, y + (c*h-s*w)/2]
}

/** Inverse rotation of the visible frame. Only these pixels need to be
 * rendered, even for a tiny region shown at 12× magnification. */
export function pdfViewport(draw: InsetGeometry['draw'], rotation: InsetGeometry['rotation'], box: InsetBox) {
  const [c, s] = quarterTurns[rotation / 90]
  const dx = box.x + box.width/2 - draw.centerX
  const dy = box.y + box.height/2 - draw.centerY
  const w = s ? box.height : box.width, h = s ? box.width : box.height
  const x = (draw.imageWidth - w)/2 + c*dx + s*dy
  const y = (draw.imageHeight - h)/2 - s*dx + c*dy
  const left = Math.floor(x + 1e-8), top = Math.floor(y + 1e-8)
  return { x: left, y: top, width: Math.max(1, Math.ceil(x + w - 1e-8) - left),
    height: Math.max(1, Math.ceil(y + h - 1e-8) - top) }
}
