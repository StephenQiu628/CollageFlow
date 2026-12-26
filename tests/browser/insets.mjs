import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  at, click, drag, el, finish, graphic, near, open, page, rect, redo, snap, tile, undo, upload,
} from './driver.mjs'

const byLabel = text => page.getByLabel(text, { exact: true })
const saved = () => page.waitForFunction(() => document.querySelector('.save-state')?.textContent.includes('已保存到本机'))
const local = el('.inset-photo').first()
const source = el('.inset-source').first()
async function number(name, value) {
  const input = byLabel(name + '数值')
  await input.fill(String(value))
  await input.press('Enter')
}
async function translate(target, dx, dy) {
  const [x, y] = await at(target)
  await drag([x, y], [x + dx, y + dy])
}
async function sample(points) {
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  const ready = page.waitForEvent('download', { timeout: 16000 })
  await click('下载图片')
  const file = await ready
  try {
    assert.equal(await file.failure(), null)
    const bytes = await readFile(await file.path())
    const data = await page.evaluate(async ([bytes, points]) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
      const c = document.createElement('canvas')
      c.width = image.width; c.height = image.height
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(image, 0, 0)
      image.close()
      return {
        size: [c.width, c.height],
        samples: points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)),
      }
    }, [[...bytes], points])
    assert.deepEqual(data.size, [1200, 1200])
    return data.samples
  } finally {
    await file.delete()
  }
}

try {
  await open()
  await click('1 栏')
  await number('外边距', 0)
  await number('圆角', 0)
  await upload([await graphic('main.png', 1200, 900), await graphic('separate.png', 600, 300)])
  await click('追加到最短栏 · main.png')
  await tile(0).locator('.tile-surface').click()
  await click('局部放大')
  const parent = await rect(tile(0))
  const start = await rect(local)
  near(start.width / parent.width, 0.34, 0.002)
  await translate(local, -80, -60)
  near((await rect(local)).x, start.x - 80, 1.2)
  near((await rect(local)).y, start.y - 60, 1.2)
  await undo()
  near((await rect(local)).x, start.x)
  await redo()
  near((await rect(local)).x, start.x - 80, 1.2)
  await local.click()
  await translate(el('.inset-resize'), -40, -30)
  near((await rect(local)).width, start.width - 40, 1.2)
  near((await rect(local)).x, start.x - 80, 1.2)
  const focus = await rect(source)
  await translate(source, 35, -21)
  near((await rect(source)).x, focus.x + 35, 1.2)
  near((await rect(source)).y, focus.y - 21, 1.2)
  console.log('PASS · move, grouped undo/redo, anchored resize and drag the source region')

  await click('1:1')
  await click('旋转 90°')
  await local.click()
  for (const [name, value] of [
    ['小图宽度', 40], ['放大倍率', 4], ['小图横向', 100], ['小图纵向', 100],
    ['取景横向', 0], ['取景纵向', 0], ['边框粗细', 4],
  ]) await number(name, value)
  await byLabel('小图边框颜色').fill('#000000')
  const frame = await rect(tile(0))
  near((await rect(source)).width / frame.width, 0.1, 0.002)
  near((await rect(local)).width / frame.width, 0.4, 0.002)
  const black = [0,0,0,255], blue = [23,71,205,255], green = [23,195,79,255], red = [240,22,37,255]
  await snap('inset-region')
  const samples = await sample([[960,960], [721,840], [60,1], [420,420], [440,420], [680,800]])
  assert.deepEqual(samples, [blue, black, black, black, blue, green])
  await local.click()
  await byLabel('取景框和引线').uncheck()
  assert.deepEqual(await sample([[60,1], [420,420], [960,960]]), [blue, blue, blue])
  console.log('PASS · rotated crop, guide, connector, border and actual exported source pixels')

  await local.click()
  await click('插入小图')
  await click('选择素材 separate.png')
  const external = el('.inset-photo').nth(1)
  const target = await rect(external)
  near(target.width / target.height, 2, 0.002)
  await snap('inset-pair')
  assert.deepEqual(await sample([[141,997], [346,997], [960,960]]), [red, green, blue])
  await saved()
  await page.reload({ waitUntil: 'networkidle' })
  await external.waitFor()
  await external.click()
  await page.keyboard.press('Delete')
  assert.equal(await el('.inset-photo').count(), 1)
  assert.equal(await el('[data-tile]').count(), 1)
  await undo()
  await external.click()
  await click('删除小图')
  assert.equal(await el('.inset-photo').count(), 1)
  assert.equal(await el('.asset-entry').count(), 2)
  await click('插入小图')
  await byLabel('选择本地图片').setInputFiles(await graphic('extra.png', 210, 510))
  await external.waitFor()
  assert.equal(await el('.asset-entry').count(), 3)
  await undo()
  assert.equal(await el('.asset-entry').count(), 2)
  assert.equal(await el('.inset-photo').count(), 1)
  console.log('PASS · independent library and local insets, reload, delete and atomic undo')
} catch (error) {
  await snap('failed-insets')
  throw error
} finally {
  await finish()
}
