import assert from 'node:assert/strict'
import { at, button, click, drag, el, finish, names, near, open, page, rect, redo, snap, tile, undo, upload } from './driver.mjs'
import { decoded, field, fill, num, record, regions, reload } from './paper-driver.mjs'

const label = (column, row = 0) => tile(column, row).locator('[data-label]')
const option = (group, name) => page.getByRole('group', { name: group, exact: true })
  .getByRole('button', { name, exact: true }).click()
const labels = () => el('[data-column]').evaluateAll(columns => [0, 1].flatMap(row =>
  columns.map(c => c.querySelectorAll('[data-tile]')[row].querySelector('[data-label]')?.dataset.label ?? null)))

// Four distinguishable traces with a solid colour key at (520, 250). None contain
// dark grey or black, so an ink scan can distinguish labels from source pixels.
const colours = [[29, 98, 225], [219, 64, 50], [17, 157, 99], [146, 65, 214]]
async function plots() {
  const images = await page.evaluate(colours => colours.map((rgb, i) => {
    const c = document.createElement('canvas')
    c.width = 600
    c.height = 300
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#edf3f9'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.strokeStyle = '#b0c4db'
    ctx.strokeRect(45, 56, 508, 170)
    ctx.fillStyle = ctx.strokeStyle = 'rgb(' + rgb.join(',') + ')'
    ctx.lineWidth = 3
    ctx.beginPath()
    for (let x = 0; x <= 508; x++) ctx.lineTo(45 + x, 140 + Math.sin((i + 1) * x / 72) * 63)
    ctx.stroke()
    ctx.fillRect(480, 240, 72, 20)
    return c.toDataURL().split(',')[1]
  }), colours)
  return images.map((data, i) => ({ name: 'trace-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }))
}

async function exportedProof(height, keys) {
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  assert.match(await el('.export-summary').textContent(), /编号 12 pt/)
  await click('校对成图')
  const proof = el('.proof-stage img')
  await proof.evaluate(async image => {
    await image.decode()
    const c = document.createElement('canvas')
    c.width = image.naturalWidth
    c.height = image.naturalHeight
    const ctx = c.getContext('2d')
    ctx.drawImage(image, 0, 0)
    window.labelProof = ctx.getImageData(0, 0, c.width, c.height)
  })
  await click('100%')
  near((await rect(proof)).width, 1200)
  near((await rect(proof)).height, height)
  await click('整图')
  assert.ok((await rect(proof)).width < 1200)
  assert.deepEqual(await decoded(), [1200, height])
  const result = await page.evaluate(height => {
    const ctx = window.checkExport
    const { data } = ctx.getImageData(0, 0, 1200, height)
    const proof = window.labelProof
    delete window.labelProof
    const markers = [height / 2, height].flatMap(edge => [520, 1120].map(x =>
      Array.from(ctx.getImageData(x, edge - 50, 1, 1).data)))
    return { markers, length: proof.data.length, mismatch: data.findIndex((v, i) => v !== proof.data[i]) }
  }, height)
  assert.equal(result.length, 1200 * height * 4)
  assert.equal(result.mismatch, -1)
  assert.deepEqual(result.markers, keys.map(i => [...colours[i], 255]))
}

try {
  await open()
  await click('2 栏')
  for (const name of ['间距', '外边距', '圆角']) await num(name, 0)
  await upload(await plots())
  await click('自动分配素材池')
  await click('子图编号')
  assert.equal(await el('[data-label]').count(), 0)
  await click('应用当前编号样式')
  const initial = ['(a)', '(b)', '(c)', '(d)']
  assert.deepEqual(await labels(), initial)
  await option('编号类型', 'A B')
  await option('编号格式', '[A]')
  await fill('起始编号', 'Z')
  assert.deepEqual(await labels(), ['[Z]', '[AA]', '[AB]', '[AC]'])
  await field('编号顺序').selectOption('column')
  assert.deepEqual(await labels(), ['[Z]', '[AB]', '[AA]', '[AC]'])
  for (const [series, format, start, expected] of [
    ['1 2', '1.', '98', ['98.', '100.', '99.', '101.']],
    ['i ii', 'i)', 'iv', ['iv)', 'vi)', 'v)', 'vii)']],
    ['I II', 'I', 'ix', ['IX', 'XI', 'X', 'XII']],
  ]) {
    await option('编号类型', series)
    await option('编号格式', format)
    await fill('起始编号', start)
    assert.deepEqual(await labels(), expected)
  }
  for (const invalid of ['0', 'IIII', '4000']) {
    await fill('起始编号', invalid)
    assert.match(await el('.number-options [role="alert"]').textContent(), /1 到 3999/)
    assert.equal(await field('起始编号').inputValue(), 'IX')
    assert.deepEqual(await labels(), ['IX', 'XI', 'X', 'XII'])
  }
  await click('重置整组样式')
  assert.equal(await el('.number-options [role="alert"]').count(), 0)
  await click('自动编号')
  assert.equal(await el('[data-label]').count(), 0)
  await click('自动编号')
  assert.deepEqual(await labels(), initial)
  console.log('PASS · five sequences and wrappers, Z to AA, Roman starts, row/column order, reset and toggle')

  await num('编号字号', 12)
  await num('编号边距', 12)
  await field('编号字体').selectOption('Times New Roman')
  await click('编号斜体')
  await click('右上')
  const first = label(0)
  const frame = await rect(tile(0))
  const origin = await rect(first)
  assert.ok(origin.y + origin.height <= frame.y)
  near(frame.x + frame.width - origin.x - origin.width, 12 * frame.width / 600)
  const [x, y] = await at(first)
  await drag([x, y], [x - 72, y + 35])
  near((await rect(first)).x, origin.x - 72, 1)
  near((await rect(first)).y, origin.y)
  await undo()
  assert.deepEqual(await rect(first), origin)
  await redo()
  near((await rect(first)).x, origin.x - 72, 1)
  await first.dblclick()
  assert.deepEqual(await rect(first), origin)
  for (const key of ['Delete', 'Backspace']) {
    await first.click()
    await page.keyboard.press(key)
    assert.equal(await el('[data-tile]').count(), 4)
    assert.deepEqual(await labels(), [null, '(a)', '(b)', '(c)'])
    await undo()
    assert.deepEqual(await labels(), initial)
  }
  await label(1).click()
  await click('跳过此图')
  assert.deepEqual(await labels(), ['(a)', null, '(b)', '(c)'])
  await click('显示本图编号')
  assert.deepEqual(await labels(), initial)
  await click('跳过此图')
  await label(0, 1).click()
  await fill('本图编号', '(a)')
  assert.match(await el('.number-options .warn').textContent(), /重复编号/)
  await click('导出高清大图')
  assert.match(await el('.preflight').textContent(), /编号有重复/)
  await click('取消')
  await label(0, 1).click()
  await click('恢复自动')
  assert.deepEqual(await labels(), ['(a)', null, '(b)', '(c)'])
  await num('编号字号', 24)
  await fill('本图编号', 'W'.repeat(24))
  assert.ok((await rect(label(0, 1))).width <= (await rect(tile(0, 1))).width + 0.1)
  await click('导出高清大图')
  assert.match(await el('.preflight').textContent(), /编号因空间不足已缩小/)
  await click('取消')
  await label(0, 1).click()
  await num('编号字号', 12)
  await fill('本图编号', 'Trace C')
  assert.deepEqual(await labels(), ['(a)', null, 'Trace C', '(c)'])
  assert.equal(await el('.number-options .warn').count(), 0)
  await snap('labels-outside')
  // 12 pt at 180 mm width gives 28.22 px per em. Each outside band is 40.92 px.
  await exportedProof(682, [0, 1, 2, 3])
  const outside = await regions([[0, 0, 600, 41], [600, 0, 600, 41], [0, 341, 600, 41], [600, 341, 600, 41]])
  assert.equal(outside[1].count, 0)
  for (const ink of [outside[0], outside[2], outside[3]]) {
    assert.ok(ink.count > 70 && ink.h > 12 && ink.h < 36, JSON.stringify(ink))
    near(ink.x % 600 + ink.w, 588, 7)
  }
  assert.ok(outside[2].w > 2 * outside[0].w)
  console.log('PASS · outside drag, undo, reset, skip, override, duplicate warnings and annotated PNG pixels')

  await click('放在图内')
  await click('左上')
  await field('编号底色').selectOption('black')
  const manual = label(0, 1)
  const before = await rect(manual)
  const start = await at(manual)
  await drag(start, [start[0] + 86, start[1] + 55])
  const moved = await rect(manual)
  near(moved.x - before.x, 86, 1)
  near(moved.y - before.y, 55, 1)
  await undo()
  assert.deepEqual(await rect(manual), before)
  await redo()
  assert.deepEqual(await rect(manual), moved)
  // Locator.press() would focus the target itself and mask lost pointer focus.
  await manual.click()
  assert.equal(await manual.evaluate(node => document.activeElement === node), true, 'Click must focus the label for arrow keys')
  await page.keyboard.press('Shift+ArrowRight')
  near((await rect(manual)).x - moved.x, 10)
  const position = (await record()).columns[0].tiles[1].label.position
  await drag(await at(tile(0, 1), 0.7, 0.6), await at(tile(0), 0.65, 0.22))
  assert.deepEqual(await names(0), ['trace-2.png', 'trace-0.png'])
  const reordered = ['Trace C', null, '(b)', '(c)']
  assert.deepEqual(await labels(), reordered)
  assert.deepEqual((await record()).columns[0].tiles[0].label.position, position)
  await undo()
  assert.deepEqual(await labels(), ['(a)', null, 'Trace C', '(c)'])
  await redo()
  assert.deepEqual(await labels(), reordered)
  const movedFrame = await rect(first)
  const paper = await rect(el('[data-paper]'))
  await snap('labels-inside')
  await exportedProof(600, [2, 1, 0, 3])
  const inside = await regions([[0, 0, 600, 300], [600, 0, 600, 300], [0, 300, 600, 300], [600, 300, 600, 300]], 60)
  assert.equal(inside[1].count, 0)
  const scale = 1200 / paper.width
  near(inside[0].x, (movedFrame.x - paper.x) * scale, 1.5)
  near(inside[0].y, (movedFrame.y - paper.y) * scale, 1.5)
  near(inside[0].w, movedFrame.width * scale, 2)
  near(inside[0].h, movedFrame.height * scale, 2)
  const whites = await page.evaluate(boxes => boxes.map(({ x, y, w, h }) => {
    const { data } = window.checkExport.getImageData(x, y, w, h)
    let count = 0
    for (let i = 0; i < data.length; i += 4) if (Math.min(data[i], data[i+1], data[i+2]) > 250) count++
    return count
  }), [inside[0], inside[2], inside[3]])
  assert.ok(whites.every(n => n > 30) && whites[0] > whites[1], JSON.stringify(whites))
  console.log('PASS · inside drag, arrow nudge, reorder, skipped panel, white-on-black geometry, exact proof/download RGBA')

  const current = await record()
  await reload()
  assert.deepEqual(await record(), current)
  assert.deepEqual(await labels(), reordered)
  assert.deepEqual(await rect(first), movedFrame)
  await page.setViewportSize({ width: 320, height: 720 })
  await first.click()
  await click('显示属性面板')
  assert.equal(await button('子图编号').getAttribute('aria-pressed'), 'true')
  assert.equal(await field('本图编号').inputValue(), 'Trace C')
  await fill('本图编号', 'C-3')
  assert.ok(await el('.inspector').evaluate(n => n.scrollWidth <= n.clientWidth && n.getBoundingClientRect().left >= 0))
  await snap('labels-mobile')
  await click('关闭属性面板')
  assert.deepEqual(await labels(), ['C-3', null, '(b)', '(c)'])
  await undo()
  assert.deepEqual(await labels(), reordered)
  console.log('PASS · saved numbering, positions and order restored, 320 px drawer editing and undo')
} catch (error) {
  await snap('failed-labels')
  throw error
} finally {
  await finish()
}
