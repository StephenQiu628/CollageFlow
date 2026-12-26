import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { crc32 } from 'node:zlib'
import { click, el, finish, graphic, open, page, snap, upload } from './driver.mjs'

const modal = page.getByRole('dialog')
const option = name => modal.getByRole('button', { name, exact: true })
const choose = name => option(name).click()
const field = name => modal.getByLabel(name, { exact: true })
const dimensions = () => modal.locator('.export-summary strong').textContent()
const saved = () => page.waitForFunction(() => document.querySelector('.save-state')?.textContent.includes('已保存到本机'))

async function download(width, height, type) {
  assert.equal(await dimensions(), width + ' × ' + height + ' px')
  const ready = page.waitForEvent('download', { timeout: 16000 })
  await choose('下载图片')
  const file = await ready
  try {
    assert.equal(await file.failure(), null)
    const bytes = await readFile(await file.path())
    const decoded = await page.evaluate(async ([data, mime]) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: mime }))
      const result = [image.width, image.height]
      image.close()
      return result
    }, [[...bytes], type])
    assert.deepEqual(decoded, [width, height])
    await saved()
    return bytes
  } finally {
    await file.delete()
  }
}

function readPng(bytes, ppi) {
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
  let count = 0
  let imageSeen = false
  for (let pos = 8; pos < bytes.length;) {
    const length = bytes.readUInt32BE(pos)
    const name = bytes.toString('ascii', pos + 4, pos + 8)
    if (name === 'IDAT') imageSeen = true
    if (name === 'pHYs') {
      count++
      assert.equal(imageSeen, false)
      assert.equal(length, 9)
      assert.equal(bytes.readUInt32BE(pos + 8), Math.round(ppi / 0.0254))
      assert.equal(bytes.readUInt32BE(pos + 12), Math.round(ppi / 0.0254))
      assert.equal(bytes[pos + 16], 1)
      assert.equal(bytes.readUInt32BE(pos + 17), crc32(bytes.subarray(pos + 4, pos + 17)))
    }
    pos += length + 12
  }
  assert.equal(count, 1)
}

function readJpeg(bytes, ppi) {
  assert.deepEqual([...bytes.subarray(0, 4)], [255,216,255,224])
  assert.equal(bytes.toString('ascii', 6, 11), 'JFIF\0')
  assert.equal(bytes[13], 1)
  assert.equal(bytes.readUInt16BE(14), ppi)
  assert.equal(bytes.readUInt16BE(16), ppi)
}

try {
  await open()
  await click('1 栏')
  for (const name of ['外边距', '圆角']) {
    const input = page.getByLabel(name + '数值', { exact: true })
    await input.fill('0')
    await input.press('Enter')
  }
  await upload([await graphic('print-source.png', 1500, 750)])
  await click('自动分配素材池')
  await saved()
  await click('导出高清大图')
  assert.equal(await option('按像素').getAttribute('aria-pressed'), 'true')
  await choose('按版面')
  assert.equal(await dimensions(), '2126 × 1063 px')
  assert.match(await el('.preflight').textContent(), /放大/)
  const mm = field('导出版面宽度')
  const density = field('导出分辨率')
  for (const value of ['', '0', '9', '1001']) {
    await mm.fill(value)
    assert.equal(await option('下载图片').isDisabled(), true)
  }
  await choose('85 mm')
  for (const value of ['', '0', '2.5', '65536']) {
    await density.fill(value)
    assert.equal(await option('下载图片').isDisabled(), true)
  }
  await choose('300 ppi')
  assert.equal(await el('.preflight').count(), 0)
  assert.match(await el('.export-summary').textContent(), /2\.00:1/)
  await choose('WebP')
  assert.match(await el('.print-note').textContent(), /不写入/)
  await choose('PNG')
  await snap('print')
  await page.setViewportSize({ width: 375, height: 700 })
  assert.ok(await modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  await snap('print-mobile')
  await page.setViewportSize({ width: 1440, height: 900 })
  readPng(await download(1004, 502, 'image/png'), 300)
  console.log('PASS · physical width and resolution validation, PNG pHYs, CRC and decoded dimensions')

  await page.reload({ waitUntil: 'networkidle' })
  await click('导出高清大图')
  assert.equal(await option('按版面').getAttribute('aria-pressed'), 'true')
  assert.equal(await mm.inputValue(), '85')
  await mm.fill('101.6')
  await choose('600 ppi')
  await choose('JPG')
  readJpeg(await download(2400, 1200, 'image/jpeg'), 600)
  await click('导出高清大图')
  await density.fill('450')
  await choose('PNG')
  readPng(await download(1800, 900, 'image/png'), 450)
  console.log('PASS · 600 ppi JFIF, custom mm and 450 ppi, persisted print mode')

  await click('导出高清大图')
  await mm.fill('170')
  await choose('取消')
  await click('导出高清大图')
  assert.equal(await mm.inputValue(), '101.6')
  await choose('按像素')
  await choose('1200')
  await download(1200, 600, 'image/png')
  await page.reload({ waitUntil: 'networkidle' })
  await click('导出高清大图')
  assert.equal(await option('按像素').getAttribute('aria-pressed'), 'true')
  await choose('按版面')
  assert.equal(await mm.inputValue(), '101.6')
  assert.equal(await density.inputValue(), '450')
  await choose('取消')
  console.log('PASS · cancelled settings discarded, pixel mode remembered, physical baseline retained')
} catch (error) {
  await snap('failed-print')
  throw error
} finally {
  await finish()
}
