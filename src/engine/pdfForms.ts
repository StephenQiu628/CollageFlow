import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFObjectCopier, PDFRawStream, decodePDFRawStream,
  type PDFObject, type PDFPage, type PDFRef,
} from 'pdf-lib'
import { pdfPageMatrix } from './pdfGeometry.ts'
import type { PdfPageInfo } from './pdfImport.ts'

export class PdfFormError extends Error {}

const layers = () => new PdfFormError('PDF 含可选图层，直接嵌入可能显示隐藏内容。请先合并可见图层，或导出 TIFF。')
const categories = new Set(['XObject', 'Font', 'ExtGState', 'ColorSpace', 'Shading', 'Pattern', 'Properties'])
const unrelated = new Set(['Page', 'Pages', 'Catalog', 'Annot', 'Action', 'EmbeddedFile', 'Filespec'])
const external = () => new PdfFormError('PDF 图形资源包含外部文件、交互内容或其他页面。请先导出独立静态图，或改用 TIFF。')

function pageStreams(source: PDFPage) {
  const contents = source.node.Contents()
  return contents instanceof PDFArray
    ? contents.asArray().map(item => source.doc.context.lookup(item))
    : contents ? [contents] : []
}

/** A multipage file can have one shared resource table, including photographs
 * or charts from other pages. Walk the graph before copying anything. Only
 * edit the private, freshly loaded document for this one import. Keep names
 * conservatively across scopes: older forms and Type 3 fonts may inherit
 * resources, and strings/comments may happen to mention a resource name. */
function selectResources(source: PDFPage) {
  const ctx = source.doc.context
  const pending: (PDFObject | undefined)[] = [source.node.get(PDFName.of('Group'))]
  const seen = new Set<PDFObject>()
  const tables = new Set<PDFDict>()
  const keep = new Set(['DefaultGray', 'DefaultRGB', 'DefaultCMYK'])
  const unused = new Map<string, { table: PDFDict; key: PDFName }[]>()
  function include(name: string) {
    if (keep.has(name)) return
    keep.add(name)
    for (const { table, key } of unused.get(name) ?? []) pending.push(table.get(key))
    unused.delete(name)
  }

  // Inline images can contain binary data. Recognize all possible PDF names
  // without guessing where binary data, comments or nested strings end.
  // Leave the resource graph intact if a stream cannot be safely inspected.
  let remaining = 16 * 1024 * 1024
  function scan(stream: PDFObject | undefined) {
    if (!(stream instanceof PDFRawStream) || stream.dict.has(PDFName.of('DecodeParms'))) return false
    try {
      const decoder = decodePDFRawStream(stream)
      let token: string | undefined
      function end() {
        if (token !== undefined) include(token.replace(/#([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))))
        token = undefined
      }
      while (remaining > 0 && keep.size < 100_000) {
        const chunk = decoder.getBytes(16384)
        remaining -= chunk.length
        for (const code of chunk) {
          if (code === 47) { end(); token = '' }
          else if (token !== undefined) {
            if ('\x00\t\n\f\r ()<>[]{}%'.includes(String.fromCharCode(code))) end()
            else if (token.length > 512) return false
            else token += String.fromCharCode(code)
          }
        }
        if (chunk.length < 16384) { end(); return true }
      }
    } catch { /* Preserve opaque content with its original filters. */ }
    return false
  }

  let opaque = false
  function inspect(stream: PDFObject | undefined) {
    if (stream instanceof PDFRawStream && stream.dict.has(PDFName.of('F'))) throw external()
    if (opaque || scan(stream)) return
    // Continue checking the graph for layers and unrelated documents, but do
    // not prune anything when opaque streams might use inherited resources.
    opaque = true
    for (const name of unused.keys()) include(name)
  }

  function resources(dict?: PDFDict) {
    if (!dict || tables.has(dict)) return
    tables.add(dict)
    for (const [category, value] of dict.entries()) {
      const table = ctx.lookup(value)
      if (!categories.has(category.decodeText()) || !(table instanceof PDFDict)) {
        pending.push(value)
        continue
      }
      for (const [key, object] of table.entries()) {
        const name = key.decodeText()
        if (opaque || keep.has(name)) pending.push(object)
        else {
          const candidates = unused.get(name) ?? []
          candidates.push({ table, key })
          unused.set(name, candidates)
        }
      }
    }
  }

  for (const stream of pageStreams(source)) inspect(stream)
  resources(source.node.Resources())
  while (pending.length) {
    const obj = ctx.lookup(pending.pop())
    if (!obj || seen.has(obj)) continue
    seen.add(obj)
    if (obj instanceof PDFName) include(obj.decodeText())
    if (obj instanceof PDFArray) for (const item of obj.asArray()) pending.push(item)
    const dict = obj instanceof PDFRawStream ? obj.dict : obj
    if (!(dict instanceof PDFDict)) continue
    const type = dict.lookup(PDFName.of('Type'))
    if (type === PDFName.of('OCG') || type === PDFName.of('OCMD') ||
      (obj instanceof PDFRawStream && dict.has(PDFName.of('OC')))) throw layers()
    const action = dict.lookup(PDFName.of('S'))
    if ((type instanceof PDFName && unrelated.has(type.decodeText())) ||
      action === PDFName.of('JavaScript') || action === PDFName.of('URI') || action === PDFName.of('Launch')) {
      throw external()
    }
    if (obj instanceof PDFRawStream) {
      const subtype = dict.lookup(PDFName.of('Subtype'))
      if (dict.has(PDFName.of('F')) || dict.has(PDFName.of('Ref'))) throw external()
      if (subtype === PDFName.of('Form') || subtype === PDFName.of('Image')) {
        // XObject metadata and editor-private payloads are not drawing commands.
        for (const key of ['Metadata', 'PieceInfo', 'AF', 'LastModified']) dict.delete(PDFName.of(key))
      }
      if (subtype === PDFName.of('Form') || dict.has(PDFName.of('PatternType'))) inspect(obj)
    }
    for (const [key, value] of dict.entries()) {
      if (key === PDFName.Resources) resources(dict.lookup(key, PDFDict))
      else if (key === PDFName.of('CharProcs')) {
        for (const glyph of dict.lookup(key, PDFDict).values()) {
          inspect(ctx.lookup(glyph))
          pending.push(glyph)
        }
      } else pending.push(value)
    }
  }
  for (const entries of unused.values()) for (const { table, key } of entries) table.delete(key)
}

/** Copy drawing resources only. Importing a page leaf wholesale can also copy
 * links, actions, attached files, annotations and unrelated pages. A Form's
 * bounding box deliberately clips, it does not redact underlying material. */
function pageForm(dest: PDFDocument, source: PDFPage,
  info: Pick<PdfPageInfo, 'view' | 'rotation'>, copier: PDFObjectCopier) {
  const page = source.node
  const resources = page.Resources()
  const group = page.get(PDFName.of('Group'))
  const dict = {
    Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: info.view, Matrix: pdfPageMatrix(info),
    Resources: resources ? copier.copy(resources) : {},
    ...(group && { Group: copier.copy(group) }),
  }
  const streams = pageStreams(source)
  const context = dest.context
  if (streams.length === 1 && streams[0] instanceof PDFRawStream) {
    // A single content stream can be preserved byte-for-byte including
    // uncommon encodings. Don't copy cross-document file references.
    const src = streams[0]
    const form = context.stream(src.getContents(), dict)
    for (const key of ['Filter', 'DecodeParms']) {
      const name = PDFName.of(key)
      const attr = src.dict.get(name)
      if (attr) form.dict.set(name, copier.copy(attr))
    }
    return context.register(form)
  }
  // Multiple streams share one graphic state. Concatenate decoded commands
  // instead of creating independent forms which would lose the previous CTM.
  let length = 0
  const commands = streams.map(stream => {
    if (!(stream instanceof PDFRawStream)) throw new Error('无效的 PDF 内容流')
    const data = decodePDFRawStream(stream).decode()
    length += data.length + 1
    if (length > 128 * 1024 * 1024) throw new Error('PDF 页面内容过大')
    return data
  })
  const joined = new Uint8Array(length)
  let offset = 0
  for (const command of commands) {
    joined.set(command, offset)
    offset += command.length
    joined[offset++] = 10
  }
  return context.register(context.flateStream(joined, dict))
}

export async function importPdfPage(dest: PDFDocument, bytes: ArrayBuffer, info: PdfPageInfo) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  // A Form does not inherit the source catalog's layer visibility settings.
  if (doc.catalog.has(PDFName.of('OCProperties'))) throw layers()
  if (doc.getPageCount() !== info.count || info.page < 1 || info.page > info.count) throw new Error('PDF 原文件页数有变动')
  const source = doc.getPage(info.page - 1)
  selectResources(source)
  return pageForm(dest, source, info, PDFObjectCopier.for(doc.context, dest.context))
}

/** SVG panels share their subset fonts. Copy them with one resource map. */
export async function importSvgPages(dest: PDFDocument, bytes: ArrayBuffer): Promise<PDFRef[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const copier = PDFObjectCopier.for(doc.context, dest.context)
  return doc.getPages().map(page => pageForm(dest, page,
    { view: [0, 0, page.getWidth(), page.getHeight()], rotation: 0 }, copier))
}
