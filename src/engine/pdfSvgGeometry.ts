import { property } from './pdfText.ts'
import { prepareSvgPaint } from './pdfSvgPaint.ts'
import { MAX_EDGE, MAX_PIXELS } from './exportPlan.ts'

const xlink = 'http://www.w3.org/1999/xlink'
const units: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 }
const coords: Record<string, string> = {
  rect: 'x y width height rx ry', image: 'x y width height', svg: 'x y width height', use: 'x y width height',
  circle: 'cx cy r', ellipse: 'cx cy rx ry', line: 'x1 y1 x2 y2',
  text: 'x y dx dy textLength', tspan: 'x y dx dy textLength',
  linearGradient: 'x1 y1 x2 y2', radialGradient: 'cx cy r fx fy fr',
}
type Size = { width: number; height: number }
type Picture = Size & { url: string }
const unsupported = (item: string) => new Error('无法准确转换 SVG 的' + item + '。请在源图中明确设置尺寸和位置，或改用 SVG / TIFF。')

function attribute(el: SVGElement, key: string, n: number) {
  if (!Number.isFinite(n)) throw unsupported('尺寸')
  el.style.removeProperty(key)
  el.setAttribute(key, String(n))
}

// svg2pdf only reads stops directly on the gradient. Resolve local paint
// templates before changing any percentages, since a child may change units.
function gradientTemplates(root: SVGSVGElement) {
  const all = [...root.querySelectorAll<SVGElement>('linearGradient,radialGradient')]
  const ids = new Map(all.map(node => [node.id, node]))
  const link = (el: Element) => el.getAttributeNS(xlink, 'href') ?? el.getAttribute('href')
  for (const node of all) {
    const seen = new Set([node])
    for (let ref = link(node); ref;) {
      const parent = ids.get(ref.slice(1))
      if (!ref.startsWith('#') || !parent || seen.has(parent)) throw unsupported('渐变引用')
      seen.add(parent)
      const attrs = ['gradientUnits', 'gradientTransform', 'spreadMethod']
      if (node.localName === parent.localName) attrs.push(...coords[node.localName].split(' '))
      for (const key of attrs) {
        if (!node.hasAttribute(key) && parent.hasAttribute(key)) node.setAttribute(key, parent.getAttribute(key)!)
      }
      if (!node.querySelector('stop')) {
        for (const stop of parent.querySelectorAll('stop')) {
          const copy = stop.cloneNode(true) as Element
          copy.removeAttribute('id')
          node.append(copy)
        }
      }
      ref = link(parent)
    }
    node.removeAttributeNS(xlink, 'href')
    node.removeAttribute('href')
  }
}

function lengths(el: SVGElement, viewport?: Size) {
  let fields = coords[el.localName]
  if (el.localName === 'linearGradient' || el.localName === 'radialGradient') {
    if (el.getAttribute('gradientUnits') !== 'userSpaceOnUse') viewport = { width: 1, height: 1 }
    else if (el.localName === 'linearGradient') {
      if (!el.hasAttribute('x2')) el.setAttribute('x2', '100%')
    } else {
      for (const name of ['cx', 'cy', 'r']) if (!el.hasAttribute(name)) el.setAttribute(name, '50%')
    }
  }
  const stroke = property(el, 'stroke-width')
  if (stroke === 'inherit') {
    el.style.removeProperty('stroke-width')
    el.removeAttribute('stroke-width')
  } else if (stroke) fields = fields ? fields + ' stroke-width' : 'stroke-width'
  if (!fields) return
  const text = el.localName === 'text' || el.localName === 'tspan'
  for (const key of fields.split(' ')) {
    const value = property(el, key).trim()
    if (!value || value === 'auto') continue
    // Leave relative font sizes, em-based script offsets and lists of glyph
    // positions to the text layout pass. Gradient stops and markers are separate.
    if (text && key !== 'stroke-width' && !value.includes('%')) continue
    const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|px|pt|pc|in|cm|mm|q)?$/i.exec(value)
    if (!match) throw unsupported(el.localName + ' 尺寸「' + value.slice(0, 24) + '」')
    const unit = match[2]?.toLowerCase() ?? 'px'
    let factor = units[unit]
    if (unit === '%') {
      if (!viewport) throw unsupported('相对尺寸')
      const { width, height } = viewport
      const basis = key === 'r' || key === 'fr' || key === 'stroke-width' ? Math.hypot(width, height) / Math.SQRT2 :
        /^(?:y[12]?|cy|ry|dy|fy|height)$/.test(key) ? height : width
      factor = basis / 100
    }
    attribute(el, key, Number(match[1]) * factor)
  }
}

function transform(el: SVGElement) {
  const css = el.style.transform
  const origin = property(el, 'transform-origin').trim()
  if (origin && (css || el.hasAttribute('transform')) &&
    !origin.split(/\s+/).every(s => /^0(?:px|%)?$/.test(s))) throw unsupported('变换原点')
  if (!css) return // Native SVG transforms, including the Matplotlib axis flip.
  if (css === 'none') {
    el.style.removeProperty('transform')
    el.removeAttribute('transform')
    return
  }
  try {
    const m = new DOMMatrix(css)
    const values = [m.a, m.b, m.c, m.d, m.e, m.f]
    if (el.localName !== 'svg' && m.is2D && values.every(Number.isFinite)) {
      el.style.removeProperty('transform')
      el.setAttribute('transform', 'matrix(' + values.join(' ') + ')')
      return
    }
  } catch { /* Relative, 3D or unsupported CSS transforms cannot be flattened. */ }
  throw unsupported('CSS 变换')
}

async function decode(href: string): Promise<Picture> {
  // Never pass an unchecked URI to a browser image decoder. includePlot has
  // already validated the still-image header and removed external references.
  const match = /^data:image\/(png|jpeg|webp);base64,/i.exec(href)
  if (!match) throw unsupported('外部图片')
  const mime = match[1].toLowerCase()
  const data = href.slice(match[0].length).replace(/\s/g, '')
  const url = 'data:image/' + mime + ';base64,' + data
  const image = new Image()
  image.src = url
  try {
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) throw unsupported('图片尺寸')
    // jsPDF's WebP path converts to JPEG and discards alpha. For files with
    // orientation metadata, preserve the browser's actual decoded orientation.
    if (mime !== 'webp' && !atob(data).includes(mime === 'jpeg' ? 'Exif\x00\x00' : 'eXIf')) {
      return { width, height, url }
    }
    const canvas = document.createElement('canvas')
    try {
      if (Math.max(width, height) > MAX_EDGE || width * height > MAX_PIXELS) throw unsupported('图片尺寸')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw unsupported('图片尺寸')
      ctx.drawImage(image, 0, 0)
      const png = canvas.toDataURL('image/png')
      if (!png.startsWith('data:image/png;base64,')) throw unsupported('图片数据')
      return { width, height, url: png }
    } finally {
      canvas.width = canvas.height = 0
    }
  } catch {
    throw new Error('SVG 内嵌图片无法完整解码，请将原图中的照片另存为静态 PNG 后重新嵌入。')
  } finally {
    image.removeAttribute('src')
  }
}

/** Resolve viewport-dependent geometry before svg2pdf parses "100%" as 100
 * units or silently drops an image whose size is intrinsic. The input stays
 * detached, and the source SVG and SVG export are never changed. */
export async function prepareSvgGeometry(root: SVGSVGElement) {
  gradientTemplates(root)
  prepareSvgPaint(root)
  const images = new Map<string, Picture>()
  async function visit(el: SVGElement, viewport?: Size) {
    transform(el)
    lengths(el, viewport)
    const tag = el.localName
    if (tag === 'image' || tag === 'svg') {
      const dimension = (key: string) => {
        const value = property(el, key)
        return !value || value === 'auto' ? undefined : Number(value)
      }
      const w = dimension('width'), h = dimension('height')
      if (tag === 'image') {
        const url = el.getAttributeNS(xlink, 'href') ?? el.getAttribute('href') ?? ''
        const image = images.get(url) ?? await decode(url)
        images.set(url, image)
        if (w && h && /\bslice\b/.test(el.getAttribute('preserveAspectRatio') ?? '') &&
          Math.abs(w / h - image.width / image.height) > 1e-8 && property(el, 'overflow') !== 'visible') {
          throw unsupported('内嵌图片裁切方式（slice）')
        }
        attribute(el, 'width', w ?? (h ?? image.height) * image.width / image.height)
        attribute(el, 'height', h ?? (w ?? image.width) * image.height / image.width)
        el.removeAttribute('href')
        el.setAttributeNS(xlink, 'xlink:href', image.url)
      } else {
        const width = w ?? viewport?.width, height = h ?? viewport?.height
        if (width === undefined || height === undefined) throw unsupported('视口尺寸')
        attribute(el, 'width', width)
        attribute(el, 'height', height)
        viewport = { width, height }
        // SvgBook may scale very large inputs to fit the PDF page limit.
        if (el === root && !el.hasAttribute('viewBox')) el.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
      }
    } else if (['marker', 'symbol', 'pattern'].includes(tag) ||
      (tag === 'clipPath' && el.getAttribute('clipPathUnits') === 'objectBoundingBox')) viewport = undefined
    const box = el.getAttribute('viewBox')
    if (box) {
      const [, , width, height] = box.trim().split(/[\s,]+/).map(Number)
      if (!(width > 0 && height > 0)) throw unsupported('viewBox')
      viewport = { width, height }
    }
    for (const child of el.children) await visit(child as SVGElement, viewport)
  }
  await visit(root)
}
