import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'
import { button, click, el, finish, open, page, redo, snap, tile, undo } from './driver.mjs'
import { field, num, record, reload, saved } from './paper-driver.mjs'

const width = 1600, height = 800
function stack() {
  // Two Deflate pages with independent black points and a mark narrower than
  // the thumbnail. Constructed without the app's codec.
  const layers = [[2000, 1700, 1400, 1100, 800], [100, 500, 900, 1300, 1700]].map(levels => {
    const raw = Buffer.alloc(width * height * 2)
    for (let x = 0; x < width; x++) raw.writeUInt16LE(levels[Math.floor(x * 5 / width)], x * 2)
    for (let y = 1; y < height; y++) raw.copy(raw, y * width * 2, 0, width * 2)
    raw.writeUInt16LE(700, (33 * width + 27) * 2)
    return deflateSync(raw)
  })
  const header = Buffer.from([73, 73, 42, 0, 8, 0, 0, 0])
  const parts = [header]
  let pos = 8
  for (const [i, compressed] of layers.entries()) {
    const data = pos + 6 + 9 * 12
    const tags = [[256, width], [257, height], [258, 16], [259, 8], [262, 1], [273, data],
      [277, 1], [278, height], [279, compressed.length]]
    const ifd = Buffer.alloc(data - pos)
    ifd.writeUInt16LE(tags.length)
    tags.forEach(([tag, value], j) => {
      const offset = 2 + j * 12
      ifd.writeUInt16LE(tag, offset)
      ifd.writeUInt16LE(tag === 273 || tag === 279 ? 4 : 3, offset + 2)
      ifd.writeUInt32LE(1, offset + 4)
      ifd.writeUInt32LE(value, offset + 8)
    })
    pos = data + compressed.length + compressed.length % 2
    if (i === 0) ifd.writeUInt32LE(pos, ifd.length - 4)
    parts.push(ifd, compressed, Buffer.alloc(compressed.length % 2))
  }
  return { name: 'microscope.TIF', mimeType: 'image/tiff', buffer: Buffer.concat(parts) }
}

// A tiny uncompressed sample lets each compatibility condition vary alone.
function sample(bits, color) {
  const channels = color === 2 ? 3 : 1
  const pixels = Buffer.alloc(3 * channels * bits / 8)
  for (let i = 0; i < channels * 3; i++) {
    pixels.writeUIntLE(25 + 80 * Math.floor(i / channels), i * bits / 8, bits / 8)
  }
  const values = 8 + 6 + 7 * 12
  const data = values + (channels === 3 ? 6 : 0)
  const header = Buffer.alloc(data)
  header.set([73, 73, 42, 0, 8, 0, 0, 0, 7])
  const tags = [[256, 3], [257, 1], [258, channels === 3 ? values : bits],
    [262, color], [273, data], [277, channels], [279, pixels.length]]
  tags.forEach(([tag, value], i) => {
    const at = 10 + i * 12
    header.writeUInt16LE(tag, at)
    header.writeUInt16LE(3, at + 2)
    header.writeUInt32LE(tag === 258 ? channels : 1, at + 4)
    header.writeUInt32LE(value, at + 8)
  })
  if (channels === 3) for (let c = 0; c < 3; c++) header.writeUInt16LE(bits, values + c * 2)
  return { name: 'sample-' + bits + '-' + color + '.tif', mimeType: 'image/tiff', buffer: Buffer.concat([header, pixels]) }
}

const startImport = async source => {
  await el('input[type=file]').first().setInputFiles(source)
  await field('黑点').waitFor()
}
const cancelImport = async () => {
  await click('取消')
  await el('.tiff-import').waitFor({ state: 'hidden' })
}
const readPreview = () => el('.tiff-stage canvas').evaluate(canvas => {
  const ctx = canvas.getContext('2d')
  return [0.1, 0.3, 0.5, 0.7, 0.9].map(x => ctx.getImageData(Math.floor(x * canvas.width), 10, 1, 1).data[0])
})

function checkExport(bytes) {
  const ifd = bytes.readUInt32LE(4)
  const n = bytes.readUInt16LE(ifd)
  const values = new Map()
  for (let i = 0; i < n; i++) {
    const at = ifd + 2 + i * 12
    values.set(bytes.readUInt16LE(at), bytes.readUInt32LE(at + 8))
  }
  for (const [key, value] of [[256, width], [257, height], [258, 8], [259, 1], [262, 1], [277, 1]]) {
    assert.equal(values.get(key), value, 'gray TIFF tag ' + key)
  }
  const firstStrip = bytes.readUInt32LE(values.get(273))
  assert.ok(values.get(278) > 33 && values.get(278) < height)
  const sample = x => bytes[firstStrip + 33 * width + x]
  assert.deepEqual([26, 27, 28, 480, 800, 1120, 1440].map(sample), [0, 64, 0, 0, 128, 255, 255])
}

const edit = async () => {
  await tile(0).locator('.tile-surface').click()
  await click('调整 TIFF 显示')
  await field('黑点').waitFor()
}

try {
  await open()
  await click('1 栏')
  await num('外边距', 0)
  await num('圆角', 0)
  const source = stack()
  await startImport(source)
  assert.equal(await el('.tiff-reuse').count(), 0)
  assert.equal(await field('TIFF 页码').inputValue(), '1')
  assert.equal(await field('白点').inputValue(), '2000')
  await field('黑点').fill('880')
  await field('白点').fill('1850')
  await click('下一页')
  await el('.tiff-mapping').filter({ hasText: '100 – 1700' }).waitFor()
  await click('上一页')
  await el('.tiff-mapping').filter({ hasText: '880 – 1850' }).waitFor()
  assert.equal(await el('.tiff-reuse').count(), 0, 'unconfirmed page drafts are not presets')
  await click('下一页')
  await el('.tiff-mapping').filter({ hasText: '100 – 1700' }).waitFor()
  assert.match(await el('.tiff-notice').innerText(), /共 2 页.*第 2 页/)
  await click('完整范围')
  assert.equal(await field('白点').inputValue(), '65535')
  assert.equal(await field('白点滑块').getAttribute('max'), '65535')
  await click('自动拉伸')
  assert.equal(await field('黑点').inputValue(), '100')
  assert.ok(Number(await field('白点滑块').getAttribute('max')) < 2000, 'sliders adapt to 12-bit sensor data')
  await snap('tiff-import')
  await page.setViewportSize({ width: 390, height: 760 })
  assert.ok(await el('dialog').evaluate(node => node.scrollWidth <= node.clientWidth))
  const levels = await field('白点').boundingBox()
  assert.ok(levels.y + levels.height < (await el('.tiff-import .dialog-foot').boundingBox()).y)
  await snap('tiff-import-compact')
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('导入此页')
  await el('.asset-entry').first().waitFor()
  await click('自动分配素材池')
  const original = (await record()).columns[0].tiles[0]
  const initial = { bits: 16, pages: 2, page: 2, black: 100, white: 1700 }
  assert.deepEqual((await record('asset:' + original.assetId)).tiff, initial)
  assert.equal(await record('original:' + original.assetId), source.buffer.toString())
  await edit()
  assert.equal(await field('TIFF 页码').inputValue(), '2')
  await field('黑点').fill('1700')
  assert.ok(await button('应用调整').isDisabled())
  await field('黑点').fill('500')
  await field('白点').fill('1300')
  assert.match(await el('.tiff-warning').innerText(), /截为黑或白/)
  assert.deepEqual(await readPreview(), [0, 0, 128, 255, 255])
  await click('应用调整')
  await el('.asset-entry').nth(1).waitFor()
  const adjusted = (await record()).columns[0].tiles[0]
  assert.notEqual(adjusted.assetId, original.assetId)
  assert.deepEqual((await record('asset:' + adjusted.assetId)).tiff, { ...initial, black: 500, white: 1300 })
  await undo()
  assert.deepEqual((await record()).columns[0].tiles[0], original)
  await redo()
  assert.deepEqual((await record()).columns[0].tiles[0], adjusted)
  const second = { ...source, name: 'microscope-2.tif' }
  await startImport(second)
  assert.equal(await field('黑点').inputValue(), '700', 'default levels come from this page')
  assert.equal(await field('白点').inputValue(), '2000')
  await page.setViewportSize({ width: 340, height: 700 })
  await click('沿用上次 500–1300')
  assert.equal(await field('TIFF 页码').inputValue(), '1')
  assert.equal(await field('黑点').inputValue(), '500')
  assert.equal(await field('白点').inputValue(), '1300')
  assert.ok(Number(await field('黑点滑块').getAttribute('min')) < 500, 'include the comparison black point')
  assert.ok(Number(await field('白点滑块').getAttribute('max')) < 3000, 'keep narrow signals readable')
  assert.match(await el('.tiff-warning').innerText(), /截为黑或白/)
  assert.deepEqual(await readPreview(), [255, 255, 255, 191, 96])
  assert.ok(await el('dialog').evaluate(node => node.scrollWidth <= node.clientWidth))
  assert.ok(await el('.tiff-presets button').evaluateAll(nodes => nodes.every(n => n.scrollWidth <= n.clientWidth + 1)))
  await snap('tiff-reuse-compact')
  await page.setViewportSize({ width: 1440, height: 900 })
  await field('黑点').fill('810')
  await cancelImport()
  for (const incompatible of [sample(8, 1), sample(16, 2), sample(16, 0)]) {
    await startImport(incompatible)
    assert.equal(await el('.tiff-reuse').count(), 0, 'do not share levels with ' + incompatible.name)
    await cancelImport()
  }
  await startImport(second)
  assert.equal(await button('沿用上次 500–1300').count(), 1, 'cancel must not overwrite previous levels')
  await cancelImport()
  await reload()
  await edit()
  assert.equal(await el('.tiff-reuse').count(), 0, 'session levels should not survive reload')
  assert.equal(await field('黑点').inputValue(), '500')
  assert.equal(await field('白点').inputValue(), '1300')
  await click('取消')
  await saved()
  await click('导出高清大图')
  await click('按像素')
  await click('自定义')
  await field('自定义宽度').fill(String(width))
  await click('TIFF')
  await field('TIFF 色彩模式').selectOption('gray')
  await field('TIFF 压缩').selectOption('none')
  const pending = Promise.race([
    page.waitForEvent('download', { timeout: 16000 }),
    el('.export-error').innerText({ timeout: 16000 }).then(message => { throw new Error(message) }),
  ])
  await click('下载图片')
  const download = await pending
  try {
    assert.equal(await download.failure(), null)
    checkExport(await readFile(await download.path()))
  } finally { await download.delete() }
  console.log('PASS · 16-bit TIFF page selection, preserved source, levels, undo/redo, reload and exact full-resolution grayscale export')
  await tile(0).click()
  await click('插入小图')
  await el('.picker-grid button').first().click()
  const pair = (await record()).columns[0].tiles[0]
  await click('调整小图 TIFF 显示')
  await field('黑点').fill('240')
  await click('应用调整')
  await el('.asset-entry').nth(2).waitFor()
  const revised = (await record()).columns[0].tiles[0]
  assert.equal(revised.assetId, adjusted.assetId)
  assert.equal(revised.insets[0].id, pair.insets[0].id)
  assert.equal((await record('asset:' + revised.insets[0].assetId)).tiff.black, 240)
  await undo()
  assert.deepEqual((await record()).columns[0].tiles[0], pair)
  console.log('PASS · adjusting a 16-bit inset is independent and undoable')
  const insetLevels = (await record('asset:' + revised.insets[0].assetId)).tiff
  const originalName = (await record('library:1')).current.name
  await click('本机工程')
  await click('新建工程')
  await field('工程名称').fill('Second figure')
  await click('创建并打开')
  await el('dialog').waitFor({ state: 'hidden' })
  await saved()
  await startImport(second)
  assert.equal(await el('.tiff-reuse').count(), 0, 'a new project must have no previous levels')
  await click('导入此页')
  await el('.asset-entry').first().waitFor()
  await saved()
  await click('本机工程')
  await click('打开工程 ' + originalName)
  await el('dialog').waitFor({ state: 'hidden' })
  await saved()
  await startImport(second)
  assert.equal(await button('沿用上次 240–' + insetLevels.white).count(), 1, 'restored project has its own last confirmed levels')
  await cancelImport()
  console.log('PASS · per-page drafts and opt-in session levels respect bit depth, color model, polarity, cancellation, project switch and reload')
} finally { await finish() }
