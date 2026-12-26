import { jsPDF } from 'jspdf'
import { svg2pdf } from 'svg2pdf.js'
import { inherited, positionScripts } from './pdfText.ts'
import { prepareSvgGeometry } from './pdfSvgGeometry.ts'
import chinese from '../assets/FigureSC.ttf?url&inline'

const fonts = import.meta.glob<string>([
  '/node_modules/@expo-google-fonts/{arimo,tinos}/{400Regular,700Bold,400Regular_Italic,700Bold_Italic}/*.ttf',
], { eager: true, import: 'default', query: '?url&inline', exhaustive: true })
const families = { CFArimo: 'Arimo', CFTinos: 'Tinos', CFFigureSC: 'FigureSC' }
type Family = keyof typeof families
type Style = 'normal' | 'bold' | 'italic' | 'bolditalic'

function source(family: Family, style: Style) {
  if (family === 'CFFigureSC') return chinese
  const name = families[family]
  const file = (style.startsWith('bold') ? '700Bold' : '400Regular') + (style.endsWith('italic') ? '_Italic' : '')
  return fonts['/node_modules/@expo-google-fonts/' + name.toLowerCase() + '/' + file + '/' + name + '_' + file + '.ttf']
}

type FontData = { characterToGlyph: (n: number) => number }

/** Only local, bundled fonts. Use a real, subsettable font for every drawing
 * command, including μ, degree signs, subscripts, and common Chinese labels.
 * svg2pdf also measures browser text when computing middle/end anchors. */
class PlotFonts {
  private registered = new Map<string, FontData>()
  private temporary: FontFace[] = []
  async get(pdf: jsPDF, family: Family, style: Style) {
    const key = family + '-' + style
    const known = this.registered.get(key)
    if (known) return known
    const data = source(family, style)
    if (!data?.startsWith('data:') || !data.includes(';base64,')) throw new Error('找不到离线 PDF 字体')
    const filename = key + '.ttf'
    pdf.addFileToVFS(filename, data.slice(data.indexOf(',') + 1))
    // Give every cut its own PDF BaseFont. Inheriting jsPDF's previously
    // active style would otherwise turn regular tick labels italic or bold.
    pdf.addFont(filename, key, 'normal')
    const font = pdf.setFont(key, 'normal').getFont().metadata as FontData
    if (!font.characterToGlyph) throw new Error('无法嵌入 PDF 字体')
    this.registered.set(key, font)
    if (typeof FontFace === 'function') {
      const face = new FontFace(key, 'url(' + data + ')')
      await face.load()
      document.fonts.add(face)
      this.temporary.push(face)
    }
    return font
  }

  async prepare(pdf: jsPDF, root: SVGSVGElement) {
    const nodes = [...root.querySelectorAll<SVGElement>('text,tspan')]
    // Resolve original inheritance before replacing the font declarations.
    const styles = nodes.map(node => {
      const family = inherited(node, 'font-family').split(',')[0]
      const weight = inherited(node, 'font-weight')
      const bold = Number(weight) >= 600 || /bold/.test(weight)
      const italic = /italic|oblique/.test(inherited(node, 'font-style'))
      return { node, serif: /times|georgia|^['"]?serif\b/i.test(family),
        style: (bold ? (italic ? 'bolditalic' : 'bold') : (italic ? 'italic' : 'normal')) as Style }
    })
    for (const { node, serif, style } of styles) {
      const family: Family = serif ? 'CFTinos' : 'CFArimo'
      const face = await this.get(pdf, family, style)
      for (const child of [...node.childNodes]) {
        if (child.nodeType !== Node.TEXT_NODE) continue
        const text = child.textContent ?? ''
        const has = (c: string) => /\s/.test(c) || !!face.characterToGlyph(c.codePointAt(0)!)
        if ([...text].every(has)) continue
        const fallback = await this.get(pdf, 'CFFigureSC', 'normal')
        const runs: { ordinary: boolean; text: string }[] = []
        for (const char of text) {
          const ordinary = has(char)
          if (!ordinary && !fallback.characterToGlyph(char.codePointAt(0)!)) {
            throw new Error('离线 PDF 字体不支持「' + char + '」，请改用 SVG、将源图文字转曲或换用其他字符。')
          }
          if (runs.at(-1)?.ordinary !== ordinary) runs.push({ ordinary, text: '' })
          runs.at(-1)!.text += char
        }
        child.replaceWith(...runs.map(run => {
          const span = node.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'tspan')
          span.style.fontFamily = run.ordinary ? family + '-' + style : 'CFFigureSC-normal'
          span.textContent = run.text
          return span
        }))
      }
      node.style.fontFamily = family + '-' + style
      node.style.fontStyle = 'normal'
      node.style.fontWeight = 'normal'
    }
    positionScripts(root)
    pdf.setFont('times', 'normal')
  }

  dispose() {
    for (const face of this.temporary) document.fonts.delete(face)
    this.temporary = []
  }
}

/** One vector page per isolated SVG placement. Their shared font subsets are
 * embedded only once, then composed with the original PDF forms and bitmaps. */
export class SvgBook {
  private doc?: jsPDF
  private fonts = new PlotFonts()
  async add(root: SVGSVGElement, width: number, height: number) {
    if (root.querySelector('mask,textPath,[mask]')) throw new Error('此 SVG 含蒙版或沿路径文字，请先简化图形或导出 SVG。')
    await prepareSvgGeometry(root)
    const factor = Math.min(1, 14000 / Math.max(width, height))
    const format = [width * factor, height * factor]
    const orientation = width > height ? 'landscape' : 'portrait'
    if (this.doc) this.doc.addPage(format, orientation)
    else this.doc = new jsPDF({ unit: 'pt', orientation, format, putOnlyUsedFonts: true,
      compress: true, floatPrecision: 12 })
    const doc = this.doc
    try {
      await this.fonts.prepare(doc, root)
      await svg2pdf(root, doc, { width: format[0], height: format[1], loadExternalStyleSheets: false,
        loadImages: /^data:image\/(?:png|jpeg|webp);base64,/i })
      return doc.getNumberOfPages() - 1
    } catch (error) {
      this.dispose()
      throw error
    }
  }
  finish() {
    this.dispose()
    return this.doc?.output('arraybuffer')
  }
  dispose() { this.fonts.dispose() }
}
