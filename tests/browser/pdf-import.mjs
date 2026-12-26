import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { jsPDF } from 'jspdf'
import { degrees, PDFDocument, PDFName, PDFNumber, rgb, StandardFonts } from 'pdf-lib'
import { build } from 'vite'
import { button, click, context, el, finish, near, open, page, rect, redo, snap, thumb, undo } from './driver.mjs'
import { record, reload } from './paper-driver.mjs'

// Exercise the actual portable build and the decoder's raw RGBA output without
// exposing a test API in CollageFlow, overwriting dist, or mounting a real project.
async function harness(dir) {
  const result = await build({
    build: { write: false }, logLevel: 'silent',
    plugins: [{
      name: 'pdf-test-entry', enforce: 'pre',
      load(id) {
        if (!id.endsWith('/src/main.tsx')) return
        return `
          import { createRoot } from 'react-dom/client'
          import * as api from './engine/pdfImport.ts'
          import { PdfPageDialog } from './components/PdfPageDialog.tsx'
          import './styles.css'
          const root = createRoot(document.getElementById('root'))
          window.api = api
          window.show = props => root.render(<PdfPageDialog file={window.file} count={3} {...props}
            choose={pages => { window.pages = pages; root.render(null) }} close={() => root.render(null)}/>)
        `
      },
    }],
  })
  assert.deepEqual(result.output.map(file => file.fileName), ['index.html'])
  const html = join(dir, 'index.html')
  await writeFile(html, result.output[0].source)
  return pathToFileURL(html).href
}

async function fixture() {
  const pdf = await PDFDocument.create()
  pdf.addJavaScript('test', 'globalThis.pdfScriptRan = true')
  const first = pdf.addPage([320, 200])
  first.setCropBox(20, 10, 260, 160)
  first.setRotation(degrees(90))
  first.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  first.drawRectangle({ x: 0, y: 0, width: 150, height: 90, color: rgb(1, 0, 0) })
  first.drawText('DSC 22', { x: 152, y: 94, size: 15, font: await pdf.embedFont(StandardFonts.Helvetica) })
  const second = pdf.addPage([480, 180])
  second.drawRectangle({ x: 0, y: 0, width: 480, height: 180, color: rgb(0, 0, 1) })
  const third = new jsPDF({ unit: 'pt', format: [100, 100] })
  const font = await readFile('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', 'base64')
  third.addFileToVFS('fixture.ttf', font)
  third.addFont('fixture.ttf', 'Fixture', 'normal')
  third.setFont('Fixture').text('Tg 123', 8, 50)
  const [embedded] = await pdf.copyPages(await PDFDocument.load(third.output('arraybuffer')), [0])
  pdf.addPage(embedded)
  return [...await pdf.save()]
}

const dir = await mkdtemp(join(tmpdir(), 'collageflow-pdf-test-'))
try {
  const url = await harness(dir)
  const external = []
  page.on('request', request => {
    if (request.url() !== url && !/^(blob|data):/.test(request.url())) external.push(request.url())
  })
  await context.setOffline(true)
  await page.goto(url)
  const bytes = await fixture()
  const result = await page.evaluate(async bytes => {
    const file = window.file = new File([new Uint8Array(bytes)], 'DSC.pdf', { type: 'application/pdf' })
    const doc = window.reader = await window.api.openPdfDocument(file)
    const info = await doc.inspect(1)
    const draw = async (page, edge, clip) => {
      const canvas = await doc.render(page, edge, undefined, clip)
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
      canvas.width = canvas.height = 0
      return data
    }
    const pixel = ({ data, width }, x, y) => [...data.subarray((y * width + x) * 4, (y * width + x + 1) * 4)]
    const text = ({ data }) => data.some((v, i) => i % 4 === 3 && v === 255 && !data[i - 3])
    const full = await draw(1, 1040)
    const crop = await draw(1, 1040, { x: 240, y: 480, width: 120, height: 120 })
    const same = crop.data.every((value, i) =>
      value === full.data[(480 + Math.floor(i / 480)) * full.width * 4 + 240 * 4 + i % 480])
    const zoom = await draw(1, 80000.57, { x: -20, y: 900, width: 120, height: 120 })
    return {
      info, size: [full.width, full.height], red: pixel(full, 10, 10), blank: pixel(full, 600, 20),
      same, outside: pixel(zoom, 1, 1), inside: pixel(zoom, 80, 1),
      standard: text(full), embedded: text(await draw(3, 300)), script: !!window.pdfScriptRan,
    }
  }, bytes)
  const red = [255, 0, 0, 255], clear = [0, 0, 0, 0]
  assert.deepEqual(result, {
    info: { page: 1, count: 3, width: 320, height: 520, rotation: 90, view: [20, 10, 280, 170], userUnit: 2 },
    size: [640, 1040], red, blank: clear, same: true, outside: clear, inside: red,
    standard: true, embedded: true, script: false,
  })
  await assert.rejects(page.evaluate(() => window.reader.render(1, 80000)), /渲染尺寸/)
  await assert.rejects(page.evaluate(() => window.reader.inspect(4)), /页码超出/)
  await page.setViewportSize({ width: 720, height: 500 })
  await page.evaluate(() => window.show({ reader: window.reader }))
  const first = await rect(el('.pdf-preview canvas'))
  near(first.width / first.height, 320 / 520, 0.01)
  await click('放大预览')
  assert.ok((await rect(el('.pdf-preview.zoomed canvas'))).height > first.height)
  await click('查看整页')
  near((await rect(el('.pdf-preview canvas'))).height, first.height, 1)
  await click('下一页')
  await page.waitForFunction(() => document.querySelector('.pdf-preview canvas')?.width === 1200)
  await click('上一页')
  await page.getByLabel('预览页码').fill('3')
  await page.getByLabel('批量选页').check()
  const input = page.getByLabel('导入页码')
  await click('全选')
  await click('移除本页')
  assert.equal(await input.inputValue(), '1–2')
  await click('加入本页')
  assert.equal(await input.inputValue(), '1–3')
  await input.fill('4')
  assert.ok(await el('.pdf-picker [type=submit]').isDisabled())
  await input.fill('3，1–2')
  await snap('pdf-selection')
  await click('导入 3 页')
  assert.deepEqual(await page.evaluate(() => window.pages), [3, 1, 2])
  assert.equal(await page.evaluate(async () => (await window.reader.inspect(3)).page), 3)
  await page.evaluate(async () => {
    await window.reader.close()
    window.show({ multiple: false, initialPage: 2 })
  })
  await button('导入第 2 页').waitFor()
  assert.equal(await page.getByLabel('批量选页').count(), 0)
  await click('导入第 2 页')
  assert.deepEqual(await page.evaluate(() => window.pages), [2])
  const locked = new jsPDF({ encryption: { userPassword: 'fixture' } }).output('arraybuffer')
  const read = bytes => page.evaluate(input => window.api.inspectPdf(new Blob([new Uint8Array(input)])), bytes)
  await assert.rejects(read([...new Uint8Array(locked)]), /密码保护/)
  await assert.rejects(read([1, 2, 3]), /无法读取 PDF/)
  await page.waitForFunction(() => !document.querySelector('dialog'))
  assert.deepEqual(external, [])
  console.log('PASS · offline PDF crop, rotation, alpha, fonts, clipped zoom, page selection and invalid sources')

  // Follow the same page through actual import, replacement, history and storage.
  await context.setOffline(false)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open()
  const upload = (data = bytes) => el('input[type=file]').first().setInputFiles({
    name: 'DSC.pdf', mimeType: 'application/pdf', buffer: Buffer.from(data),
  })
  await upload(locked)
  await el('.toast').filter({ hasText: '密码保护' }).waitFor()
  await upload([1, 2, 3])
  await el('.toast').filter({ hasText: '无法读取 PDF' }).waitFor()
  assert.equal(await el('.asset-entry').count(), 0)
  await upload()
  await page.getByLabel('批量选页').check()
  await input.fill('2，1')
  await click('导入 2 页')
  await thumb(1).waitFor()
  await upload()
  await click('导入第 1 页')
  await thumb(2).waitFor()
  assert.deepEqual(await el('.asset-name').allTextContents(), ['P2 · DSC.pdf', 'P1 · DSC.pdf', 'P1 · DSC.pdf'])
  await thumb(0).press('Enter')
  const before = await record()
  const tile = doc => doc.columns[0].tiles[0]
  assert.equal(tile(before).assetId, before.poolAssetIds[0])
  await click('更换 PDF 页面')
  assert.equal(await page.getByLabel('预览页码').inputValue(), '2')
  await click('下一页')
  await click('导入第 3 页')
  await thumb(3).waitFor()
  const changed = await record()
  assert.equal(tile(changed).assetId, changed.poolAssetIds[3])
  assert.equal(tile(changed).id, tile(before).id)
  assert.equal((await record('asset:' + tile(changed).assetId)).pdf.page, 3)
  await undo()
  assert.deepEqual(await record(), before)
  await redo()
  assert.deepEqual(await record(), changed)
  await reload()
  assert.deepEqual(await record(), changed)
  assert.equal(await el('.asset-name').last().textContent(), 'P3 · DSC.pdf')
  console.log('PASS · duplicate PDF imports, page replacement, undo/redo and saved-page restoration')
  await el('[data-tile]').first().click()
  await click('插入小图')
  await click('选择素材 P2 · DSC.pdf')
  const pair = tile(await record())
  await click('更换小图 PDF 页面')
  assert.equal(await page.getByLabel('预览页码').inputValue(), '2')
  await click('上一页')
  await click('导入第 1 页')
  await thumb(4).waitFor()
  const revised = tile(await record())
  assert.equal(revised.assetId, pair.assetId)
  assert.equal(revised.insets[0].id, pair.insets[0].id)
  assert.equal((await record('asset:' + revised.insets[0].assetId)).pdf.page, 1)
  await undo()
  assert.deepEqual(tile(await record()), pair)
  console.log('PASS · changing the PDF page of an independent inset leaves its main panel intact')
  await click('清空工程')
  await el('dialog .destructive').click()
  await reload()
  const originals = () => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('CollageFlow')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      const keys = await new Promise((resolve, reject) => {
        const req = db.transaction('workspace').objectStore('workspace').getAllKeys()
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      return keys.filter(k => k.startsWith('original:'))
    } finally { db.close() }
  })
  await upload()
  await page.getByLabel('批量选页').check()
  await click('全选')
  await click('导入 3 页')
  await thumb(2).waitFor()
  assert.equal((await originals()).length, 1)
  await thumb(0).hover()
  await click('移除素材 P1 · DSC.pdf')
  await reload()
  assert.deepEqual(await el('.asset-name').allTextContents(), ['P2 · DSC.pdf', 'P3 · DSC.pdf'])
  assert.equal((await originals()).length, 1)
  await thumb(0).press('Enter')
  await click('更换 PDF 页面')
  await click('上一页')
  await click('导入第 1 页')
  await thumb(2).waitFor()
  assert.equal((await originals()).length, 1)
  await click('清空工程')
  await el('dialog .destructive').click()
  await reload()
  assert.deepEqual(await originals(), [])
  console.log('PASS · share a file across pages and collect only after removing its last view')
} finally {
  await rm(dir, { recursive: true, force: true })
  await finish()
}
