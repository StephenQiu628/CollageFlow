import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PDFDocument, PDFName, PDFRawStream, PDFNumber, decodePDFRawStream, degrees, rgb } from 'pdf-lib'
import { click, context, el, finish, graphic, near, open, page, snap, tile, upload } from './driver.mjs'
import { field, reload } from './paper-driver.mjs'

const name = PDFName.of
const commands = stream => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
const file = (title, mimeType, data) => ({ name: title, mimeType, buffer: Buffer.from(data) })

async function input(layered = false) {
  const doc = await PDFDocument.create()
  const p = doc.addPage([390, 340])
  p.setCropBox(35, 20, 320, 290)
  p.setRotation(degrees(90))
  p.node.set(name('UserUnit'), PDFNumber.of(2))
  if (layered) doc.catalog.set(name('OCProperties'), doc.context.obj({ OCGs: [] }))
  for (const [i, color] of [rgb(1,0,0), rgb(0,0,1), rgb(0,0.8,0), rgb(0.9,0.6,0)].entries()) {
    p.drawRectangle({ x: 35 + (i%2)*160, y: 20 + (i>1 ? 145 : 0), width: 160, height: 145, color })
  }
  p.drawText('VECTOR DSC', { x: 70, y: 83, size: 20, color: rgb(1,1,1) })
  doc.addJavaScript('run', 'globalThis.injectTest = true')
  return file('DSC.pdf', 'application/pdf', await doc.save())
}

const chart = file('XRD.svg', 'image/svg+xml',
  '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="460" font-size="18" font-family="Arial">' +
  '<rect width="500" height="460" fill="white"/><g text-anchor="middle" fill="#123445">' +
  '<text x="250" y="60">高分子材料 · 结晶 CO₂</text>' +
  '<text x="250" y="120" font-family="Times New Roman">β-iPP · ΔH · 10 μm</text>' +
  '<text x="50%" y="88%" font-size="125%">ΔT ∘C ∝ ⟨R⟩</text>' +
  '<text x="60 160 350 420" y="270" text-anchor="start">0123</text>' +
  '<text x="250" y="170" font-style="italic">x</text>' +
  '<text x="250" y="220">H<tspan font-size="70%" baseline-shift="sub">2</tspan>O / T' +
  '<tspan font-size="70%" baseline-shift="super">2</tspan> = 10</text></g>' +
  '<path d="M43 381 C140 381 141 130 271 335 C320 389 355 360 457 370" stroke-width="5" ' +
  'stroke="#c94812" fill="none"/></svg>')

async function proof(type) {
  await click('导出高清大图')
  await click(type)
  if (type === 'PDF') {
    await field('导出版面宽度').fill('173.2')
    assert.equal(await field('导出分辨率').count(), 0)
    await snap('pdf-export')
  }
  await click('校对成图')
  await el('.proof-stage img,.export-error').first().waitFor({ timeout: 18000 })
  if (await el('.export-error').count()) assert.fail(await el('.export-error').innerText())
  const pixels = await el('.proof-stage img').evaluate(async img => {
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 650
    canvas.height = Math.round(650 * img.naturalHeight / img.naturalWidth)
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return [...ctx.getImageData(0, 0, canvas.width, canvas.height).data]
  })
  if (type === 'PDF') await snap('pdf-proof')
  const download = page.waitForEvent('download')
  await click('下载图片')
  const item = await download
  assert.ok(item.suggestedFilename().endsWith('.' + type.toLowerCase()))
  const data = await readFile(await item.path())
  await item.delete()
  return { data, pixels }
}

function inspect(doc) {
  const [p] = doc.getPages()
  assert.equal(doc.getPageCount(), 1)
  near(p.getWidth() / 72 * 25.4, 173.2, .00001)
  assert.equal(doc.catalog.has(name('Names')), false)
  const streams = doc.context.enumerateIndirectObjects().map(([,obj]) => obj).filter(obj => obj instanceof PDFRawStream)
  const ofType = t => streams.filter(s => s.dict.get(name('Subtype')) === name(t))
  const forms = ofType('Form').map(commands)
  const images = ofType('Image')
  assert.equal(images.length, 1, 'only the source photo should be raster')
  assert.equal(images[0].dict.get(name('Width')).asNumber(), 1800, 'embed original pixels')
  assert.equal(forms.length, 3, 'original PDF, SVG curve, labels')
  assert.ok(forms.some(f => f.includes('564543544F5220445343')), 'original text survived')
  const plot = forms.find(s => s.includes(' c\n'))
  assert.ok(plot && plot.includes(' Tj'), 'real cubic curves and text')
  const matrices = [...plot.matchAll(/\s([\d.]+) ([\d.]+) Tm\s*</g)].map(m => [Number(m[1]), Number(m[2])])
  const ticks = matrices.filter(([,y]) => y === 270).map(([x]) => x)
  assert.deepEqual(ticks, [60,160,350,420], 'coordinate lists preserve individually positioned ticks')
  const positions = [...plot.matchAll(/\s([\d.]+) Tm\s*</g)].map(m => Number(m[1])).slice(-5)
  assert.equal(positions.length, 5)
  assert.deepEqual([positions[0], positions[2], positions[4]], [220,220,220])
  assert.ok(positions[1] > 220 && positions[3] < 220, 'subscript and superscript retain their own baselines')
  const fonts = doc.context.enumerateIndirectObjects().map(([,obj]) => obj.get?.(name('BaseFont'))?.toString())
  for (const f of ['CFArimo-normal', 'CFArimo-bold', 'CFArimo-italic', 'CFTinos-normal', 'CFFigureSC-normal'])
    assert.ok(fonts.includes('/' + f), 'embedded face ' + f)
}

try {
  page.setDefaultTimeout(11000)
  await context.setOffline(true)
  await open()
  await upload([await input(), chart, await graphic('photo.png', 1800, 1350)])
  await click('一键论文排版')
  await tile(0).click()
  await click('局部放大')
  await reload()
  const pdf = await proof('PDF')
  inspect(await PDFDocument.load(pdf.data))
  assert.equal(await page.evaluate(() => window.injectTest), undefined)
  const png = await proof('PNG')
  near(png.pixels.length, pdf.pixels.length, 650*4+1)
  const overlap = Math.min(png.pixels.length, pdf.pixels.length)
  let difference = 0
  for (let i = 0; i < overlap; i++) difference += Math.abs(png.pixels[i] - pdf.pixels[i])
  assert.ok(difference / overlap < 4, 'mismatched PDF and raster proofs: ' + difference / overlap)
  console.log('PASS · physical PDF, native page rotation and crop, vector zoom, embedded fonts, shifted scripts, full-size photo, offline proof')

  await click('清空工程')
  await el('dialog .destructive').click()
  await upload([await input(true)])
  await click('一键论文排版')
  await click('导出高清大图')
  await click('PDF')
  await click('校对成图')
  await el('.export-error').waitFor()
  assert.match(await el('.export-error').innerText(), /可选图层/)
  await click('取消')
  assert.equal(await el('[data-tile]').count(), 1)
  console.log('PASS · a layered source cannot be exported with hidden PDF data unexpectedly visible')
} finally { await finish() }
