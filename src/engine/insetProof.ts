import type { AssetsMap, CollageDocument, Inset, PhotoTile } from '../types/collage.ts'
import { decodeSource, displayBlob } from '../storage/assetStore.ts'
import { computeImageDrawRect } from './cropMath.ts'
import { computeLayout } from './layout.ts'
import { insetGeometry, type InsetBox } from './insets.ts'
import { suggestInsetPosition } from './insetPlacement.ts'
import { labelMap, placeLabel } from './labels.ts'
import { placeMarks } from './annotations.ts'
import { svgMime, svgPlacement, svgStyle } from './svgText.ts'

/** Sample only the main artwork in its current frame. Reserve labels and other
 * frames explicitly, so even pale or transparent ones are treated as occupied. */
export async function findInsetSpace(doc: CollageDocument, assets: AssetsMap, tile: PhotoTile, item: Inset, shrink = false) {
  const layout = computeLayout(doc, assets)
  const rect = layout.tiles[tile.id]
  const asset = assets[tile.assetId]
  const draw = computeImageDrawRect(rect.width, rect.height, asset.naturalWidth, asset.naturalHeight, tile.crop)
  const layers = insetGeometry(tile, rect, draw, assets, 1)
  const obstacles: InsetBox[] = []
  for (const { owner, ink } of placeMarks(doc, layout, assets)) {
    if (owner && owner !== tile.id) continue
    const { x, y, width, height } = ink.bounds
    if (x < rect.x + rect.width && x + width > rect.x && y < rect.y + rect.height && y + height > rect.y) {
      obstacles.push({ x: x - rect.x, y: y - rect.y, width, height })
    }
  }
  for (const g of layers) {
    if (g.inset.id === item.id) continue
    obstacles.push(g.box)
    if (g.source) obstacles.push(g.source)
  }
  const label = labelMap(doc)[tile.id]
  if (label && !doc.settings.labels?.outside) {
    const b = placeLabel(doc.settings, tile, rect, doc.settings.canvasWidth, label)
    obstacles.push({ x: b.localX, y: b.localY, width: b.width, height: b.height })
  }
  const original = await displayBlob(asset, 1600)
  const input = asset.mimeType === svgMime
    ? await svgPlacement(original, asset, svgStyle(asset, tile, draw.imageWidth, doc.settings)) : original
  const src = await decodeSource(input)
  const canvas = document.createElement('canvas')
  try {
    const scale = 512 / Math.max(rect.width, rect.height)
    const width = canvas.width = Math.max(1, Math.round(rect.width * scale))
    const height = canvas.height = Math.max(1, Math.round(rect.height * scale))
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    const sx = width / rect.width, sy = height / rect.height
    context.fillStyle = doc.settings.backgroundColor
    context.fillRect(0, 0, width, height)
    context.scale(sx, sy)
    context.translate(draw.centerX, draw.centerY)
    context.rotate(tile.crop.rotation * Math.PI / 180)
    context.drawImage(src.image, -draw.imageWidth / 2, -draw.imageHeight / 2, draw.imageWidth, draw.imageHeight)
    const scaled = (b: InsetBox) => ({ x: b.x * sx, y: b.y * sy, width: b.width * sx, height: b.height * sy })
    const rgba = context.getImageData(0, 0, width, height).data
    const fixed = obstacles.map(scaled)
    const at = (size: number) => {
      const [g] = insetGeometry({ ...tile, insets: [{ ...item, size }] }, rect, draw, assets, 1)
      const reserved = g.source ? [...fixed, scaled(g.source)] : fixed
      return { ...suggestInsetPosition(width, height, rgba, scaled(g.box), reserved), size }
    }
    if (!shrink) return at(item.size)
    // Only shrink on a second, explicit request. Find the largest whole
    // percentage with a clear position, or leave the artwork unchanged.
    let low = 10, high = Math.ceil(item.size * 100) - 1
    let result = { x: item.x, y: item.y, size: item.size, clear: false }
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      const trial = at(mid / 100)
      if (trial.clear) { result = trial; low = mid + 1 }
      else high = mid - 1
    }
    return result
  } finally {
    src.close()
    canvas.width = canvas.height = 0
  }
}
