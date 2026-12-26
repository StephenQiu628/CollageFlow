import type { InsetBox } from './insets.ts'

// Use the most frequent 5-bit RGB bin as the paper color. A luminance-only
// comparison can miss a yellow line on white or a blue line on black.
function inkTable(width: number, height: number, rgba: Uint8ClampedArray) {
  const histogram = new Uint32Array(1 << 15)
  let background = 0
  let most = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const key = (rgba[i] >> 3) << 10 | (rgba[i + 1] >> 3) << 5 | (rgba[i + 2] >> 3)
    const votes = ++histogram[key]
    if (votes > most) { most = votes; background = i }
  }
  const difference = (i: number, j: number) => Math.max(
    Math.abs(rgba[i] - rgba[j]), Math.abs(rgba[i + 1] - rgba[j + 1]), Math.abs(rgba[i + 2] - rgba[j + 2]),
  )

  // Summed areas let us inspect every candidate, including narrow gaps between labels.
  const stride = width + 1
  const sums = new Uint32Array(stride * (height + 1))
  for (let y = 0; y < height; y++) {
    let row = 0
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      const delta = difference(i, background)
      // Ignore small compression variations. Prefer less texture when all positions cover ink.
      if (delta > 12) {
        const edge = Math.max(x ? difference(i, i - 4) : 0, y ? difference(i, i - 4 * width) : 0)
        row += 32 + delta + edge
      }
      const p = (y + 1) * stride + x + 1
      sums[p] = sums[p - stride] + row
    }
  }
  return (x: number, y: number, right: number, bottom: number) => {
    const l = Math.max(0, Math.floor(x)), r = Math.min(width, Math.ceil(right))
    const t = Math.max(0, Math.floor(y)) * stride, b = Math.min(height, Math.ceil(bottom)) * stride
    return sums[b + r] - sums[b + l] - sums[t + r] + sums[t + l]
  }
}

/** Sample coordinates are absolute. Return fractions of the inset's available travel. */
export function suggestInsetPosition(
  width: number, height: number, rgba: Uint8ClampedArray, box: InsetBox, obstacles: InsetBox[],
): { x: number; y: number; clear: boolean } {
  if (![width, height].every(n => Number.isInteger(n) && n > 0) || rgba.length !== width * height * 4 ||
    ![box.x, box.y, box.width, box.height].every(Number.isFinite) ||
    box.width <= 0 || box.height <= 0 || box.width > width || box.height > height) {
    throw new RangeError('小图或采样画布的尺寸无效')
  }
  const ink = inkTable(width, height, rgba)
  const limitX = width - box.width, limitY = height - box.height
  const startX = Math.max(0, Math.min(limitX, box.x)), startY = Math.max(0, Math.min(limitY, box.y))
  const margin = Math.max(1, Math.round(Math.min(width, height) / 100))
  const blocks = obstacles.filter(o => o.width > 0 && o.height > 0).map(o => ({
    x: o.x, y: o.y, right: o.x + o.width, bottom: o.y + o.height,
  })).filter(o => o.x < width && o.y < height && o.right > 0 && o.bottom > 0)

  // Include fractional obstacle edges so a tight but valid opening isn't lost to rounding.
  function positions(limit: number, current: number, edges: number[]) {
    const values = new Set([current, limit])
    for (let i = 0; i < limit; i++) values.add(i)
    for (const edge of edges) if (edge >= 0 && edge <= limit) values.add(edge)
    return [...values]
  }
  const xs = positions(limitX, startX, blocks.flatMap(o => [o.right, o.x - box.width]))
  const ys = positions(limitY, startY, blocks.flatMap(o => [o.bottom, o.y - box.height]))
  let bestX = startX, bestY = startY
  let bestOverlap = Infinity, bestInk = Infinity, bestMargin = Infinity, bestMove = Infinity
  scan: for (const y of ys) {
    const bottom = y + box.height
    const row = []
    for (const block of blocks) {
      const dy = Math.min(bottom, block.bottom) - Math.max(y, block.y)
      if (dy > -margin) row.push({ left: block.x, right: block.right, dy })
    }
    for (const x of xs) {
      const right = x + box.width
      let overlap = 0, close = 0
      for (const block of row) {
        const dx = Math.min(right, block.right) - Math.max(x, block.left)
        if (dx > 1e-8 && block.dy > 1e-8) overlap += dx * block.dy
        if (dx > -margin) close++
      }
      // Minimize obstruction first, then nearby ink, then movement from the user's position.
      if (overlap > bestOverlap) continue
      const covered = ink(x, y, right, bottom)
      if (overlap === bestOverlap && covered > bestInk) continue
      const nearby = ink(x - margin, y - margin, right + margin, bottom + margin) + close
      if (overlap === bestOverlap && covered === bestInk && nearby > bestMargin) continue
      const move = (startX - x) ** 2 + (startY - y) ** 2
      if (overlap === bestOverlap && covered === bestInk && nearby === bestMargin && move >= bestMove) continue
      bestX = x
      bestY = y
      bestOverlap = overlap
      bestInk = covered
      bestMargin = nearby
      bestMove = move
      if (nearby === 0 && move === 0) break scan
    }
  }
  return {
    x: limitX ? bestX / limitX : 0, y: limitY ? bestY / limitY : 0,
    clear: bestOverlap === 0 && bestInk === 0,
  }
}
