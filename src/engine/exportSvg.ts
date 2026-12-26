import type { PhotoAsset, Settings } from '../types/collage.ts'
import { displayBlob, originalBlob } from '../storage/assetStore.ts'
import type { ExportPlan } from './exportPlan.ts'
import { insetStroke, type InsetBox, type InsetGeometry } from './insets.ts'
import { patterns, type AnnotationGeometry } from './annotationInk.ts'
import { svgMime, svgPlacement, svgStyle } from './svgText.ts'
import { DEFAULT_PRINT } from './print.ts'

const ns = 'http://www.w3.org/2000/svg'
const xlink = 'http://www.w3.org/1999/xlink'
type Attr = Record<string, string | number>
function add(parent: Element, tag: string, attrs: Attr = {}) {
  const el = parent.ownerDocument.createElementNS(ns, tag)
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value))
  parent.appendChild(el)
  return el
}
function rect(parent: Element, box: InsetBox, attr: Attr = {}) {
  return add(parent, 'rect', { x: box.x, y: box.y, width: box.width, height: box.height, ...attr })
}
function letters(parent: Element, text: string, x: number, y: number, size: number,
  style: { font: string; italic: boolean; bold: boolean; color: string }) {
  add(parent, 'text', {
    x, y, fill: style.color, 'font-size': size, 'font-family': style.font,
    'font-weight': style.bold ? 'bold' : 'normal', 'font-style': style.italic ? 'italic' : 'normal',
    'xml:space': 'preserve',
  }).textContent = text
}

const allowed = new Set(('svg g defs desc title path line rect circle ellipse polyline polygon text tspan textPath ' +
  'clipPath marker mask pattern symbol use image linearGradient radialGradient stop').split(' '))
const presentation = new Set(('fill fill-opacity fill-rule stroke stroke-opacity stroke-width stroke-linecap ' +
  'x y width height cx cy r rx ry d ' +
  'stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity color clip-path clip-rule ' +
  'mask stop-color stop-opacity marker marker-start marker-mid marker-end font font-size font-style font-family ' +
  'font-variant font-weight font-stretch letter-spacing word-spacing text-decoration text-anchor ' +
  'direction writing-mode alignment-baseline dominant-baseline baseline-shift white-space visibility display ' +
  'mix-blend-mode isolation color-interpolation ' +
  'paint-order vector-effect shape-rendering text-rendering image-rendering transform transform-origin overflow').split(' '))
const geometry = new Set(('x y x1 y1 x2 y2 cx cy r rx ry fx fy fr dx dy d points width height viewBox ' +
  'preserveAspectRatio lengthAdjust textLength startOffset rotate pathLength offset gradientUnits gradientTransform ' +
  'spreadMethod clipPathUnits maskUnits maskContentUnits markerUnits markerWidth markerHeight refX refY orient ' +
  'patternTransform patternUnits patternContentUnits').split(' '))

// A research figure must stay on the frame the author actually proofed.
// PNG and WebP may carry animation despite their ordinary still-image MIME types.
export function checkStill(data: Uint8Array, mime: string) {
  const bytes = new DataView(data.buffer, data.byteOffset, data.length)
  const fail = () => { throw new Error('无法确认为静态位图，请先另存为单帧 PNG 或 JPEG 再导出。') }
  if (data.length < 12) fail()
  if (mime === 'jpeg' && data[0] === 255 && data[1] === 216) return
  const png = mime === 'png' && bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a
  const webp = mime === 'webp' && bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250
  if (!png && !webp) fail()
  for (let i = png ? 8 : 12; i + 8 <= bytes.byteLength;) {
    const tag = bytes.getUint32(i + (png ? 4 : 0))
    const n = bytes.getUint32(i + (png ? 0 : 4), webp)
    if (i + 8 + n > data.length) fail()
    if (png ? tag === 0x6163544c : tag === 0x414e494d || tag === 0x414e4d46) fail() // acTL, ANIM, ANMF
    if (png ? tag === 0x49444154 : tag === 0x56503820 || tag === 0x5650384c) return // IDAT, VP8 or VP8L
    i += (png ? 12 : 8 + n % 2) + n
  }
  fail()
}

// Only copy static drawing elements to a new standalone document. Imported styles must
// not affect other panels. Resolve their rules on the detached input, then discard CSS.
function includePlot(dest: Element, source: string, prefix: string, asset: PhotoAsset) {
  const root = new DOMParser().parseFromString(source, svgMime).documentElement
  const unsupported = () => new Error(asset.name + ' 含动态内容、外部资源或不支持的 SVG 效果。请简化源图或改用 PNG / TIFF。')
  if (root.namespaceURI !== ns || root.localName !== 'svg') throw unsupported()
  const id = (s: string) => prefix + s
  function safe(value: string) {
    if (/[\\{}@]|\/\*|(?:var|image|attr|src|paint)\s*\(/i.test(value)) throw unsupported()
    const local = /^url\(\s*["']?#([^"'\s)]+)["']?\s*\)$/i.exec(value.trim())
    if (local && /^[\w.:-]+$/.test(local[1])) return 'url(#' + id(local[1]) + ')'
    if (/url\s*\(|(?:https?|file|data|javascript):/i.test(value)) throw unsupported()
    return value
  }
  for (const node of root.querySelectorAll('metadata')) node.remove()
  const rules = new Map<Element, { rank: number; style: CSSStyleDeclaration }[]>()
  for (const style of root.querySelectorAll('style')) {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(style.textContent ?? '')
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSStyleRule)) throw unsupported()
      for (const selector of rule.selectorText.split(',')) {
        // Flatten common exporter rules with specificity, source order and !important intact.
        if (!/^[\w\s.>#*+-]+$/.test(selector)) throw unsupported()
        const rank = (selector.match(/#/g)?.length ?? 0) * 1e6 +
          (selector.match(/\./g)?.length ?? 0) * 1e3 + (selector.match(/(?:^|[\s>+])[\w-]/g)?.length ?? 0)
        for (const el of [root, ...root.querySelectorAll(selector)]) {
          if (el === root && !root.matches(selector)) continue
          const current = rules.get(el) ?? []
          current.push({ rank, style: rule.style })
          rules.set(el, current)
        }
      }
    }
    style.remove()
  }
  function copy(from: Element, parent: Element) {
    if (from.namespaceURI !== ns || !allowed.has(from.localName)) throw unsupported()
    const to = add(parent, from.localName)
    for (const a of from.attributes) {
      const k = a.localName, v = a.value
      if (a.namespaceURI === 'http://www.w3.org/XML/1998/namespace' && k === 'space') {
        to.setAttributeNS(a.namespaceURI, 'xml:space', v)
      } else if (k === 'href' && (!a.namespaceURI || a.namespaceURI === xlink)) {
        if (/^#[\w.:-]+$/.test(v)) to.setAttributeNS(xlink, 'xlink:href', '#' + id(v.slice(1)))
        else if (from.localName === 'image' && /^data:image\/(png|jpeg|webp);base64,[\s\w+/=]+$/i.test(v)) {
          const binary = atob(v.slice(v.indexOf(',') + 1))
          checkStill(Uint8Array.from(binary, c => c.charCodeAt(0)), v.slice(11, v.indexOf(';')).toLowerCase())
          to.setAttributeNS(xlink, 'xlink:href', v)
        } else throw unsupported()
      } else if (!a.namespaceURI && k === 'id') to.id = id(v)
      else if (!a.namespaceURI && (geometry.has(k) || presentation.has(k))) to.setAttribute(k, safe(v))
      else if (!a.namespaceURI && k === 'filter' && v !== 'none') throw unsupported()
    }
    const css = (to as SVGElement).style
    const ordered = (rules.get(from) ?? []).sort((a, b) => a.rank - b.rank)
    for (const style of [...ordered.map(r => r.style), (from as SVGElement).style]) {
      for (const k of style) {
        const v = style.getPropertyValue(k)
        if (k === 'filter' && v !== 'none') throw unsupported()
        if (!presentation.has(k)) continue
        const priority = style.getPropertyPriority(k)
        if (priority || !css.getPropertyPriority(k)) css.setProperty(k, safe(v), priority)
      }
    }
    for (const child of from.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) copy(child as Element, to)
      else if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE)
        to.append(child.textContent ?? '')
    }
    return to
  }
  const plot = copy(root, dest)
  ;(plot as SVGElement).style.removeProperty('width')
  ;(plot as SVGElement).style.removeProperty('height')
  plot.setAttribute('width', String(asset.naturalWidth))
  plot.setAttribute('height', String(asset.naturalHeight))
  plot.setAttribute('x', '0')
  plot.setAttribute('y', '0')
  return plot as SVGSVGElement
}

function annotation(group: Element, g: AnnotationGeometry) {
  const { mark, x1, y1, x2, y2, weight, bar, start, end, wingX, wingY } = g
  const { color, fill, kind } = mark
  const background = { fill: fill === 'white' ? '#fff' : fill === 'none' ? 'none' : color,
    'fill-opacity': fill === 'tint' ? 0.15 : 1 }
  const text = bar?.caption ?? g.text
  if (text) {
    const box = bar ?? text
    if (fill !== 'none') rect(group, { ...box, x: x1, y: y1 }, background)
    if (bar) rect(group, { x: bar.x, y: bar.y, width: bar.span, height: weight }, { fill: color })
    const scale = text.size / 200
    text.lines.forEach((line, i) => letters(group, line, x1 + (box.width - text.width) / 2 + text.origin * scale,
      y1 + (bar?.padY ?? 0) + (text.baseline + i * text.advance) * scale, text.size, mark))
    return
  }
  const ink = { ...background, stroke: color, 'stroke-width': weight, 'stroke-linejoin': 'round',
    'stroke-linecap': 'round', 'stroke-dasharray': patterns[mark.dash].map(n => n * weight).join(' ') || 'none' }
  if (kind === 'ellipse') add(group, 'ellipse', { ...ink, cx: (x1+x2)/2, cy: (y1+y2)/2,
    rx: Math.abs(x2-x1)/2, ry: Math.abs(y2-y1)/2 })
  else if (kind === 'rect') rect(group, { x: Math.min(x1,x2), y: Math.min(y1,y2),
    width: Math.abs(x1-x2), height: Math.abs(y1-y2) }, ink)
  else {
    if (g.shaft) add(group, 'line', { ...ink, x1: start?.bx ?? x1, y1: start?.by ?? y1,
      x2: end?.bx ?? x2, y2: end?.by ?? y2 })
    for (const tip of [start, end]) if (tip) add(group, 'polygon', {
      fill: color, points: [tip.x, tip.y, tip.bx+wingX, tip.by+wingY, tip.bx-wingX, tip.by-wingY].join(' '),
    })
  }
}

/** Both vector outputs share the exact same CSS isolation, text adjustments,
 * label baselines, arrowheads, scale bars and annotation clipping. */
export async function plotForPdf(item: ExportPlan['draws'][number], settings: Settings, g?: InsetGeometry) {
  const { asset, displayWidth } = g ?? item
  const placed = await svgPlacement(await originalBlob(asset.id), asset,
    svgStyle(asset, item.tile, displayWidth, settings, g?.inset))
  const wrapper = document.implementation.createDocument(ns, 'svg').documentElement
  // svg2pdf registers gradients across the entire document. Source charts
  // from a single plotting program often reuse the same local IDs.
  return includePlot(wrapper, await placed.text(), 'plot-' + crypto.randomUUID() + '-', asset)
}

function addLabel(root: Element, label: NonNullable<ExportPlan['draws'][number]['label']>, index: number) {
  const { style, x, y } = label
  const group = add(root, 'g', { id: 'label-' + (index + 1) })
  if (style.backing !== 'none') rect(group, label, { fill: style.backing })
  letters(group, label.text, x + label.originX, y + label.baseline, label.size, style)
}

export function pdfOverlay(plan: ExportPlan) {
  const root = document.implementation.createDocument(ns, 'svg').documentElement as unknown as SVGSVGElement
  root.setAttribute('viewBox', [0, 0, plan.width, plan.height].join(' '))
  root.setAttribute('width', String(plan.width))
  root.setAttribute('height', String(plan.height))
  const defs = add(root, 'defs')
  plan.draws.forEach(({ label }, index) => { if (label) addLabel(root, label, index) })
  plan.annotations.forEach(({ ink }, index) => {
    const id = 'frame-' + index
    rect(add(defs, 'clipPath', { id }), ink.frame)
    annotation(add(root, 'g', { 'clip-path': 'url(#' + id + ')' }), ink)
  })
  return root
}

function dataUri(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('无法嵌入原图'))
    reader.readAsDataURL(blob)
  })
}

export async function renderSvg(plan: ExportPlan, settings: Settings, signal: AbortSignal, progress: (n: number) => void) {
  const root = document.implementation.createDocument(ns, 'svg').documentElement
  const mm = (settings.print ?? DEFAULT_PRINT).widthMm
  root.setAttribute('width', mm + 'mm')
  root.setAttribute('height', (mm * plan.height / plan.width) + 'mm')
  root.setAttribute('viewBox', [0, 0, plan.width, plan.height].join(' '))
  const defs = add(root, 'defs')
  const pixels = new Map<string, string>()
  // SVG viewers cannot display an embedded PDF page. Sample at the largest
  // use of each source (including a linked detail), with an explicit floor.
  const pdfEdges = new Map<string, number>()
  for (const row of plan.draws) for (const { asset, draw } of [row, ...row.insets]) {
    if (!asset.pdf) continue
    const edge = Math.max(draw.imageWidth, draw.imageHeight) / plan.width * mm / 25.4 * 600
    pdfEdges.set(asset.id, Math.ceil(Math.max(pdfEdges.get(asset.id) ?? 1, edge)))
  }
  let counter = 0
  function clip(parent: Element, box: InsetBox, radius = 0) {
    const id = 'crop-' + ++counter
    rect(add(defs, 'clipPath', { id }), box, { rx: radius })
    return add(parent, 'g', { 'clip-path': 'url(#' + id + ')' })
  }
  rect(root, { x: 0, y: 0, width: plan.width, height: plan.height }, { fill: settings.backgroundColor })
  for (const [index, item] of plan.draws.entries()) {
    const { tile, ideal, label } = item
    const panel = add(root, 'g', { id: 'panel-' + (index + 1), transform: 'translate(' + ideal.x + ' ' + ideal.y + ')' })
    const frame = clip(panel, { ...ideal, x: 0, y: 0 }, ideal.radius)
    async function place(dest: Element, g?: InsetGeometry) {
      signal.throwIfAborted()
      const { asset, draw, displayWidth } = g ?? item
      const { naturalWidth: w, naturalHeight: h } = asset
      const parent = add(dest, 'g', { transform: 'translate(' + draw.centerX + ' ' + draw.centerY +
        ') rotate(' + (g?.rotation ?? tile.crop.rotation) + ') scale(' + draw.imageWidth/w + ' ' +
        draw.imageHeight/h + ') translate(' + (-w/2) + ' ' + (-h/2) + ')' })
      if (asset.mimeType === svgMime) {
        const placed = await svgPlacement(await originalBlob(asset.id), asset, svgStyle(asset, tile, displayWidth, settings, g?.inset))
        includePlot(parent, await placed.text(), 'src-' + ++counter + '-', asset)
      } else {
        let id = pixels.get(asset.id)
        if (!id) {
          id = 'bitmap-' + ++counter
          const file = await displayBlob(asset, pdfEdges.get(asset.id), signal)
          checkStill(new Uint8Array(await file.arrayBuffer()), file.type.slice(6))
          const uri = await dataUri(file)
          if (!/^data:image\/(png|jpeg|webp);base64,/i.test(uri)) throw new Error('请将照片以 PNG、JPEG 或 WebP 重新导入。')
          const image = add(defs, 'image', { id, width: w, height: h, preserveAspectRatio: 'none' })
          image.setAttributeNS(xlink, 'xlink:href', uri)
          pixels.set(asset.id, id)
        }
        add(parent, 'use').setAttributeNS(xlink, 'xlink:href', '#' + id)
      }
    }
    await place(frame)
    for (const g of item.insets) {
      const pen = (weight: number) => ({ fill: 'none', stroke: g.inset.stroke, 'stroke-width': weight })
      if (g.source && g.guideWeight) {
        rect(frame, insetStroke(g.source, g.guideWeight), pen(g.guideWeight))
        if (g.line) add(frame, 'line', { ...g.line, ...pen(g.guideWeight) })
      }
      await place(clip(frame, g.box), g)
      if (g.weight) rect(frame, insetStroke(g.box, g.weight), pen(g.weight))
    }
    if (label) addLabel(root, label, index)
    progress(index + 1)
  }
  for (const { ink } of plan.annotations) annotation(clip(root, ink.frame), ink)
  signal.throwIfAborted()
  return new Blob([new XMLSerializer().serializeToString(root)], { type: svgMime })
}
