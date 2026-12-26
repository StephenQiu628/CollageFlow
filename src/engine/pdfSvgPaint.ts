import { inherited, property } from './pdfText.ts'

const unsupported = (what: string) =>
  new Error('无法准确转换 SVG 的' + what + '。请简化该效果，或改用 SVG / TIFF。')
const servers = new Set(['linearGradient', 'radialGradient', 'pattern'])
const auxiliary = new Set([...servers, 'defs', 'desc', 'title', 'marker', 'clipPath', 'symbol', 'mask'])
const reference = /^url\(\s*["']?#([^"'\s)]+)["']?\s*\)$/i

function set(el: SVGElement, key: string, value: string) {
  // svg2pdf checks CSS first. Keep one unambiguous value in its input syntax.
  el.style.removeProperty(key)
  if (value) el.setAttribute(key, value)
  else el.removeAttribute(key)
}

function fraction(value: string) {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%)?$/i.exec(value.trim())
  if (!match || !Number.isFinite(+match[1])) throw unsupported('透明度或渐变位置')
  return Math.min(1, Math.max(0, +match[1] / (match[2] ? 100 : 1)))
}

type Color = { rgb: string; alpha: number }

function hex(value: string): Color | undefined {
  if (!/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) return
  const s = value.length <= 5 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1)
  return { rgb: '#' + s.slice(0, 6), alpha: s.length === 8 ? parseInt(s.slice(6), 16) / 255 : 1 }
}

/** Use the browser's own sRGB parser for HSL, RGB with spaces, percentages
 * and named colors. Reading fillStyle avoids premultiplied pixel round-off.
 * No input elements, stylesheets or URLs are installed in the live page. */
function colors() {
  const cache = new Map<string, Color>()
  let ctx: CanvasRenderingContext2D | null | undefined
  return (value: string) => {
    const known = cache.get(value)
    if (known) return known
    let color = hex(value)
    if (!color) {
      if (!/^(?:[a-z]+|(?:rgb|hsl)a?\([+\-.,/%\d\sa-z]*\))$/i.test(value) || !CSS.supports('color', value)) {
        throw unsupported('颜色「' + value.slice(0, 32) + '」')
      }
      ctx ??= document.createElement('canvas').getContext('2d')
      if (!ctx) throw unsupported('颜色')
      ctx.fillStyle = '#010203'
      ctx.fillStyle = value
      if (ctx.fillStyle === '#010203') {
        ctx.fillStyle = '#040506'
        ctx.fillStyle = value
        if (ctx.fillStyle === '#040506') throw unsupported('颜色')
      }
      const normalized = ctx.fillStyle
      color = hex(normalized)
      if (!color) {
        const m = /^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/.exec(normalized)
        if (!m) throw unsupported('颜色')
        color = { rgb: '#' + m.slice(1, 4).map(c => (+c).toString(16).padStart(2, '0')).join(''),
          alpha: m[4] ? fraction(m[4]) : 1 }
      }
    }
    cache.set(value, color)
    return color
  }
}

function css({ rgb, alpha }: Color) {
  if (alpha === 1) return rgb
  const channels = [1, 3, 5].map(i => parseInt(rgb.slice(i, i + 2), 16))
  return 'rgba(' + [...channels, alpha].join(',') + ')'
}

/** jsPDF emits a single alpha for a shading and interpolates neighboring
 * stops. Refuse effects that would turn a scale into misleading colors. */
function gradient(node: SVGElement, color: ReturnType<typeof colors>) {
  const spread = node.getAttribute('spreadMethod')
  if (spread && spread !== 'pad') throw unsupported('重复或反射渐变')
  if (node.hasAttribute('fr') && parseFloat(node.getAttribute('fr')!) !== 0) throw unsupported('渐变内半径')
  if (inherited(node, 'color-interpolation').toLowerCase() === 'linearrgb') throw unsupported('线性色彩插值')
  let alpha: number | undefined
  let previous = -1, previousColor = ''
  for (const stop of node.querySelectorAll<SVGElement>('stop')) {
    const offset = fraction(stop.getAttribute('offset') || '0')
    const value = property(stop, 'stop-color').trim()
    const current = value.toLowerCase() === 'currentcolor' ? inherited(stop, 'color') : value
    const paint = color(current || 'black')
    const opacity = paint.alpha * fraction(property(stop, 'stop-opacity') || '1')
    if (alpha !== undefined && Math.abs(alpha - opacity) > 1e-6) throw unsupported('渐变透明度变化')
    if (offset < previous || (offset > 0 && offset < 1 && offset === previous && paint.rgb !== previousColor)) {
      throw unsupported('突变色标')
    }
    alpha = opacity
    previous = offset
    previousColor = paint.rgb
    set(stop, 'stop-color', paint.rgb)
    set(stop, 'stop-opacity', String(opacity))
    stop.setAttribute('offset', String(offset))
  }
  return alpha ?? 0
}

function groupOpacity(el: SVGElement, opacity: number, linked: Set<string>) {
  // A PDF opacity on every child is not a transparency group. Only a
  // single layer can safely be flattened to one combined alpha.
  if (opacity === 1) return
  if (!opacity) {
    set(el, 'display', 'none')
    return
  }
  const layers = [...el.children].filter(child => !auxiliary.has(child.localName) && property(child, 'display') !== 'none')
  if (layers.length > 1) throw unsupported('多对象组透明度')
  if (!layers.length) return
  const child = layers[0] as SVGElement
  const own = property(child, 'opacity')
  // Never change a shared definition for the sake of just this placement.
  if (child.id && linked.has('#' + child.id)) {
    if (own || child.children.length) throw unsupported('嵌套组透明度')
    return
  }
  set(child, 'opacity', String(opacity * fraction(own || '1')))
  set(el, 'opacity', '')
}

/** Called after local gradient references are resolved on the sanitized
 * copy. The source file and standalone SVG export retain their own styles. */
export function prepareSvgPaint(root: SVGSVGElement) {
  const color = colors()
  const paints = new Map<string, SVGElement>()
  const alphas = new Map<SVGElement, number>()
  const linked = new Set([...root.querySelectorAll('use')].map(el => el.href.baseVal))
  for (const node of root.querySelectorAll<SVGElement>('pattern,linearGradient,radialGradient')) {
    if (node.id) paints.set(node.id, node)
  }
  for (const el of [root, ...root.querySelectorAll<SVGElement>('*')]) {
    const order = property(el, 'paint-order').trim()
    if (order && !/^(?:normal|fill(?:\s+stroke(?:\s+markers)?)?)$/i.test(order)) throw unsupported('填充和描边顺序')
    const blend = property(el, 'mix-blend-mode')
    if (blend && blend !== 'normal') throw unsupported('图层混合模式')
    const effect = property(el, 'vector-effect')
    if (effect && effect !== 'none') throw unsupported('固定线宽效果')
    for (const key of ['opacity', 'fill-opacity', 'stroke-opacity']) {
      const value = property(el, key)
      if (!value) continue
      if (value === 'inherit' && key !== 'opacity') { set(el, key, ''); continue }
      const opacity = fraction(value)
      set(el, key, String(opacity))
      if (key === 'opacity' && (el.localName === 'g' || el.localName === 'svg')) groupOpacity(el, opacity, linked)
    }
    for (const key of ['color', 'fill', 'stroke']) {
      const value = property(el, key).trim()
      if (!value) continue
      if (/^(inherit|unset)$/i.test(value)) { set(el, key, ''); continue }
      if (/^(?:none|currentcolor|context-fill|context-stroke)$/i.test(value)) continue
      const ref = reference.exec(value)
      if (ref) {
        if (key === 'stroke') throw unsupported('渐变或图案描边')
        const target = paints.get(ref[1])
        if (!target) throw unsupported('填色引用')
        if (target.localName === 'pattern') continue
        const alpha = alphas.get(target) ?? gradient(target, color)
        alphas.set(target, alpha)
        if (!alpha) set(el, key, 'none')
        else if (alpha < 1 && (fraction(inherited(el, 'fill-opacity') || '1') < 1 ||
          fraction(inherited(el, 'opacity') || '1') < 1)) throw unsupported('渐变叠加透明度')
      } else {
        set(el, key, css(color(value)))
      }
    }
    if (el.localName === 'text' && reference.test(inherited(el, 'fill'))) throw unsupported('文字渐变或图案')
  }
}
