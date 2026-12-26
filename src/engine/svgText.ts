import type { CollageDocument, Inset, PhotoAsset, PhotoTile, Settings, SvgText } from '../types/collage.ts'
import { DEFAULT_PRINT, ptToUnits } from './print.ts'
import { layoutPlot } from './plotSpacing.ts'
import { addMargin, offsetText } from './svgAdjust.ts'
import { mainSize, originalLabels, setLabelSize } from './svgTypography.ts'

export const defaultSvgText: SvgText = { enabled: false, sizePt: 8, font: 'original' }
export const svgMime = 'image/svg+xml'
const svgNamespace = 'http://www.w3.org/2000/svg'

export function isSvgFile(blob: Blob) {
  return blob.type.toLowerCase().split(';')[0] === svgMime ||
    (typeof File !== 'undefined' && blob instanceof File && /\.svg$/i.test(blob.name))
}

/** Size in CSS pixels of the original image before its outer viewport transform.
 * displayWidth includes crop zoom, before the editor's optional quarter-turn. */
export function svgStyle(asset: PhotoAsset, tile: PhotoTile, displayWidth: number, settings: Settings, inset?: Inset) {
  const style = settings.svgText
  const independent = !!inset?.assetId
  if (!style?.enabled || !asset.svg?.texts || (independent ? inset.keepSvgText : tile.keepSvgText)) return
  const target = ptToUnits(style.sizePt, (settings.print ?? DEFAULT_PRINT).widthMm, settings.canvasWidth)
  const fontPx = target * asset.naturalWidth / displayWidth
  const adjust = !independent && asset.id === tile.assetId ? tile.svgAdjust : undefined
  // A linked close-up shares the main image's typography while computing
  // the viewport and axis positions. Only then compensate for magnification.
  const textZoom = inset && !independent && !inset.keepSvgText ? inset.zoom : 1
  return { fontPx, font: style.font, mode: style.mode, spacing: style.spacing !== false, adjust, textZoom }
}
type SvgStyle = ReturnType<typeof svgStyle>

/** Opt-in automatically for the first editable upload; respect an explicit off switch. */
export function withImportedText(doc: CollageDocument, incoming: PhotoAsset[]) {
  if (doc.settings.svgText || !incoming.some(a => a.svg?.texts)) return doc
  return { ...doc, settings: { ...doc.settings,
    svgText: { ...defaultSvgText, enabled: true },
    print: doc.settings.print ?? { ...DEFAULT_PRINT },
  } }
}

type Matrix = { a: number; b: number; c: number; d: number }
export function compose(a: Matrix, b: Matrix): Matrix {
  return { a: a.a * b.a + a.c * b.b, b: a.b * b.a + a.d * b.b,
    c: a.a * b.c + a.c * b.d, d: a.b * b.c + a.d * b.d }
}
const diagonal = (x = 1, y = x) => ({ a: x, b: 0, c: 0, d: y })
export function viewScale(width: number, height: number, vw: number, vh: number, preserve: string) {
  if (vw <= 0 || vh <= 0 || width <= 0 || height <= 0) return diagonal()
  const sx = width / vw
  const sy = height / vh
  if (/\bnone\b/.test(preserve)) return diagonal(sx, sy)
  return diagonal(/\bslice\b/.test(preserve) ? Math.max(sx, sy) : Math.min(sx, sy))
}

function viewBox(root: SVGSVGElement) {
  const [,, w, h] = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  return (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) ? { w, h } : undefined
}

function parse(text: string) {
  // Keep external art in an inert XML document. Never mount its nodes, execute
  // scripts, or put author CSS in the application's own document.
  const xml = new DOMParser().parseFromString(text, svgMime)
  const root = xml.documentElement as unknown as SVGSVGElement
  if (root.namespaceURI !== svgNamespace || root.localName !== 'svg' || xml.querySelector('parsererror')) {
    throw new Error('无法解析 SVG，请检查文件或重新导出')
  }
  return root
}

const relative = (v: string | null) => !v || /%$/.test(v.trim()) || v === 'auto'
function explicitViewport(root: SVGSVGElement, placed?: PhotoAsset) {
  const box = viewBox(root)
  if (!box) return
  const w = root.getAttribute('width')
  const h = root.getAttribute('height')
  // A viewBox-only plot must not silently inherit the browser's 300 × 150 fallback.
  if (relative(w) && relative(h)) {
    const scale = Math.min(1, 8192 / Math.max(box.w, box.h))
    // An older stored project may use the browser's fallback viewport.
    // Recreate the viewport used for its frames, also when typesetting.
    root.setAttribute('width', String(placed?.naturalWidth ?? box.w * scale))
    root.setAttribute('height', String(placed?.naturalHeight ?? box.h * scale))
  }
}

function asBlob(root: SVGSVGElement) {
  return new Blob([new XMLSerializer().serializeToString(root)], { type: svgMime })
}

function inspect(root: SVGSVGElement): NonNullable<PhotoAsset['svg']> {
  const texts = Array.from(root.querySelectorAll('text')).filter(t => t.textContent?.trim())
  return {
    texts: texts.length,
    plot: !!root.querySelector('g[id^="matplotlib.axis_"]'),
    embedded: !!root.querySelector('image,foreignObject'),
    complex: !!root.querySelector('svg, textPath, text[textLength], tspan[textLength], symbol text, defs text, use > text') ||
      Array.from(root.querySelectorAll('style')).some(s => /\btransform\s*:/.test(s.textContent ?? '')),
  }
}

function localMatrix(el: SVGGraphicsElement) {
  const css = el.style?.transform
  if (css === 'none') return diagonal()
  if (css) {
    try { return new DOMMatrix(css) } catch { /* fall through to presentation attribute */ }
  }
  const list = el.transform?.baseVal
  let result = diagonal()
  if (list) for (let i = 0; i < list.numberOfItems; i++) result = compose(result, list.getItem(i).matrix)
  return result
}

function textScale(root: SVGSVGElement, w: number, h: number) {
  // Cache ancestor transforms within this detached copy, never between placements.
  const matrices = new WeakMap<Element, Matrix>()
  function matrix(el: Element): Matrix {
    const cached = matrices.get(el)
    if (cached) return cached
    const parent = el.parentElement
    let transform = compose(parent ? matrix(parent) : diagonal(), localMatrix(el as SVGGraphicsElement))
    if (el.namespaceURI === svgNamespace && el.localName === 'svg') {
      const svg = el as SVGSVGElement
      const box = viewBox(svg)
      if (box) {
        const width = el === root ? w : parseFloat(el.getAttribute('width') ?? '') || box.w
        const height = el === root ? h : parseFloat(el.getAttribute('height') ?? '') || box.h
        transform = compose(transform, viewScale(width, height, box.w, box.h, el.getAttribute('preserveAspectRatio') ?? ''))
      }
    }
    matrices.set(el, transform)
    return transform
  }
  return (el: SVGTextElement) => {
    const m = matrix(el)
    return Math.hypot(m.c, m.d)
  }
}

export async function svgInput(file: Blob) {
  const root = parse(await file.text())
  explicitViewport(root)
  return { file: asBlob(root), info: inspect(root) }
}

/** Each instance is typeset for its own placed width. The original Blob never changes. */
export function buildSvg(source: string, asset: PhotoAsset, style: SvgStyle, locate = false) {
  const root = parse(source)
  explicitViewport(root, asset)
  if (style) {
    addMargin(root, asset, style.adjust?.margin ?? 0)
    const labels = originalLabels(root)
    const scale = () => textScale(root, asset.naturalWidth, asset.naturalHeight)
    const initial = scale()
    const sizes = labels.map(label => label.size * initial(label.el))
    const base = style.mode === 'relative' ? mainSize(sizes) : 1
    const set = (zoom = 1) => {
      const current = scale()
      labels.forEach((label, index) => {
        const ratio = style.mode === 'relative' ? sizes[index] / base : 1
        const size = style.fontPx * ratio / (current(label.el) * zoom)
        if (size > 0 && Number.isFinite(size)) setLabelSize(label, size, style.mode === 'flat', style.font)
      })
    }
    if (style.spacing) layoutPlot(root, set, new Map(labels.map(t => [t.el, t.size])))
    else set()
    if (style.textZoom > 1) set(style.textZoom)
  }
  const targets = offsetText(root, asset, style?.adjust?.offsets ?? {}, locate)
  return { file: asBlob(root), targets }
}

export async function svgPlacement(file: Blob, asset: PhotoAsset, style: SvgStyle) {
  return buildSvg(await file.text(), asset, style).file
}
