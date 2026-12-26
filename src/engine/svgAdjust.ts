import type { SvgAdjust } from '../types/collage.ts'
import { compoundBoxes } from './svgTypography.ts'

export interface TextTarget {
  id: string
  title: string
  x: number
  y: number
  width: number
  height: number
  outside: boolean
}
type Size = { naturalWidth: number; naturalHeight: number }
type View = { x: number; y: number; width: number; height: number }
export const emptyAdjust: SvgAdjust = { margin: 0, offsets: {} }

function windowFor(root: SVGSVGElement, size: Size): View {
  const [x,y,width,height] = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number)
  if ([x,y,width,height].every(Number.isFinite) && width > 0 && height > 0) return { x,y,width,height }
  return { x: 0, y: 0, width: size.naturalWidth, height: size.naturalHeight }
}

export function addMargin(root: SVGSVGElement, size: Size, margin: number) {
  if (!margin) return
  const view = windowFor(root, size)
  const w = view.width / (1 - 2 * margin / 100)
  const h = view.height / (1 - 2 * margin / 100)
  root.setAttribute('viewBox', [view.x + (view.width - w) / 2, view.y + (view.height - h) / 2, w, h].join(' '))
}

function outer(root: SVGSVGElement, size: Size) {
  const v = windowFor(root, size)
  const sx = size.naturalWidth / v.width
  const sy = size.naturalHeight / v.height
  const align = root.getAttribute('preserveAspectRatio') || 'xMidYMid meet'
  if (/\bnone\b/.test(align)) return new DOMMatrix().scale(sx, sy).translate(-v.x, -v.y)
  const k = /\bslice\b/.test(align) ? Math.max(sx,sy) : Math.min(sx,sy)
  const x = (size.naturalWidth - k * v.width) * (/xMin/.test(align) ? 0 : /xMax/.test(align) ? 1 : 0.5)
  const y = (size.naturalHeight - k * v.height) * (/YMin/.test(align) ? 0 : /YMax/.test(align) ? 1 : 0.5)
  return new DOMMatrix().translate(x,y).scale(k).translate(-v.x,-v.y)
}

function local(el: SVGGraphicsElement) {
  if (el.style?.transform && el.style.transform !== 'none') {
    try { return new DOMMatrix(el.style.transform) } catch { /* use the attribute below */ }
  }
  const list = el.transform?.baseVal
  const m = new DOMMatrix()
  if (list) for (let i = 0; i < list.numberOfItems; i++) m.multiplySelf(list.getItem(i).matrix)
  return m
}

let context: CanvasRenderingContext2D | null
function extent(el: SVGTextElement, m: DOMMatrix, size: Size, id: string, box?: DOMRect): TextTarget | undefined {
  const title = el.textContent?.trim()
  if (!title || el.closest('defs,symbol,clipPath,mask,pattern,[display="none"],[visibility="hidden"]') ||
      el.style.display === 'none' || el.style.visibility === 'hidden') return
  context ??= document.createElement('canvas').getContext('2d')
  if (!context) return
  const t = el.querySelector('tspan')
  const x = parseFloat(el.getAttribute('x') ?? t?.getAttribute('x') ?? '0')
  const y = parseFloat(el.getAttribute('y') ?? t?.getAttribute('y') ?? '0')
  const em = parseFloat(el.style.fontSize)
  if (![x,y,em].every(Number.isFinite) || em <= 0) return
  const inherited = (key: string) => {
    let n: SVGElement | null = el
    while (n) {
      const val = n.style?.getPropertyValue(key) || n.getAttribute(key)
      if (val) return val
      n = n.parentElement as SVGElement | null
    }
    return ''
  }
  context.font = (inherited('font-style') || 'normal') + ' ' + (inherited('font-weight') || 'normal') +
    ' 200px ' + (inherited('font-family') || 'sans-serif')
  const measure = context.measureText(title)
  const width = measure.width / 200 * em
  const anchor = inherited('text-anchor')
  const left = x - (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0)
  const baseline = inherited('dominant-baseline')
  const ascent = Math.max(measure.actualBoundingBoxAscent / 200, 0.4)
  const descent = Math.max(measure.actualBoundingBoxDescent / 200, 0.04)
  const baseY = y + (['middle', 'central'].includes(baseline) ? (ascent - descent) / 2 :
    ['hanging', 'text-before-edge'].includes(baseline) ? ascent : 0) * em
  const horizontal = box ? [box.x, box.x + box.width] : [left, left + width]
  const vertical = box ? [box.y, box.y + box.height] : [baseY - em * ascent, baseY + em * descent]
  const corners = horizontal.flatMap(x => vertical.map(y => m.transformPoint({ x, y })))
  const xx = corners.map(p => p.x / size.naturalWidth)
  const yy = corners.map(p => p.y / size.naturalHeight)
  const x0 = Math.min(...xx), y0 = Math.min(...yy), x1 = Math.max(...xx), y1 = Math.max(...yy)
  if (![x0,y0,x1,y1].every(Number.isFinite)) return
  return { id, title, x: x0, y: y0, width: x1 - x0, height: y1 - y0,
    outside: x0 < -0.005 || y0 < -0.005 || x1 > 1.005 || y1 > 1.005 }
}

/** Apply translations only to text, in unrotated image coordinates. Visible data
 * paths are untouched. Hit boxes are advisory for exotic scripts and nested spans. */
export function offsetText(root: SVGSVGElement, size: Size, offsets: SvgAdjust['offsets'], locate = false) {
  const result: TextTarget[] = []
  if (!locate && !Object.keys(offsets).length) return result
  const cache = new Map<Element, DOMMatrix>([[root, outer(root, size)]])
  function at(node: Element): DOMMatrix {
    const hit = cache.get(node)
    if (hit) return hit
    const matrix = at(node.parentElement!).multiply(local(node as SVGGraphicsElement))
    cache.set(node, matrix)
    return matrix
  }
  const texts = root.querySelectorAll<SVGTextElement>('text')
  const boxes = locate ? compoundBoxes(root) : undefined
  texts.forEach((el, index) => {
    const id = String(index)
    const delta = offsets[id]
    if (!delta && !locate) return
    if (el.namespaceURI !== root.namespaceURI || !el.parentElement || el.ownerSVGElement !== root) return
    const p = at(el.parentElement)
    const det = p.a * p.d - p.b * p.c
    if (!Number.isFinite(det) || Math.abs(det) < 1e-14) return
    if (delta) {
      const dx = delta.x * size.naturalWidth
      const dy = delta.y * size.naturalHeight
      const x = (p.d * dx - p.c * dy) / det
      const y = (p.a * dy - p.b * dx) / det
      if (el.style.transform && el.style.transform !== 'none') {
        el.style.transform = 'translate(' + x + 'px, ' + y + 'px) ' + el.style.transform
      } else {
        el.setAttribute('transform', 'translate(' + x + ' ' + y + ') ' + (el.getAttribute('transform') ?? ''))
      }
    }
    if (locate) {
      const target = extent(el, p.multiply(local(el)), size, id, boxes?.get(el))
      if (target) result.push(target)
    }
  })
  return result
}
