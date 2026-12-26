import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from 'pdf-lib'
import { importPdfPage, PdfFormError } from '../src/engine/pdfForms.ts'

const name = PDFName.of
const keys = (dict: PDFDict, category: string) => dict.lookup(name(category), PDFDict).keys()
  .map(key => key.decodeText()).sort()

async function embed(source: PDFDocument, page = 1) {
  const dest = await PDFDocument.create()
  const bytes = await source.save()
  const ref = await importPdfPage(dest, bytes.buffer as ArrayBuffer, {
    page, count: source.getPageCount(), width: 200, height: 100, userUnit: 1, view: [0, 0, 200, 100], rotation: 0,
  })
  const form = dest.context.lookup(ref)
  assert.ok(form instanceof PDFRawStream)
  const resources = form.dict.lookup(name('Resources'), PDFDict)
  return { dest, form, resources }
}

test('refuse optional content: embedded Forms cannot preserve the source layer visibility settings', async () => {
  const doc = await PDFDocument.create()
  const ctx = doc.context
  const page = doc.addPage([200, 100])
  const hidden = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Unpublished measurements') }))
  doc.catalog.set(name('OCProperties'), ctx.obj({ OCGs: [hidden], D: { BaseState: 'ON', OFF: [hidden] } }))
  page.node.set(name('Resources'), ctx.obj({ Properties: { Layer: hidden } }))
  page.node.set(name('Contents'), ctx.register(ctx.flateStream(
    '0 0 1 rg 0 0 100 100 re f /OC /Layer BDC 1 0 0 rg 100 0 100 100 re f EMC')))
  await assert.rejects(embed(doc), err => err instanceof PdfFormError && /合并可见图层.*TIFF/.test(err.message))
  doc.catalog.delete(name('OCProperties'))
  await assert.rejects(embed(doc), PdfFormError)
})

test('a single page excludes unreferenced shared photos, catalog actions, ordinary links and attachments', async () => {
  const doc = await PDFDocument.create()
  const ctx = doc.context
  const first = doc.addPage([200, 100]), second = doc.addPage([200, 100])
  const image = (tag: string) => ctx.register(ctx.stream(tag, {
    Type: 'XObject', Subtype: 'Image', Width: tag.length, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8,
  }))
  const images = ctx.register(ctx.obj({ 'Fig 1': image('FIRST_PIXELS'), Fig2: image('OTHER_PAGE_PIXELS') }))
  const shared = ctx.register(ctx.obj({ XObject: images, ProcSet: ['PDF', 'ImageB'] }))
  first.node.set(name('Resources'), shared)
  second.node.set(name('Resources'), shared)
  first.node.set(name('Contents'), ctx.register(ctx.flateStream('q 200 0 0 100 0 0 cm/Fig#201 Do Q')))
  second.node.set(name('Contents'), ctx.register(ctx.stream('/Fig2 Do')))
  doc.addJavaScript('Test', '/* unused */')
  await doc.attach(new Uint8Array([1]), 'attachment.txt')
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 20, 10],
    A: { S: 'URI', URI: PDFString.of('https://example.invalid/') } }))
  first.node.set(name('Annots'), ctx.obj([link]))
  const { dest, resources } = await embed(doc)
  assert.deepEqual(keys(resources, 'XObject'), ['Fig 1'])
  const raw = Buffer.from(await dest.save({ useObjectStreams: false })).toString('latin1')
  assert.match(raw, /FIRST_PIXELS/)
  assert.doesNotMatch(raw, /OTHER_PAGE_PIXELS|\/JavaScript|\/URI|\/EmbeddedFiles|\/Filespec/)
  assert.deepEqual(keys((await embed(doc, 2)).resources, 'XObject'), ['Fig2'])
})

test('follow inherited and nested resources, masks, Type 3 glyphs and implicit color spaces across streams', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([200, 100])
  const ctx = doc.context
  const form = (content: string, resources?: PDFDict) => ctx.register(ctx.flateStream(content, {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 100], ...(resources && { Resources: resources }),
  }))
  const nested = form('/Child Do', ctx.obj({ XObject: { Child: form('0 0 20 20 re f'), Other: form('') } }))
  const inherited = form('/Alpha gs /GlyphFont 10 Tf')
  const mask = form('/MaskShape Do')
  const glyph = ctx.register(ctx.flateStream('20 0 d0 /GlyphShape Do'))
  const glyphImage = ctx.register(ctx.stream('x', { Type: 'XObject', Subtype: 'Image',
    Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'Ink' }))
  page.node.set(name('Resources'), ctx.obj({
    XObject: { Chart: nested, OldForm: inherited, MaskShape: form(''), GlyphShape: glyphImage, Unused: form('') },
    ExtGState: { Alpha: { SMask: { S: 'Alpha', G: mask } }, Unused: {} },
    Font: { GlyphFont: { Type: 'Font', Subtype: 'Type3', CharProcs: { A: glyph } }, Unused: {} },
    ColorSpace: { DefaultRGB: 'DeviceRGB', Ink: 'DeviceGray', Unused: 'DeviceRGB' },
  }))
  page.node.set(name('Contents'), ctx.obj([
    ctx.register(ctx.stream('q /Chart Do')), ctx.register(ctx.flateStream('/OldForm Do Q')),
  ]))
  const { form: output, resources } = await embed(doc)
  assert.equal(Buffer.from(decodePDFRawStream(output).decode()).toString(), 'q /Chart Do\n/OldForm Do Q\n')
  assert.deepEqual(keys(resources, 'XObject'), ['Chart', 'GlyphShape', 'MaskShape', 'OldForm'])
  assert.deepEqual(keys(resources, 'Font'), ['GlyphFont'])
  assert.deepEqual(keys(resources, 'ExtGState'), ['Alpha'])
  assert.deepEqual(keys(resources, 'ColorSpace'), ['DefaultRGB', 'Ink'])
  const chart = resources.lookup(name('XObject'), PDFDict).lookup(name('Chart'))
  assert.ok(chart instanceof PDFRawStream)
  assert.deepEqual(keys(chart.dict.lookup(name('Resources'), PDFDict), 'XObject'), ['Child'])
})

test('uncertain decoding preserves the original stream, parameters and resources together', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([200, 100])
  const ctx = doc.context
  const stream = ctx.flateStream('/Ink cs', { DecodeParms: { Predictor: 1 } })
  page.node.set(name('Contents'), ctx.register(stream))
  page.node.set(name('Resources'), ctx.obj({ ColorSpace: { Ink: 'DeviceGray', Other: 'DeviceRGB' } }))
  const { form, resources } = await embed(doc)
  assert.deepEqual(form.getContents(), stream.getContents())
  assert.ok(form.dict.has(name('DecodeParms')))
  assert.deepEqual(keys(resources, 'ColorSpace'), ['Ink', 'Other'])
})

test('a used Form preserves its art without private editor data and rejects references to other documents', async () => {
  const doc = await PDFDocument.create()
  const ctx = doc.context
  const page = doc.addPage([200, 100])
  const drawing = ctx.stream('0 0 1 rg 0 0 200 100 re f', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 100],
    PieceInfo: { Editor: { Private: PDFString.of('Private source') } },
    Metadata: ctx.register(ctx.stream('Original author', { Type: 'Metadata', Subtype: 'XML' })),
  })
  page.node.set(name('Resources'), ctx.obj({ XObject: { Figure: ctx.register(drawing) } }))
  page.node.set(name('Contents'), ctx.register(ctx.stream('/Figure Do')))
  const { resources } = await embed(doc)
  const art = resources.lookup(name('XObject'), PDFDict).lookup(name('Figure'))
  assert.ok(art instanceof PDFRawStream)
  assert.deepEqual(art.getContents(), drawing.getContents())
  assert.equal(art.dict.has(name('Metadata')), false)
  assert.equal(art.dict.has(name('PieceInfo')), false)
  drawing.dict.set(name('Ref'), ctx.obj({ F: PDFString.of('external.pdf'), Page: 0 }))
  await assert.rejects(embed(doc), err => err instanceof PdfFormError && /外部文件/.test(err.message))
})
