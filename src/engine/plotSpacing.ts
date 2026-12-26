/** Re-space standard Matplotlib tick labels, titles and legend groups. Geometry is
 * computed on detached XML. Axes, tick marks, data paths and clip paths stay intact. */
interface WindowBox { x: number; y: number; w: number; h: number }
interface Bounds { left: number; right: number; top: number; bottom: number }
interface Run extends Bounds {
  el: SVGTextElement
  em: number
  x: number
  y: number
}

const number = (el: Element, name: string) => parseFloat(el.getAttribute(name) || '0')
function viewport(root: SVGSVGElement): WindowBox | undefined {
  const [x,y,w,h] = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  if ([x,y,w,h].every(Number.isFinite) && w > 0 && h > 0) return { x, y, w, h }
}
function setViewport(root: SVGSVGElement, box: WindowBox) {
  root.setAttribute('viewBox', [box.x, box.y, box.w, box.h].join(' '))
}

const extents = (runs: Bounds[]) => ({
  left: Math.min(...runs.map(r => r.left)), top: Math.min(...runs.map(r => r.top)),
  right: Math.max(...runs.map(r => r.right)), bottom: Math.max(...runs.map(r => r.bottom)),
})

let ctx: CanvasRenderingContext2D | null
function bounds(el: SVGTextElement, em: number) {
  ctx ??= document.createElement('canvas').getContext('2d')
  if (!ctx) return
  ctx.font = (el.style.fontStyle || 'normal') + ' ' + (el.style.fontWeight || 'normal') +
    ' 200px ' + (el.style.fontFamily || 'sans-serif')
  const m = ctx.measureText(el.textContent ?? '')
  const anchor = el.style.textAnchor || el.getAttribute('text-anchor')
  const offset = anchor === 'middle' ? m.width / 2 : anchor === 'end' ? m.width : 0
  return {
    left: (-m.actualBoundingBoxLeft - offset) * em / 200,
    right: (m.actualBoundingBoxRight - offset) * em / 200,
    top: -m.actualBoundingBoxAscent * em / 200, bottom: m.actualBoundingBoxDescent * em / 200,
  }
}

function run(el: SVGTextElement): Run | undefined {
  if (el.childElementCount || !el.textContent?.trim() || el.style.transform ||
    el.parentElement?.closest('[transform]') || !el.hasAttribute('x') || !el.hasAttribute('y')) return
  const x = number(el, 'x')
  const y = number(el, 'y')
  const em = parseFloat(el.style.fontSize)
  if (![x,y,em].every(Number.isFinite) || em <= 0) return
  const rect = bounds(el, em)
  if (!rect) return
  // A standard axis label only rotates around its own text anchor.
  const list = el.transform.baseVal
  let angle = 0
  if (list.numberOfItems) {
    const m = list.getItem(0).matrix
    if (list.numberOfItems > 1 || Math.abs(m.a*x + m.c*y + m.e - x) > 0.02 ||
      Math.abs(m.b*x + m.d*y + m.f - y) > 0.02 || Math.abs(Math.hypot(m.c, m.d) - 1) > 1e-5) return
    angle = Math.atan2(m.b, m.a)
  }
  const a = Math.cos(angle)
  const b = Math.sin(angle)
  const corners = [rect.left, rect.right].flatMap(u => [rect.top,rect.bottom].map(v =>
    ({ x: x + a * u - b * v, y: y + b * u + a * v })))
  return { el, em, x, y, left: Math.min(...corners.map(p => p.x)), right: Math.max(...corners.map(p => p.x)),
    top: Math.min(...corners.map(p => p.y)), bottom: Math.max(...corners.map(p => p.y)) }
}

function shift(r: Run, dx: number, dy: number) {
  if ((!dx && !dy) || !Number.isFinite(dx) || !Number.isFinite(dy)) return
  r.el.setAttribute('transform', 'translate(' + dx + ' ' + dy + ') ' + (r.el.getAttribute('transform') || ''))
  r.left += dx; r.right += dx; r.top += dy; r.bottom += dy
}

function alignAxis(axis: Element, runs: Run[]) {
  const horizontal = !!axis.querySelector('g[id^="xtick_"]')
  const selector = horizontal ? 'g[id^="xtick_"]' : 'g[id^="ytick_"]'
  const ticks = runs.filter(t => t.el.closest(selector))
  if (!ticks.length) return
  const em = ticks[0].em
  let down = 0
  let up = 0
  const below = new Set<Run>()
  const above = new Set<Run>()
  for (const t of ticks) {
    const marker = t.el.closest(selector)?.querySelector('use[x][y]')
    if (!marker) continue
    const y = number(marker, 'y')
    if (!Number.isFinite(y)) continue
    if (horizontal) {
      const gap = Math.max(4.2, em * 0.38)
      if (t.y > y) { below.add(t); down = Math.max(down, y + gap - t.top) }
      else { above.add(t); up = Math.min(up, y - gap - t.bottom) }
    } else if (Math.abs(t.y - y) < em * 1.5) {
      // Moving a tick label perpendicular to its text baseline must not
      // separate its vertical centre from the actual tick it describes.
      shift(t, 0, y - (t.top + t.bottom) / 2)
    }
  }
  for (const t of below) shift(t, 0, down)
  for (const t of above) shift(t, 0, up)
  const box = extents(ticks)
  const titles = runs.filter(t => !t.el.closest(selector))
  if (titles.length !== 1) return
  const title = titles[0]
  const margin = 0.32 * em
  if (horizontal) {
    if (title.y > ticks[0].y) shift(title, 0, Math.max(0, box.bottom + margin - title.top))
    else shift(title, 0, Math.min(0, box.top - margin - title.bottom))
  } else {
    if (title.x < ticks[0].x) shift(title, Math.min(0, box.left - margin - title.right), 0)
    else shift(title, Math.max(0, box.right + margin - title.left), 0)
  }
}

/** Expand complete legends about the closest corner so that the frame and
 * symbols cannot be left behind when label spacing changes. */
function alignLegend(legend: Element, texts: Run[], original: Map<SVGTextElement, number>, view: WindowBox) {
  if (!texts.length || legend.hasAttribute('transform') || legend.querySelectorAll('text').length !== texts.length) return
  const size = original.get(texts[0].el)
  if (!size || texts.some(t => !original.get(t.el))) return
  const k = Math.min(4, Math.max(1, texts[0].em / size))
  if (k <= 1.01) return
  const box = extents(texts)
  const top = Math.min(...texts.map(t => t.y)) - 0.85 * size
  const bottom = Math.max(...texts.map(t => t.y)) + size * 0.22
  const right = Math.max(...texts.map(t => t.x + (t.right - t.x) / k))
  const x = (right + box.left) / 2 > view.x + view.w / 2 ? right : box.left - 2.8 * size
  const y = (top + bottom) / 2 < view.y + view.h / 2 ? top : bottom
  legend.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + k + ') translate(' + (-x) + ' ' + (-y) + ')')
  for (const t of texts) {
    t.el.style.setProperty('font-size', t.em / k + 'px', 'important')
    t.left += (t.x - x) * (k - 1); t.right += (t.x - x) * (k - 1)
    t.top += (t.y - y) * (k - 1); t.bottom += (t.y - y) * (k - 1)
  }
}

export function layoutPlot(root: SVGSVGElement, typeset: () => void) {
  const view = viewport(root)
  const axes = Array.from(root.querySelectorAll('g[id^="matplotlib.axis_"]'))
  if (!view || !axes.length) { typeset(); return }
  const all = Array.from(root.querySelectorAll<SVGTextElement>('text'))
  const legends = Array.from(root.querySelectorAll('g[id^="legend_"]'))
  const original = new Map(all.map(el => [el, parseFloat(el.style.fontSize)]))
  const transforms = new Map([...all, ...legends].map(el => [el, el.getAttribute('transform')]))
  let current = view.w
  // Enlarging a viewBox also changes text scale. Re-solve against the new viewBox
  // at each pass, retaining the requested physical font size even at the cap.
  for (let step = 0; step < 7; step++) {
    if (step) for (const [el, value] of transforms) {
      if (value === null) el.removeAttribute('transform')
      else el.setAttribute('transform', value)
    }
    typeset()
    const runs = all.map(run).filter((r): r is Run => !!r)
    if (!runs.length || runs.length > 2000) return
    for (const axis of axes) alignAxis(axis, runs.filter(t => axis.contains(t.el)))
    for (const legend of legends) alignLegend(legend, runs.filter(t => legend.contains(t.el)), original, view)
    const box = extents(runs)
    const pad = runs[0].em * 0.19
    const left = Math.min(view.x, box.left - pad)
    const top = Math.min(view.y, box.top - pad)
    const right = Math.max(view.x + view.w, box.right + pad)
    const bottom = Math.max(view.y + view.h, box.bottom + pad)
    const factor = Math.min(1.8, Math.max((right - left) / view.w, (bottom - top) / view.h))
    const w = view.w * factor
    const h = view.h * factor
    if (Math.abs(w - current) < view.w * 0.0001 || step === 6) return
    setViewport(root, { x: (right + left - w) / 2, y: (top + bottom - h) / 2, w, h })
    current = w
  }
}
