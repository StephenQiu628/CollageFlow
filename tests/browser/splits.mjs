import assert from 'node:assert/strict'
import {
  at, button, click, col, counts, drag, el, finish, names, near, open, page, rect, redo, tile, undo, upload,
} from './driver.mjs'
import { decoded, field, num, record, regions, reload } from './paper-driver.mjs'

// Square A, C, E and wide B, D, F have distinct, opaque colors to identify every edge in the PNG.
const colors = { A: 0xe23143, B: 0x246adc, C: 0x14b2cb, D: 0x9125da, E: 0xf08328, F: 0x12b047 }
async function panel(name) {
  const png = await page.evaluate(([color, h]) => {
    const canvas = document.createElement('canvas')
    canvas.width = 600
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#' + color.toString(16)
    ctx.fillRect(0, 0, 600, h)
    return canvas.toDataURL().split(',')[1]
  }, [colors[name], 'BDF'.includes(name) ? 300 : 600])
  return { name: name + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
}

async function pick(i, j = 0) {
  const target = tile(i, j).locator('.tile-surface')
  // The toolbar on a short split panel must leave its centre clickable.
  await target.click()
  assert.equal(await tile(i, j).evaluate(t => t.classList.contains('selected')), true)
}
const order = async (...columns) => {
  assert.deepEqual(await counts(), columns.map(c => c.length))
  for (const [i, column] of columns.entries()) {
    assert.deepEqual(await names(i), [...column].map(c => c + '.png'))
  }
}
const labels = async i => col(i).locator('[data-label]').evaluateAll(nodes => nodes.map(n => n.dataset.label))

/** Compare the entire download with independently calculated half-open rectangles.
 * Outside the panels only white paper and grayscale ink in the label bands are allowed. */
async function verifyPng(height, boxes, bands = []) {
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  assert.deepEqual(await decoded(), [1200, height])
  const wrongPixel = await page.evaluate(({ boxes, bands, colors }) => {
    const ctx = window.checkExport
    const { width, height } = ctx.canvas
    const expected = new Uint32Array(width * height).fill(0xffffff)
    for (const [x, y, w, h] of bands) {
      for (let j = y; j < y + h; j++) expected.fill(0, j * width + x, j * width + x + w)
    }
    for (const [name, x, y, endX, endY] of boxes) {
      for (let j = y; j < endY; j++) expected.fill(colors[name], j * width + x, j * width + endX)
    }
    const { data } = ctx.getImageData(0, 0, width, height)
    for (let i = 0; i < expected.length; i++) {
      const p = 4 * i
      const r = data[p], g = data[p + 1], b = data[p + 2], a = data[p + 3]
      const rgb = (r << 16) | (g << 8) | b
      if (a !== 255 || (expected[i] ? rgb !== expected[i] : r !== g || g !== b)) {
        return { x: i % width, y: Math.floor(i / width), expected: expected[i], actual: [r, g, b, a] }
      }
    }
    return null
  }, { boxes, bands, colors })
  assert.equal(wrongPixel, null)
  for (const ink of await regions(bands)) assert.ok(ink.count > 50 && ink.h > 10, JSON.stringify(ink))
}

try {
  await open()
  await click('网格对齐')
  await click('白底直角')
  await num('间距', 10)
  await num('外边距', 20)
  await upload(await Promise.all([...'ABCDE'].map(panel)))
  await click('自动分配素材池')
  await order('AD', 'BE', 'C')
  assert.equal(await button('一键齐底').count(), 0)
  assert.equal(await button('等宽重置').count(), 0)
  assert.equal(await el('.col-handle').count(), 0)
  const [a, b, c] = await Promise.all([0, 1, 2].map(i => rect(tile(i))))
  near(a.width, b.width)
  near(b.width, c.width)
  near(b.height * 2, a.height)
  near(b.y + b.height / 2, a.y + a.height / 2)
  near(a.y, c.y)
  console.log('PASS · empty grid, row-wise import, equal widths and independent frame proportions')

  await pick(0)
  await click('左右拆分')
  await field('选择本地图片').setInputFiles(await panel('F'))
  const handle = button('调整左右拆分比例')
  await handle.waitFor()
  await order('AFD', 'BE', 'C')
  assert.equal(await el('.asset-entry').count(), 6)
  const pair = (await record()).columns[0].tiles[0]
  assert.equal(pair.split.share, 0.5)
  const start = await rect(tile(0))
  const [x, y] = await at(handle)
  await drag([x, y], [x + 25, y])
  near((await rect(tile(0))).width, start.width + 25)
  near((await rect(tile(0, 1))).width, start.width - 25)
  await undo()
  near((await rect(tile(0))).width, start.width)
  await redo()
  near((await rect(tile(0))).width, start.width + 25)
  await handle.dblclick()
  near((await rect(tile(0))).width, start.width)
  await pick(0, 1)
  await click('旋转 90°')
  const rotated = (await record()).columns[0].tiles[0]
  assert.equal(rotated.split.second.crop.rotation, 90)
  assert.deepEqual(rotated.crop, pair.crop)
  await undo()
  await click('上下拆分')
  const [upper, lower] = await Promise.all([0, 1].map(i => rect(tile(0, i))))
  near(upper.width, lower.width)
  near(upper.x, lower.x)
  near(lower.y - upper.y - upper.height, 5 * upper.width / 380)
  await click('交换两图')
  await order('FAD', 'BE', 'C')
  await click('解除拆分')
  const separated = (await record()).columns[0].tiles
  assert.equal(separated.length, 3)
  assert.equal(separated[0].id, pair.split.second.id)
  assert.equal(separated[1].id, pair.id)
  assert.ok(separated.every(t => !t.split))
  await undo()
  await click('交换两图')
  await click('左右拆分')
  assert.deepEqual((await record()).columns[0].tiles[0], pair)
  console.log('PASS · local split, divider drag and reset, independent rotation, swap, separation and undo')

  await drag(await at(tile(0, 1), 0.35, 0.74), await at(tile(2), 0.5, 0.25), async () => {
    assert.equal(await col(2).locator('[data-insertion]').getAttribute('data-insertion'), '0')
  })
  await order('D', 'BE', 'AFC')
  assert.deepEqual((await record()).columns[2].tiles[0], pair)
  await click('补齐空位')
  await order('DE', 'BC', 'AF')
  await click('2 栏')
  await order('DAFC', 'BE')
  await click('3 栏')
  await order('DE', 'BC', 'AF')
  assert.deepEqual((await record()).columns[2].tiles[0], pair)
  // 380 px columns, 10 px gutters, 5 px split gutter and centered half-pixel edges.
  await verifyPng(620, [
    ['D', 20, 20, 400, 210], ['B', 410, 20, 790, 210],
    ['A', 800, 21, 988, 209], ['F', 993, 68, 1180, 162],
    ['E', 20, 220, 400, 600], ['C', 410, 220, 790, 600],
  ])
  console.log('PASS · drag by the second panel, compact rows, change column count and verify every output pixel')

  await pick(0, 1)
  await click('上下拆分')
  await click('选择素材 B.png')
  await el('dialog .photo-picker').waitFor({ state: 'detached' })
  await order('DEB', 'BC', 'AF')
  assert.equal(await el('.asset-entry').count(), 6)
  await click('子图编号')
  await click('自动编号')
  const project = await record()
  await reload()
  assert.deepEqual(await record(), project)
  await order('DEB', 'BC', 'AF')
  assert.deepEqual(await labels(0), ['(a)', '(e)', '(g)'])
  assert.deepEqual(await labels(1), ['(b)', '(f)'])
  assert.deepEqual(await labels(2), ['(c)', '(d)'])
  await click('排版')
  await pick(0, 2)
  await click('删除图块')
  await order('DE', 'BC', 'AF')
  assert.equal(await el('.asset-entry').count(), 6)
  assert.equal((await record()).columns[0].tiles[1].split, undefined)
  await undo()
  assert.deepEqual(await record(), project)
  await order('DEB', 'BC', 'AF')
  const labelY = async name => (await rect(el('[data-label="(' + name + ')"]'))).y
  near(await labelY('a'), await labelY('b'))
  near(await labelY('a'), await labelY('c'))
  near(await labelY('c'), await labelY('d'))
  near(await labelY('e'), await labelY('f'))
  // At 9 pt on 180 mm each outside band adds 30.6917 px at 1200 px export width.
  await verifyPng(907, [
    ['D', 20, 51, 400, 241], ['B', 410, 51, 790, 241],
    ['A', 800, 52, 988, 239], ['F', 993, 99, 1180, 193],
    ['E', 20, 281, 400, 661], ['B', 20, 697, 400, 887], ['C', 410, 394, 790, 774],
  ], [
    [20, 20, 60, 31], [410, 20, 60, 31], [800, 21, 60, 31], [993, 21, 60, 31],
    [20, 251, 60, 30], [410, 251, 60, 30], [20, 666, 60, 31],
  ])
  console.log('PASS · library split, reload, second panel deletion and undo, seven rendered labels and exact PNG bounds')
} finally {
  await finish()
}
