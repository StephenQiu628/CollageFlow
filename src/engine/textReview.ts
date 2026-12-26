import type { TextTarget } from './svgAdjust.ts'

/** Advisory boxes only. Buffer against small font-metric differences and avoid
 * quadratic work on densely overprinted labels by bounding the pair search. */
export function reviewText(targets: TextTarget[]) {
  const colliding = new Set<string>()
  const ordered = targets.filter(t => t.width > 0 && t.height > 0).sort((a, b) => a.x - b.x)
  let budget = 150_000
  all: for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i]
    for (let j = i + 1; j < ordered.length; j++) {
      const b = ordered[j]
      if (b.x >= a.x + a.width) break
      if (--budget < 0) break all
      const w = Math.min(a.x + a.width, b.x + b.width) - b.x
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (w <= Math.min(a.width, b.width) * .06 || h <= Math.min(a.height, b.height) * .12) continue
      if (w * h < .075 * Math.min(a.width * a.height, b.width * b.height)) continue
      colliding.add(a.id)
      colliding.add(b.id)
    }
  }
  const outside = targets.filter(t => t.outside)
  const issues = targets.filter(t => t.outside || colliding.has(t.id))
  const summary = [
    outside.length && outside.length + ' 处可能越界',
    colliding.size && colliding.size + ' 处可能重叠',
    budget < 0 && '标注密集，需人工复核',
  ].filter(Boolean).join('，')
  return { colliding, issues, summary }
}
