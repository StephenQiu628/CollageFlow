import type { CropState } from '../types/collage.ts'

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export const swapped = (rotation: CropState['rotation']) => rotation === 90 || rotation === 270

/** Keep thin plots outside the normal limits from jumping on the first resize. */
export function resizeFrameHeight(width: number, height: number, delta: number) {
  return clamp(height + delta, Math.min(height, width / 12), Math.max(height, width * 12))
}

/** Coordinates are in the axes of the visible box, including after a quarter-turn.
 * Both renderers position an unrotated image about (centerX, centerY), then rotate.
 */
export function computeImageDrawRect(
  boxW: number, boxH: number, imgW: number, imgH: number, crop: CropState,
) {
  if (![boxW, boxH, imgW, imgH].every(n => Number.isFinite(n) && n > 0)) {
    throw new RangeError('图片和图框尺寸必须为正数')
  }
  const swap = swapped(crop.rotation)
  const rotW = swap ? imgH : imgW
  const rotH = swap ? imgW : imgH
  const baseScale = Math.max(boxW / rotW, boxH / rotH)
  const scale = baseScale * Math.max(1, crop.scale)
  const drawW = rotW * scale
  const drawH = rotH * scale
  const maxPanX = Math.max(0, (drawW - boxW) / 2)
  const maxPanY = Math.max(0, (drawH - boxH) / 2)
  const offsetX = clamp(crop.panX, -1, 1) * maxPanX
  const offsetY = clamp(crop.panY, -1, 1) * maxPanY
  const centerX = boxW / 2 + offsetX
  const centerY = boxH / 2 + offsetY
  return {
    rotW, rotH, baseScale, drawW, drawH, maxPanX, maxPanY, offsetX, offsetY,
    centerX, centerY, x: centerX - drawW / 2, y: centerY - drawH / 2,
    imageWidth: imgW * scale, imageHeight: imgH * scale,
  }
}

export type DrawRect = ReturnType<typeof computeImageDrawRect>

export function panCrop(
  crop: CropState, rect: Pick<DrawRect, 'maxPanX' | 'maxPanY'>,
  deltaX: number, deltaY: number,
): CropState {
  return {
    ...crop,
    panX: rect.maxPanX > 1e-8 ? clamp(crop.panX + deltaX / rect.maxPanX, -1, 1) : crop.panX,
    panY: rect.maxPanY > 1e-8 ? clamp(crop.panY + deltaY / rect.maxPanY, -1, 1) : crop.panY,
  }
}

/** A clockwise rotation should also rotate the area the user panned to. */
export function rotateCrop(crop: CropState): CropState {
  return {
    ...crop, rotation: ((crop.rotation + 90) % 360) as CropState['rotation'],
    panX: -crop.panY || 0, panY: crop.panX,
  }
}
