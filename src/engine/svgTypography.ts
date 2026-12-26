/** Read font metrics before any of the viewBox, legend or inset passes change
 * the local font sizes. Work on the parsed XML only, never install author CSS. */
type TextPart = SVGTextContentElement
type Face = { size: number; family: string; script: boolean }
type Rule = { selector: string; specificity: number; style: CSSStyleDeclaration }

export function fontPixels(value: string, inherited: number) {
  const s = value.trim().toLowerCase()
  if (s === 'smaller') return inherited / 1.2
  if (s === 'larger') return inherited * 1.2
  const match = /^([+\d.e-]+)(px|pt|pc|mm|cm|in|em|rem|%)?$/.exec(s)
  if (!match) return inherited
  const units: Record<string, number> = { px: 1, pt: 96/72, pc: 16, in: 96, mm: 96/25.4,
    cm: 96/2.54, em: inherited, rem: 16, '%': inherited / 100 }
  const size = Number(match[1]) * units[match[2] ?? 'px']
  return size > 0 && Number.isFinite(size) ? size : inherited
}

/** Vote once per label, not once per span. Break ties near the median so a
 * single large title cannot become the reference for an entire panel. */
export function mainSize(values: number[]) {
  const votes = new Map<number, number>()
  for (const value of values) {
    if (!(value > 0) || !Number.isFinite(value)) continue
    const key = +value.toPrecision(6)
    votes.set(key, (votes.get(key) ?? 0) + 1)
  }
  if (!votes.size) return 1
  const most = Math.max(...votes.values())
  const winners = [...votes].filter(([, n]) => n === most).map(([size]) => size).sort((a,b) => a-b)
  return winners[Math.floor((winners.length - 1) / 2)]
}

// Plot exporters often use a class or an inherited "font" shorthand instead
// of a font-size attribute. Read ordinary author rules without loading imports.
function fontRules(root: SVGSVGElement): Rule[] {
  const rules: Rule[] = []
  for (const el of root.querySelectorAll('style')) {
    const source = el.textContent ?? ''
    if (!/\bfont\b|baseline-shift/i.test(source)) continue
    try {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(source)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue
        const { style } = rule
        if (!(style.fontSize || style.fontFamily || style.getPropertyValue('baseline-shift'))) continue
        for (const selector of rule.selectorText.split(',')) {
          if (!/^[\w\s.>#*+-]+$/.test(selector)) continue
          const specificity = 10000 * (selector.match(/#/g)?.length ?? 0) +
            100 * (selector.match(/\./g)?.length ?? 0) + (selector.match(/(?:^|[ >+])\w/g)?.length ?? 0)
          rules.push({ selector, specificity, style })
        }
      }
    } catch { /* Older webviews can still read attributes and inline styles. */ }
  }
  return rules.sort((a, b) => b.specificity - a.specificity)
}

function readFaces(root: SVGSVGElement) {
  const cache = new WeakMap<Element, Face>()
  const rules = fontRules(root)
  const initial = { size: 16, family: '', script: false }
  function read(el: Element): Face {
    const known = cache.get(el)
    if (known) return known
    const parent = el.parentElement ? read(el.parentElement) : initial
    const inline = (el as SVGElement).style
    const matches = rules.filter(rule => el.matches(rule.selector))
    function value(key: string) {
      const v = inline?.getPropertyValue(key)
      if (inline?.getPropertyPriority(key)) return v
      const forced = matches.find(rule => rule.style.getPropertyPriority(key))
      const normal = matches.find(rule => rule.style.getPropertyValue(key))
      return forced?.style.getPropertyValue(key) || v || normal?.style.getPropertyValue(key) || el.getAttribute(key) || ''
    }
    const family = value('font-family')
    const info = {
      size: fontPixels(value('font-size'), parent.size),
      family: family && family !== 'inherit' ? family : parent.family,
      script: /^(super|sub)$/i.test(value('baseline-shift')),
    }
    cache.set(el, info)
    return info
  }
  return read
}

const directText = (node: Element) => Array.from(node.childNodes)
  .some(n => (n.nodeType === 3 || n.nodeType === 4) && n.textContent?.trim())

const symbolic = /^(?:stix|symbol|mathjax|cambria math|dejavu math|cm(?:mi|sy|ex)|ms[ab]m|wingdings|zapf dingbats|apple symbols)/i

/** Absolute offsets in mathtext are expressed in the source font's user units.
 * Reapply from the original on every pass, never multiply an earlier pass. */
function offsets(node: TextPart, owner: SVGTextElement) {
  const fields = []
  for (const key of ['dx', 'dy', 'x', 'y']) {
    const value = node.getAttribute(key)
    if (!value || node === owner && key.length === 1) continue
    const list = value.trim().split(/[\s,]+/).map(Number)
    if (!list.every(Number.isFinite)) continue // em and % already track font size
    const origin = key.length === 1 ? parseFloat(owner.getAttribute(key) ??
      owner.querySelector('tspan[' + key + ']')?.getAttribute(key) ?? '0') : 0
    if (Number.isFinite(origin)) fields.push({ key, origin, list })
  }
  return fields
}

export function originalLabels(root: SVGSVGElement) {
  const read = readFaces(root)
  const labels = []
  for (const el of root.querySelectorAll<SVGTextElement>('text')) {
    if (el.namespaceURI !== root.namespaceURI) continue
    const parts = [el, ...el.querySelectorAll<TextPart>('tspan, textPath')]
      .filter(n => n.namespaceURI === root.namespaceURI)
      .map(node => {
        const face = read(node)
        const family = face.family.split(',')[0].replace(/["']/g, '').trim()
        return { node, ...face, symbol: symbolic.test(family), offsets: offsets(node, el) }
      })
    // A lone tspan is the label itself (e.g. Inkscape), not a superscript.
    const visible = parts.filter(p => directText(p.node) && !p.script)
    const size = directText(el) || !visible.length ? parts[0].size : Math.max(...visible.map(p => p.size))
    labels.push({ el, parts, size })
  }
  return labels
}

export function setLabelSize(label: ReturnType<typeof originalLabels>[number], size: number, flat: boolean, font: string) {
  const scale = size / label.size
  for (const part of label.parts) {
    const el = part.node
    const px = el === label.el || flat ? size : part.size * scale
    el.style.setProperty('font-size', px + 'px', 'important')
    if (font !== 'original') el.style.setProperty('font-family', part.symbol ? part.family : '"' + font + '"', 'important')
    for (const { key, list, origin } of part.offsets) {
      el.setAttribute(key, list.map(v => origin + (v - origin) * scale).join(' '))
    }
  }
}

/** Ask the browser to measure compound labels, including baseline shifts and
 * glyph position lists. Only fresh text nodes, numeric geometry and specific
 * text properties may enter the isolated measuring surface. No source nodes,
 * IDs, selectors, event handlers, links, images or author sheets are mounted. */
export function compoundBoxes(root: SVGSVGElement) {
  const boxes = new Map<SVGTextElement, DOMRect>()
  if (!root.querySelector('text tspan')) return boxes
  const ns = 'http://www.w3.org/2000/svg'
  const host = document.createElement('div')
  host.style.cssText = 'all:initial;position:fixed;visibility:hidden;pointer-events:none;inset:0;overflow:hidden'
  host.setAttribute('aria-hidden', 'true')
  const svg = document.createElementNS(ns, 'svg')
  host.attachShadow({ mode: 'closed' }).append(svg)
  function copy(src: SVGElement, dest: SVGElement) {
    for (const key of ['x','y','dx','dy','rotate','textLength','lengthAdjust']) {
      const value = src.getAttribute(key)
      if (value) dest.setAttribute(key, value)
    }
    for (const key of ['font-size','font-family','font-weight','font-style','text-anchor','dominant-baseline',
      'baseline-shift','letter-spacing','word-spacing','white-space']) {
      let el: SVGElement | null = src
      while (el) {
        const value = el.style?.getPropertyValue(key) || el.getAttribute(key)
        if (value) { dest.style.setProperty(key, value); break }
        if (src.localName !== 'text' || key === 'baseline-shift') break
        el = el.parentElement as SVGElement | null
      }
    }
    for (const child of src.childNodes) {
      if (child.nodeType === 3 || child.nodeType === 4) dest.append(document.createTextNode(child.textContent ?? ''))
      else if (child.nodeType === 1 && (child as Element).localName === 'tspan') {
        const span = document.createElementNS(ns, 'tspan')
        copy(child as SVGElement, span)
        dest.append(span)
      }
    }
  }
  const parts = new Map<SVGTextElement, SVGTextElement>()
  for (const source of root.querySelectorAll<SVGTextElement>('text')) {
    if (source.namespaceURI !== ns || !source.querySelector('tspan') || source.querySelector('textPath')) continue
    const text = document.createElementNS(ns, 'text')
    copy(source, text)
    svg.append(text)
    parts.set(source, text)
  }
  document.body.append(host)
  try {
    for (const [source, text] of parts) {
      const box = text.getBBox()
      if (box.width > 0 && box.height > 0) boxes.set(source, box)
    }
  } finally {
    host.remove()
  }
  return boxes
}
