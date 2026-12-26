import { fontPixels } from './svgTypography.ts'

const ns = 'http://www.w3.org/2000/svg'
export function property(el: Element, name: string) {
  return (el as SVGElement).style?.getPropertyValue(name) || el.getAttribute(name) || ''
}

export function inherited(el: Element, name: string) {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const value = property(node, name)
    if (value && value !== 'inherit') return value
  }
  return ''
}

function size(el: Element): number {
  const parent = el.parentElement ? size(el.parentElement) : 16
  return fontPixels(property(el, 'font-size'), parent)
}

function positionedGlyphs(text: SVGTextElement) {
  let individual = false
  for (const el of [text, ...text.querySelectorAll('tspan')]) {
    const mode = inherited(el, 'writing-mode')
    if ((mode && !/^(?:horizontal-tb|lr-tb|lr)$/.test(mode)) || inherited(el, 'direction') === 'rtl' ||
      (el.hasAttribute('textLength') && el.getAttribute('lengthAdjust') === 'spacingAndGlyphs')) {
      throw new Error('此 SVG 使用竖排、从右向左或拉伸字形。请先将文字转曲，或直接导出 SVG。')
    }
    if (['x','y','dx','dy'].some(key => /[,\s]/.test(property(el, key).trim())) ||
      ['letter-spacing','word-spacing'].some(key => !/^(?:normal|0(?:[a-z]+|%)?)?$/.test(inherited(el, key))) ||
      el.hasAttribute('textLength') || el.hasAttribute('rotate')) individual = true
  }
  return individual
}

/** svg2pdf does not interpret baseline-shift. Ask the browser to lay out
 * compound labels with the exact embedded fonts, then emit independent text
 * runs at those baselines. This also keeps a subscript from moving all later
 * characters down. Only text attributes are copied into the measuring DOM. */
export function positionScripts(root: SVGSVGElement) {
  // svg2pdf cannot resolve inherited percentages (including a lone tick
  // label with no tspan). Resolve them against the original SVG hierarchy.
  const all = [...root.querySelectorAll('text')]
  for (const node of all) {
    node.style.setProperty('font-size', size(node) + 'px', 'important')
  }
  const labels = all.map(label => ({ label, individual: positionedGlyphs(label) }))
    .filter(({ label, individual }) => individual || label.querySelector('tspan'))
  if (!labels.length) return
  const host = document.createElement('div')
  host.style.cssText = 'all:initial;position:fixed;visibility:hidden;pointer-events:none;inset:0;overflow:hidden'
  host.setAttribute('aria-hidden', 'true')
  const measure = document.createElementNS(ns, 'svg')
  for (const name of ['width', 'height', 'viewBox']) {
    if (root.hasAttribute(name)) measure.setAttribute(name, root.getAttribute(name)!)
  }
  host.attachShadow({ mode: 'closed' }).append(measure)
  const parts = labels.map(({ label, individual }) => {
    const runs: { span: SVGTSpanElement; from: SVGElement }[] = []
    const text = document.createElementNS(ns, 'text')
    function copy(from: SVGElement, to: SVGElement) {
      for (const attr of ['x', 'y', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust']) {
        const value = property(from, attr)
        if (value) to.setAttribute(attr, value)
      }
      for (const attr of ['font-family', 'letter-spacing', 'word-spacing', 'text-anchor', 'white-space', 'baseline-shift']) {
        const value = from === label && attr !== 'baseline-shift' ? inherited(from, attr) : property(from, attr)
        if (value) to.style.setProperty(attr, value)
      }
      if (from.getAttribute('xml:space') === 'preserve') to.style.whiteSpace = 'pre'
      to.style.fontSize = size(from) + 'px'
      for (const child of from.childNodes) {
        const span = document.createElementNS(ns, 'tspan')
        if (child.nodeType === Node.TEXT_NODE) {
          span.textContent = child.textContent
          runs.push({ span, from })
        } else if (child.nodeName === 'tspan') copy(child as SVGElement, span)
        else continue
        to.append(span)
      }
    }
    copy(label, text)
    measure.append(text)
    return { label, runs, individual }
  })
  document.body.append(host)
  try {
    for (const { label, runs, individual } of parts) {
      const group = root.ownerDocument.createElementNS(ns, 'g')
      for (const name of ['id', 'transform', 'opacity', 'clip-path', 'visibility', 'display']) {
        const attr = property(label, name)
        if (attr) group.setAttribute(name, attr)
      }
      for (const { span, from } of runs) {
        if (!span.textContent?.trim() || !span.getNumberOfChars()) continue
        const run = root.ownerDocument.createElementNS(ns, 'text')
        run.setAttribute('font-size', String(size(from)))
        run.setAttribute('font-style', 'normal')
        run.setAttribute('font-weight', 'normal')
        run.setAttribute('text-anchor', 'start')
        for (const key of ['font-family', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity']) {
          const attr = inherited(from, key)
          if (attr) run.setAttribute(key, attr)
        }
        run.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
        // Preserve spacing when present. A run whose whitespace has been
        // collapsed begins at that run's first rendered character.
        const content = getComputedStyle(span).whiteSpace === 'pre' || span.getNumberOfChars() === span.textContent.length
          ? span.textContent : span.textContent.replace(/\s+/g, ' ').trim()
        if (individual && content.length !== span.getNumberOfChars()) {
          throw new Error('此 SVG 的逐字定位无法可靠还原，请将该段文字转曲或导出 SVG。')
        }
        // Some graphing programs store coordinates per tick or glyph. Keep
        // those positions without breaking ordinary labels into characters.
        const pieces = individual ? [...content] : [content]
        let offset = 0
        for (const value of pieces) {
          const start = span.getStartPositionOfChar(offset)
          const angle = individual ? span.getRotationOfChar(offset) : 0
          offset += value.length
          if (!value.trim()) continue
          const part = run.cloneNode(false) as SVGTextElement
          part.setAttribute('x', String(start.x))
          part.setAttribute('y', String(start.y))
          if (angle) part.setAttribute('transform', 'rotate(' + angle + ' ' + start.x + ' ' + start.y + ')')
          part.textContent = value
          group.append(part)
        }
      }
      if (group.childElementCount) label.replaceWith(group)
    }
  } finally {
    host.remove()
  }
}
