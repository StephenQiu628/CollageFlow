import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'
import { click, finish, graphic, open, page, upload } from './driver.mjs'
import { num, record, reload, saved } from './paper-driver.mjs'

// Match the source at 1:1 so the single-pixel mark in driver.graphic is an
// independent check that neither the proof nor the TIFF uses a thumbnail.
const width = 2400, height = 1200, widthMm = 101.6, ppi = 600
const dialog = page.getByRole('dialog')
const option = name => dialog.getByRole('button', { name, exact: true })
const field = name => dialog.getByLabel(name, { exact: true })
const quality = dialog.getByRole('slider', { name: '导出质量', exact: true })
const palette = ['f01625', '17c34f', '1747cd', 'eeb11c', '050809'].map(hex => Buffer.from(hex, 'hex'))

function verifyTiff(bytes) {
  assert.deepEqual([...bytes.subarray(0, 4)], [73, 73, 42, 0])
  const ifd = bytes.readUInt32LE(4)
  const count = bytes.readUInt16LE(ifd)
  const tags = new Map()
  let pos = ifd + 2
  for (let i = 0; i < count; i++, pos += 12) {
    const id = bytes.readUInt16LE(pos)
    const type = bytes.readUInt16LE(pos + 2)
    const n = bytes.readUInt32LE(pos + 4)
    const size = { 3: 2, 4: 4, 5: 8 }[type]
    assert.ok(size && n > 0 && n <= height)
    const at = size * n <= 4 ? pos + 8 : bytes.readUInt32LE(pos + 8)
    assert.ok(at + size * n <= bytes.length)
    tags.set(id, Array.from({ length: n }, (_, j) => {
      const p = at + j * size
      if (type === 3) return bytes.readUInt16LE(p)
      return bytes.readUInt32LE(p) / (type === 5 ? bytes.readUInt32LE(p + 4) : 1)
    }))
  }
  assert.equal(bytes.readUInt32LE(pos), 0, 'only one TIFF page')
  for (const [tag, expected] of [
    [256, width], [257, height], [259, 8], [262, 2], [274, 1], [277, 3],
    [282, ppi], [283, ppi], [284, 1], [296, 2],
  ]) assert.deepEqual(tags.get(tag), [expected], 'TIFF tag ' + tag)
  assert.deepEqual(tags.get(258), [8, 8, 8])
  const offsets = tags.get(273), lengths = tags.get(279)
  const [rows] = tags.get(278)
  assert.ok(offsets.length > 1)
  assert.equal(offsets.length, Math.ceil(height / rows))
  assert.equal(lengths.length, offsets.length)

  function expectedRow(index) {
    return Buffer.alloc(width * 3)
      .fill(palette[index], 0, width * 3 / 2)
      .fill(palette[index + 1], width * 3 / 2)
  }
  const top = expectedRow(0), bottom = expectedRow(2)
  const marked = Buffer.from(top)
  palette[4].copy(marked, 27 * 3)
  let y = 0
  for (const [i, offset] of offsets.entries()) {
    const end = offset + lengths[i]
    assert.ok(lengths[i] > 0 && offset > pos && end <= (offsets[i + 1] ?? bytes.length))
    const strip = inflateSync(bytes.subarray(offset, end))
    const n = Math.min(rows, height - y)
    assert.equal(strip.length, n * width * 3)
    for (let row = 0; row < n; row++, y++) {
      const expected = y >= 11 && y < 52 ? marked : y < height / 2 ? top : bottom
      assert.ok(strip.subarray(row * width * 3, (row + 1) * width * 3).equals(expected), 'RGB row ' + y)
    }
  }
  assert.equal(y, height)
  console.log('PASS · downloaded RGB TIFF', width, height, ppi + ' ppi,', offsets.length, 'strips, all pixels match')
}

async function verifyDialog() {
  assert.equal(await option('按版面').getAttribute('aria-pressed'), 'true')
  assert.equal(await option('TIFF').getAttribute('aria-pressed'), 'true')
  assert.equal(await field('导出版面宽度').inputValue(), String(widthMm))
  assert.equal(await field('导出分辨率').inputValue(), String(ppi))
  assert.equal(await dialog.locator('.export-summary strong').textContent(), width + ' × ' + height + ' px')
  assert.equal(await quality.count(), 0)
  assert.equal(await field('导出质量数值').count(), 0)
}

try {
  await open()
  await click('1 栏')
  await num('外边距', 0)
  await num('圆角', 0)
  await upload([await graphic('tiff-source.png', width, height)])
  await click('自动分配素材池')
  await saved()
  await click('导出高清大图')
  await option('按版面').click()
  await field('导出版面宽度').fill(String(widthMm))
  await option('600 ppi').click()
  await option('JPG').click()
  assert.equal(await quality.count(), 1)
  await option('TIFF').click()
  await verifyDialog()
  await option('校对成图').click()
  const proof = dialog.getByRole('img', { name: '导出图片预览' })
  await proof.waitFor({ timeout: 16000 })
  assert.match(await dialog.locator('.proof-top').textContent(), /2400 × 1200 px.*TIFF.*101\.6 mm.*600 ppi/)
  await option('100%').click()
  const details = await proof.evaluate(async image => {
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 3
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 26, 33, 3, 1, 0, 0, 3, 1)
    return { size: [image.naturalWidth, image.naturalHeight], row: [...ctx.getImageData(0, 0, 3, 1).data] }
  })
  assert.deepEqual(details.size, [width, height])
  assert.deepEqual(details.row, [...palette[0], 255, ...palette[4], 255, ...palette[0], 255])
  console.log('PASS · TIFF proof at 100% preserves the one-pixel mark and hides JPEG quality controls')

  const waiting = page.waitForEvent('download', { timeout: 16000 })
  await option('下载图片').click()
  const download = await waiting
  try {
    assert.equal(await download.failure(), null)
    assert.match(download.suggestedFilename(), /2400x1200\.tif$/i)
    verifyTiff(await readFile(await download.path()))
  } finally { await download.delete() }
  await reload()
  const { settings } = await record()
  assert.equal(settings.exportFormat, 'image/tiff')
  assert.equal(settings.exportWidth, width)
  assert.equal(settings.exportMode, 'print')
  assert.deepEqual(settings.print, { widthMm, ppi })
  await click('导出高清大图')
  await verifyDialog()
  await option('按像素').click()
  await option('3600').click()
  const pixelSummary = /900 ppi 约 101\.6 × 50\.8 mm/
  assert.match(await dialog.locator('.export-summary').textContent(), pixelSummary)
  await page.getByLabel('TIFF 色彩模式').selectOption('gray')
  await page.getByLabel('TIFF 压缩').selectOption('none')
  await option('校对成图').click()
  const sample = await proof.evaluate(async img => {
    await img.decode()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(img, 1, 1, 1, 1, 0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data]
  })
  const gray = Math.round(.299 * palette[0][0] + .587 * palette[0][1] + .114 * palette[0][2])
  assert.match(await dialog.locator('.proof-top').textContent(), pixelSummary)
  assert.deepEqual(sample, [gray, gray, gray, 255])
  const waitGray = page.waitForEvent('download')
  await option('下载图片').click()
  const result = await waitGray
  try {
    const file = await readFile(await result.path())
    const tag = id => {
      for (let p = 10; p < 10 + 12 * file.readUInt16LE(8); p += 12)
        if (file.readUInt16LE(p) === id) return file.readUInt32LE(p + 8)
      throw new Error('missing tag ' + id)
    }
    assert.deepEqual([tag(258),tag(259),tag(262),tag(277)],[8,1,1,1])
    assert.equal(tag(256), 3600)
    for (const id of [282, 283]) {
      const offset = tag(id)
      assert.equal(file.readUInt32LE(offset) / file.readUInt32LE(offset + 4), 900)
    }
    assert.equal(file[file.readUInt32LE(tag(273))], gray)
  } finally { await result.delete() }
  console.log('PASS · grayscale proof matches the single-channel uncompressed TIFF')
  console.log('PASS · refreshed project retains TIFF, physical width and resolution')
} finally {
  await finish()
}
