import assert from 'node:assert/strict'
import { at, base, button, click, context, drag, el, finish, near, open, page, rect, redo, snap, tile, undo, upload } from './driver.mjs'
import { decoded, field, num, record, regions, reload } from './paper-driver.mjs'

const dialog = page.getByRole('dialog', { name: '显微标尺标定', exact: true })
const first = doc => doc.columns[0].tiles[0]
const ruler = doc => first(doc).annotations?.find(mark => mark.calibration)
const initial = { pixels: 600, distance: 12.5, length: 10, unit: 'μm' }
const revised = { pixels: 320, distance: 100, length: 75, unit: 'nm' }
const inputs = { pixels: '标定像素数', distance: '标定长度', length: '标尺长度' }

// The 2400 × 1600 source is twice the dimensions of its downsampled thumbnail.
// A uniform field leaves only the scale bar and its caption as dark pixels.
async function raster(name, width, shade) {
  const encoded = await page.evaluate(({ width, shade }) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = width * 2 / 3
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png').split(',')[1]
  }, { width, shade })
  return { name, mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64') }
}

async function prepare() {
  await click('2 栏')
  await click('网格对齐')
  for (const name of ['间距', '外边距', '圆角']) await num(name, 0)
  const svg = { name: 'vector.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><rect width="600" height="400" fill="white"/></svg>') }
  await upload([await raster('sample.png', 2400, '#d8d8d8'), svg, await raster('replacement.png', 900, '#eeeeee')])
  await click('追加到最短栏 · sample.png')
  await click('追加到最短栏 · vector.svg')
  await click('标注')
  const before = await record()
  await click('显微标尺')
  await dialog.waitFor()
  // Neither the vector panel nor an unused raster should be available.
  const ids = await field('标尺子图').locator('option').evaluateAll(options => options.map(o => o.value).filter(Boolean))
  assert.deepEqual(ids, [first(before).id])
  assert.equal(await field('标定单位').inputValue(), initial.unit)
  return before
}

async function calibrate(values) {
  await field('标定单位').selectOption(values.unit)
  for (const [key, name] of Object.entries(inputs)) await field(name).fill(String(values[key]))
}

async function measureLine() {
  const source = dialog.locator('.measure-image img')
  await source.evaluate(img => img.decode())
  assert.deepEqual(await source.evaluate(img => [img.naturalWidth,img.naturalHeight]),[2400,1600])
  const pixels = field('标定像素数')
  await pixels.fill('417')
  const line = dialog.locator('.measure-image')
  const before = await rect(line)
  const start = await at(line, .375, .5)
  const end = await at(line, .625, .5)
  await drag(start, end)
  near(Number(await pixels.inputValue()), 600, 0.02)
  await click('放大标定图')
  near((await rect(line)).width, before.width * 2, .1)
  near(Number(await pixels.inputValue()), 600, 0.02)
  const handle = button('标定终点')
  const target = await at(line, .65, .575)
  await drag(await at(handle), target)
  near(Number(await pixels.inputValue()), Math.hypot(660,120), .02)
  await handle.press('ArrowRight')
  near(Number(await pixels.inputValue()), Math.hypot(661,120), .02)
  await snap('scale-measure')
  for (let i=0; i<3; i++) await click('撤销测量')
  assert.equal(await pixels.inputValue(), '417')
  await click('标定图适应窗口')
  await drag(await at(line,.1,.25), await at(line,.4,.65))
  near(Number(await pixels.inputValue()), Math.hypot(720,640), .02)
  await pixels.fill('320')
  await handle.waitFor({ state: 'detached' })
  assert.equal(await button('撤销测量').isDisabled(),true)
  assert.equal(await pixels.inputValue(),'320')
  for (const [width,height] of [[1280,650],[375,690]]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(100)
    const add = await rect(button('添加标尺'))
    assert.ok(add.x >= 0 && add.x+add.width <= width && add.y+add.height <= height)
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth+1))
    await snap('scale-'+width)
  }
  await page.setViewportSize({width:1440,height:900})
  console.log('PASS · full source calibration, diagonal, zoom, pointer and keyboard refinement, undo and manual override')
}

async function verifyLocked(id) {
  assert.equal(await field('选择标注').inputValue(), id)
  assert.equal(await el('.mark-handle').count(), 0)
  const owner = field('标注归属')
  if (await owner.count()) assert.equal(await owner.isDisabled(), true)
  assert.ok(await button('修改标定').isEnabled())
}

async function exportBar(label, expected, frameWidth, frameHeight, height = frameHeight) {
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  assert.deepEqual(await decoded(), [1200, height])
  // Measure the longest continuous dark run in each row of the actual PNG.
  // No app geometry or serialized endpoints are used to infer bar width.
  const bars = await page.evaluate(({ width, height }) => {
    const ctx = window.checkExport
    const data = ctx.getImageData(0, 0, width, height).data
    const rows = []
    for (let y = 0; y < height; y++) {
      let count = 0, longest = 0, start = 0
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4
        count = Math.max(data[p], data[p + 1], data[p + 2]) < 128 ? count + 1 : 0
        if (count > longest) {
          longest = count
          start = x - count + 1
        }
      }
      if (longest < 60) continue
      // A fractional x can leave dark-gray pixels on both ends. Integrate
      // their coverage against the white backing (#111 ink) on full rows.
      let coverage = 0
      for (let x = start - 1; x <= start + longest; x++) {
        coverage += (255 - data[(y * width + x) * 4]) / (255 - 17)
      }
      rows.push({ x: start, y, width: longest, coverage })
    }
    return rows
  }, { width: frameWidth, height: frameHeight })
  if (expected === 0) {
    assert.deepEqual(bars, [])
    return
  }
  assert.ok(bars.length >= 3 && bars.length <= 4, label + ' · expected a solid 1.5 pt bar at 1200 px and 180 mm')
  const top = bars[0]
  for (const [i, bar] of bars.entries()) {
    assert.equal(bar.y, top.y + i)
    near(bar.width, expected, 1.1)
    near(bar.x, top.x, 1.1)
  }
  assert.ok(top.x >= 0 && top.x < frameWidth / 4 && top.y > frameHeight * 0.7, label + ' · lower left placement')
  const [caption] = await regions([[0, top.y - 50, frameWidth, 50]])
  assert.ok(caption.count > 30 && caption.h > 8, label + ' · the length and unit should sit above the bar')
  near(caption.x + caption.w / 2, top.x + top.width / 2, 4)
  const length = Math.max(...bars.map(row => row.coverage))
  near(length, expected, 0.1)
  console.log('PASS ·', label, 'measured', length.toFixed(2), 'px, expected', expected, 'px')
  return top
}

async function addScale(before) {
  const add = button('添加标尺')
  assert.equal(await add.isDisabled(), true)
  assert.match(await dialog.innerText(), /原图 2400 × 1600 px/)
  await calibrate({ ...initial, pixels: 3000 })
  assert.equal(await add.isDisabled(), true)
  assert.match(await dialog.getByRole('alert').innerText(), /对角线/)
  await calibrate({ ...initial, distance: 0 })
  assert.equal(await add.isDisabled(), true)
  await calibrate({ ...initial, length: 100 })
  assert.equal(await add.isDisabled(), true)
  assert.match(await dialog.getByRole('alert').innerText(), /标尺过长/)
  await calibrate(initial)
  assert.deepEqual(await dialog.locator('.scale-readout strong').allTextContents(), ['480 px', '20%'])
  await snap('scale-calibration')
  await add.click()
  await dialog.waitFor({ state: 'detached' })
  const added = await record()
  const mark = ruler(added)
  assert.deepEqual(mark.calibration, initial)
  assert.deepEqual([mark.kind, mark.color, mark.fill, mark.weightPt, mark.sizePt, mark.dash],
    ['line', '#111111', 'white', 1.5, 8, 'solid'])
  assert.equal(added.annotations, undefined)
  await verifyLocked(mark.id)
  await snap('scale')
  await undo()
  assert.deepEqual(await record(), before)
  await redo()
  assert.deepEqual(await record(), added)
  return mark
}

async function testGeometry(mark) {
  // 10 μm = 600 × 10 / 12.5 = 480 native pixels. Only the slot width changes.
  const original = await exportBar('two columns', 120, 600, 400)
  const hit = el('[data-annotation="' + mark.id + '"]')
  const frame = await rect(tile(0))
  const [x, y] = await at(hit)
  await drag([x, y], [x + 35, y - 18])
  await verifyLocked(mark.id)
  const moved = await exportBar('after drag', 120, 600, 400)
  near(moved.x - original.x, 35 * 600 / frame.width, 1.1)
  near(moved.y - original.y, -18 * 400 / frame.height, 1.1)
  await undo()
  assert.deepEqual(ruler(await record()), mark)
  await click('导出高清大图')
  await click('自定义')
  await field('自定义宽度').fill('4')
  assert.match(await el('dialog [role=alert]').innerText(), /标尺不足一个输出像素/)
  assert.equal(await button('下载图片').isDisabled(), true)
  await click('取消')
  await click('1 栏')
  await exportBar('one column', 240, 1200, 800, 1600)
  await click('2 栏')
  await click('排版')
  await tile(0).locator('.tile-surface').click()
  await num('图像缩放', 150)
  await exportBar('150% zoom', 180, 600, 400)
  // A quarter turn puts the 1600-pixel axis across the panel. The bar remains
  // horizontal and should occupy 480 × 600 / 1600 × 1.5 = 270 pixels.
  await click('旋转 90°')
  await exportBar('90° + zoom', 270, 600, 900)
  await click('旋转 90°')
  await exportBar('180° + zoom', 180, 600, 400)
  // A square crop also maps the 1600-pixel axis to 600 pixels before zoom.
  await click('1:1')
  await exportBar('square crop + zoom', 270, 600, 600)
  const cropped = await record()
  assert.deepEqual(ruler(cropped), mark)

  // A previously valid bar no longer fits after a tight crop. It must not
  // silently shrink and misrepresent the calibrated length in a download.
  await click('3:4')
  await num('图像缩放', 300)
  await el('[data-marks]').getByText('标尺需调整', { exact: true }).waitFor()
  await click('导出高清大图')
  assert.match(await el('dialog [role=alert]').innerText(), /sample\.png.*标尺过长/)
  assert.equal(await button('下载图片').isDisabled(), true)
  await click('取消')
  await undo()
  await undo()
  assert.deepEqual(await record(), cropped)
  await reload()
  assert.deepEqual(await record(), cropped)
  return cropped
}

async function updateCalibration(cropped) {
  const mark = ruler(cropped)
  await click('标注')
  await field('选择标注').selectOption(mark.id)
  await verifyLocked(mark.id)
  await click('修改标定')
  assert.equal(await field('标尺子图').isDisabled(), true)
  for (const [key, name] of Object.entries(inputs)) assert.equal(await field(name).inputValue(), String(initial[key]))
  await calibrate(revised)
  assert.deepEqual(await dialog.locator('.scale-readout strong').allTextContents(), ['240 px', '22.5%'])
  await click('取消')
  assert.deepEqual(await record(), cropped)
  await click('修改标定')
  await calibrate(revised)
  await click('更新标尺')
  const updated = await record()
  assert.deepEqual(ruler(updated), { ...mark, calibration: revised })
  await undo()
  assert.deepEqual(await record(), cropped)
  await redo()
  await reload()
  assert.deepEqual(await record(), updated)
  // 75 nm = 320 × 75 / 100 = 240 native pixels, half of the previous span.
  await exportBar('recalibrated 75 nm', 135, 600, 600)
}

async function replacement() {
  // Ordinary red annotations survive a replacement; the instrument
  // calibration must remain tied to the particular source it measured.
  await click('标注')
  await click('随子图')
  await click('绘制箭头')
  await drag(await at(tile(0), 0.5, 0.2), await at(tile(0), 0.8, 0.27))
  const before = await record()
  const arrow = first(before).annotations.find(m => m.kind === 'arrow')
  assert.ok(arrow && ruler(before))
  await click('排版')
  await tile(0).locator('.tile-surface').click()
  await click('替换图片')
  assert.match(await el('.replace-explanation').innerText(), /移除旧标尺.*重新标定/)
  assert.match(await el('.replace-explanation').innerText(), /将保留 1 处标注/)
  await click('选择素材 replacement.png')
  const replaced = await record()
  assert.equal(first(replaced).assetId, before.poolAssetIds[2])
  assert.deepEqual(first(replaced).annotations, [arrow])
  await exportBar('replacement has no scale', 0, 600, 600)
  await undo()
  assert.deepEqual(await record(), before)
  await exportBar('replacement undone', 135, 600, 600)
  console.log('PASS · invalid and oversized calibration, locked owner, crop warning, replacement and single-step undo')
}

try {
  if (base.startsWith('file:')) await context.setOffline(true)
  await open()
  const before = await prepare()
  await measureLine()
  const mark = await addScale(before)
  const cropped = await testGeometry(mark)
  await updateCalibration(cropped)
  await replacement()
} catch (error) {
  await snap('failed-scale')
  throw error
} finally {
  await finish()
}
