import assert from 'node:assert/strict'
import { at, base, button, click, context, drag, el, finish, near, open, page, rect, redo, snap, tile, undo, upload } from './driver.mjs'
import { decoded, field, num, record, regions, reload } from './paper-driver.mjs'

const blank = name => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 500"><rect width="600" height="500" fill="white"/></svg>') })
const sheet = el('[data-paper]')
const left = tile(0), right = tile(1)
const chosen = field('选择标注')
const textBox = field('标注文字')
const hit = id => el('[data-annotation="' + id + '"]')
// A perfectly horizontal SVG line has a zero-height geometric bounding box,
// even though the application gives its stroke a generous pointer target.
const center = id => hit(id).evaluate(g => {
  const r = g.getBoundingClientRect()
  return [r.x + r.width / 2, r.y + r.height / 2]
})
const active = el('[data-annotation][aria-pressed=true]')
const key = chord => page.keyboard.press(chord)
const local = (doc, i) => doc.columns[i].tiles[0].annotations ?? []
const names = { line: '绘制直线', arrow: '绘制箭头', double: '绘制双向箭头', circle: '绘制圆形',
  ellipse: '绘制椭圆', rect: '绘制矩形', text: '添加文字' }

async function gesture(start, end, shift = false) {
  if (shift) await page.keyboard.down('Shift')
  try { await drag(start, end) } finally { if (shift) await page.keyboard.up('Shift') }
}

async function draw(tool, frame, a, b, shift = false) {
  const count = await el('[data-annotation]').count()
  await click(names[tool])
  await el('[data-drawing="' + tool + '"]').waitFor()
  const start = await at(frame, ...a)
  if (b) await gesture(start, await at(frame, ...b), shift)
  else await page.mouse.click(...start)
  await active.waitFor({ state: 'attached' })
  assert.equal(await el('[data-annotation]').count(), count + 1)
  assert.equal(await el('[data-drawing]').count(), 0)
  assert.equal(await el('.mark-handle').count(), tool === 'text' ? 0 : 2)
  const id = await chosen.inputValue()
  assert.equal(await active.getAttribute('data-annotation'), id)
  return id
}

async function cancelled(start, end) {
  await page.mouse.move(...start)
  await page.mouse.down()
  await page.mouse.move(...end, { steps: 5 })
  await key('Escape')
  await page.mouse.up()
}

async function drawLine() {
  const initial = await record()
  await click(names.rect)
  await click('取消绘制')
  assert.equal(await el('[data-drawing]').count(), 0)
  await click(names.arrow)
  await key('Escape')
  assert.equal(await el('[data-drawing]').count(), 0)
  await click(names.circle)
  await cancelled(await at(left, 0.2, 0.2), await at(left, 0.5, 0.55))
  assert.deepEqual(await record(), initial)
  assert.equal(await el('[data-marks]').count(), 0)
  await draw('arrow', left, [0.2, 0.23], [0.52, 0.56], true)
  const angled = local(await record(), 0)[0]
  near((angled.x2 - angled.x1) * 600, (angled.y2 - angled.y1) * 500)
  await undo()
  assert.deepEqual(await record(), initial)
  await draw('line', left, [0.22, 0.32], [1.15, 0.32])
  assert.equal(local(await record(), 0)[0].x2, 1)
  await undo()
  assert.deepEqual(await record(), initial)

  const id = await draw('line', left, [0.15, 0.14], [0.74, 0.19], true)
  const frame = await rect(left)
  const line = async () => local(await record(), 0)[0]
  const original = await line()
  assert.equal(original.kind, 'line')
  near(original.y1, original.y2, 1e-6)
  near(original.x2 - original.x1, Math.hypot(0.59, 0.05 * 5 / 6), 0.002)
  await undo()
  assert.deepEqual(await record(), initial)
  await redo()
  assert.deepEqual(await line(), original)

  const [x, y] = await center(id)
  await drag([x, y], [x + 8, y + 17])
  const moved = await line()
  for (const n of [1, 2]) {
    near((moved['x' + n] - original['x' + n]) * frame.width, 8)
    near((moved['y' + n] - original['y' + n]) * frame.height, 17)
  }
  await cancelled(await center(id), await at(left, 0.3, 0.75))
  assert.deepEqual(await line(), moved)
  await undo()
  assert.deepEqual(await line(), original)
  await redo()
  assert.deepEqual(await line(), moved)

  await gesture(await at(button('调整标注终点')), await at(left, 0.88, 0.24), true)
  const extended = await line()
  assert.ok(extended.x2 > moved.x2 + 0.1)
  assert.equal(extended.x1, moved.x1)
  near(extended.y2, extended.y1, 1e-6)
  await gesture(await at(button('调整标注起点')), await at(left, 0.09, 0.2), true)
  const shorterX = await line()
  assert.ok(shorterX.x1 < moved.x1 - 0.05)
  assert.equal(shorterX.x2, extended.x2)
  near(shorterX.y1, shorterX.y2, 1e-6)
  await key('ArrowRight')
  await key('Shift+ArrowDown')
  const nudged = await line()
  near((nudged.x1 - shorterX.x1) * 600, 1)
  near((nudged.y1 - shorterX.y1) * 500, 10)
  await key('Control+d')
  const pair = local(await record(), 0)
  assert.equal(pair.length, 2)
  assert.notEqual(pair[1].id, id)
  near((pair[1].x2 - nudged.x2) * 600, 12)
  near((pair[1].y2 - nudged.y2) * 500, 12)
  await key('Delete')
  assert.deepEqual(local(await record(), 0), [nudged])
  await undo()
  assert.deepEqual(local(await record(), 0), pair)
  await redo()
  assert.deepEqual(local(await record(), 0), [nudged])
  await page.mouse.click(...await center(id))
  await num('标注线宽', 2.5)
  for (const [name, dash] of [['点划线', 'dash-dot'], ['实线', 'solid'], ['点线', 'dot'], ['虚线', 'dash']]) {
    await click(name)
    assert.equal((await line()).dash, dash)
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true')
  }
  assert.equal((await line()).weightPt, 2.5)
  console.log('PASS · cancel before and during draw, Shift snapping, both endpoints, pointer move, keyboard nudge, copy/delete and undo')
}

async function drawShapes() {
  const arrow = await draw('arrow', left, [0.13, 0.56], [0.82, 0.56])
  await click('绿色')
  await num('标注线宽', 3)
  const preserved = await record()
  const arrowData = local(preserved, 0)[1]
  assert.deepEqual([arrowData.id, arrowData.kind, arrowData.color], [arrow, 'arrow', '#087b58'])
  await click('复制标注')
  const copy = await chosen.inputValue()
  assert.notEqual(copy, arrow)
  await click('标注置底')
  assert.equal(local(await record(), 0)[0].id, copy)
  assert.equal(await button('标注置底').isDisabled(), true)
  await click('标注置顶')
  assert.equal(local(await record(), 0).at(-1).id, copy)
  await click('删除标注')
  assert.deepEqual(await record(), preserved)

  const circle = await draw('circle', right, [0.08, 0.1], [0.3, 0.24])
  await num('标注线宽', 2)
  const oval = await draw('ellipse', right, [0.48, 0.12], [0.9, 0.32])
  await click('绿色')
  await num('标注线宽', 2)
  await click('点线')
  const box = await draw('rect', right, [0.08, 0.5], [0.3, 0.65], true)
  await click('浅色底')
  await click('点划线')
  await num('标注线宽', 2)
  const [round, wide, square] = local(await record(), 1)
  assert.deepEqual([round.id, wide.id, square.id], [circle, oval, box])
  for (const shape of [round, square]) {
    near((shape.x2 - shape.x1) * 600, (shape.y2 - shape.y1) * 500)
    near((shape.x2 - shape.x1) * 600, 132, 1)
  }
  assert.deepEqual([round.kind, round.circle, wide.kind, wide.dash], ['ellipse', true, 'ellipse', 'dot'])
  assert.deepEqual([square.kind, square.fill, square.dash], ['rect', 'tint', 'dash-dot'])
  assert.ok((wide.x2 - wide.x1) * 600 > 2 * (wide.y2 - wide.y1) * 500)
  console.log('PASS · arrow, constrained circle, dotted ellipse, Shift square, fill, layer order and button commands')
}

async function drawText() {
  const id = await draw('text', right, [0.48, 0.49])
  const focus = () => page.waitForFunction(() => document.activeElement?.hasAttribute('data-mark-text'))
  await focus()
  await page.keyboard.type('Draft')
  await textBox.blur()
  const draft = await record()
  const last = doc => local(doc, 1).at(-1)
  assert.equal(last(draft).text, 'Draft')
  await click('取消选择标注')
  await page.mouse.dblclick(...await center(id))
  await focus()
  assert.deepEqual(await textBox.evaluate(f => [f.selectionStart, f.selectionEnd]), [0, 5])
  await click('插入 β')
  await page.keyboard.type(' = 42')
  await key('Enter')
  await click('插入 ±')
  await page.keyboard.type(' 3%')
  await textBox.blur()
  const edited = await record()
  assert.equal(last(edited).text, 'β = 42\n± 3%')
  await undo()
  assert.deepEqual(await record(), draft)
  await redo()
  assert.deepEqual(await record(), edited)
  await field('标注字体').selectOption('Times New Roman')
  await click('标注加粗')
  await click('标注斜体')
  await click('白底')
  await num('标注字号', 12)
  const text = last(await record())
  assert.deepEqual([text.font, text.bold, text.italic, text.fill, text.sizePt], ['Times New Roman', true, true, 'white', 12])
  await snap('annotations-text')
  console.log('PASS · double-click to replace selected text, symbols, multiline edit grouped into one undo, type properties')
}

async function across() {
  await click('整张画布')
  const id = await draw('double', sheet, [0.2, 0.91], [0.8, 0.91])
  await field('标注颜色').fill('#803e04')
  await num('标注线宽', 3)
  const doc = await record()
  assert.equal(await hit(id).getAttribute('data-owner'), 'paper')
  const [mark] = doc.annotations
  assert.deepEqual([mark.id, mark.kind, mark.color], [id, 'double', '#803e04'])
  near(mark.x1, 0.2, 0.002)
  near(mark.x2, 0.8, 0.002)
  assert.equal(await el('.mark-selection').count(), 1)
  assert.equal(await el('.mark-handle').count(), 2)
  await snap('annotations')
  return doc
}

// Inspect the decoded download, not a screenshot. The white sources have no
// ink at all, and none of the seven marks is blue like the editing controls.
async function exported(stacked) {
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  const height = stacked ? 2000 : 500
  assert.deepEqual(await decoded(), [1200, height])
  const k = stacked ? 2 : 1
  const x = stacked ? 0 : 600
  const y = stacked ? 1000 : 0
  const stats = await page.evaluate(({ k, x, y, height }) => {
    const ctx = window.checkExport
    const data = ctx.getImageData(0, 0, 1200, height).data
    const cutoff = Math.round(height * 0.91) - 24
    const stats = {}
    const areas = [
      ['line', 0, 0, 600 * k, 200 * k, '#cb2b26'],
      ['arrow', 0, 200 * k, 600 * k, 400 * k, '#087b58'],
      ['circle', x, y, x + 240 * k, y + 210 * k, '#cb2b26'],
      ['ellipse', x + 240 * k, y, 1200, y + 210 * k, '#087b58'],
      ['rect', x, y + 210 * k, x + 240 * k, cutoff, '#cb2b26'],
      ['text', x + 240 * k, y + 210 * k, 1200, cutoff, '#111111'],
      ['double', 0, cutoff, 1200, height, '#803e04'],
    ]
    let blue = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 2] > Math.max(data[i], data[i + 1]) + 2) blue++
    }
    for (const [name, left, top, right, bottom, color] of areas) {
      let xmin = right, xmax = -1, ymin = bottom, ymax = -1, count = 0, runs = 0
      const columns = new Uint16Array(1200)
      const [r, g, b] = color.slice(1).match(/../g).map(c => parseInt(c, 16))
      for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) {
        const p = 4 * (1200 * j + i)
        // At a shaft/head join Chromium can blend the same green over itself
        // to (8,122,88) instead of (8,123,88). Count both as continuous ink.
        if (Math.max(Math.abs(data[p] - r), Math.abs(data[p + 1] - g), Math.abs(data[p + 2] - b)) > 1) continue
        xmin = Math.min(xmin, i)
        xmax = Math.max(xmax, i)
        ymin = Math.min(ymin, j)
        ymax = Math.max(ymax, j)
        columns[i]++
        count++
      }
      for (let i = xmin; i <= xmax; i++) if (columns[i] && !columns[i - 1]) runs++
      const p = 4 * (1200 * Math.floor((ymin + ymax) / 2) + Math.floor((xmin + xmax) / 2))
      stats[name] = { xmin, ymin, w: xmax - xmin + 1, h: ymax - ymin + 1, count, runs,
        start: Math.max(...columns.slice(xmin, xmin + 35)), end: Math.max(...columns.slice(xmax - 34, xmax + 1)),
        middle: columns[Math.floor((xmin + xmax) / 2)], fill: Array.from(data.slice(p, p + 3)) }
    }
    return { ...stats, blue }
  }, { k, x, y, height })
  assert.equal(stats.blue, 0, 'Found blue editor selection or handle pixels in the PNG')
  const { line, arrow, circle, ellipse, rect: box, text, double } = stats
  for (const part of [line, arrow, circle, ellipse, box, text, double]) assert.ok(part.count > 100, JSON.stringify(stats))
  assert.ok(line.runs > 8 && line.h >= 4 && line.h <= 6, 'Dashed 2.5 pt line')
  near(line.ymin + line.h / 2, 104 * k, 4)
  assert.equal(arrow.runs, 1)
  assert.equal(double.runs, 1)
  assert.ok(arrow.start === arrow.middle && arrow.end > 3 * arrow.middle)
  assert.ok(double.start > 3 * double.middle && double.end > 3 * double.middle)
  near(double.ymin + double.h / 2, height * 0.91, 2)
  near(double.xmin, 240, 4)
  near(double.w, 720, 7)
  near(circle.w, circle.h, 2)
  near(circle.w, 132 * k + 4, 3)
  assert.deepEqual(circle.fill, [255, 255, 255])
  assert.ok(ellipse.w > 2 * ellipse.h && ellipse.runs > 10)
  assert.deepEqual(ellipse.fill, [255, 255, 255])
  near(box.w, box.h, 2)
  near(box.w, circle.w, 2)
  near(box.fill[0], 247, 2)
  near(box.fill[1], 223, 2)
  near(box.fill[2], 223, 2)
  const [first, second] = await regions([[x + 250 * k, y + 245 * k, 300, 35], [x + 250 * k, y + 245 * k + 35, 300, 35]])
  assert.ok(first.count > 100 && second.count > 100, 'Both lines of the annotation must be present')
  near(text.xmin, x + 288 * k + 4, 5)
  return page.evaluate(() => window.checkExport.canvas.toDataURL())
}

try {
  if (base.startsWith('file:')) await context.setOffline(true)
  await open()
  await click('标注')
  for (const name of Object.values(names)) assert.equal(await button(name).isDisabled(), true)
  await click('排版')
  await click('2 栏')
  await click('网格对齐')
  for (const name of ['间距', '外边距', '圆角']) await num(name, 0)
  await upload([blank('left.svg'), blank('right.svg')])
  await click('自动分配素材池')
  await click('标注')
  assert.equal(await button('随子图').getAttribute('aria-pressed'), 'true')
  await drawLine()
  await drawShapes()
  await drawText()
  const original = await across()
  const selected = await exported(false)
  await key('Escape')
  assert.equal(await el('.mark-selection').count(), 0)
  assert.equal(await exported(false) === selected, true, 'Selection changed PNG pixels')
  console.log('PASS · seven ink regions, arrowhead direction, tinted square, two lines and no blue editor controls')

  const flat = await record()
  const [double] = original.annotations
  const [a, b] = original.columns.map(c => c.tiles[0])
  await click('1 栏')
  const stacked = await record()
  assert.deepEqual(stacked.columns[0].tiles, [a, b])
  assert.deepEqual(stacked.annotations, original.annotations)
  await undo()
  assert.deepEqual(await record(), flat)
  await redo()
  assert.deepEqual(await record(), stacked)
  await reload()
  assert.deepEqual(await record(), stacked)
  assert.equal(await el('[data-annotation]').count(), 7)
  const paper = await rect(sheet)
  const [sx, sy] = await center(double.id)
  near(sx - paper.x, paper.width * 0.5, 1)
  near(sy - paper.y, paper.height * 0.91, 1)
  const second = await rect(tile(0, 1))
  const [cx, cy] = await center(b.annotations[0].id)
  near(cx - second.x, second.width * 0.19, 1)
  near(cy - second.y, second.height * 0.232, 1)
  for (const t of [a, b]) for (const mark of t.annotations) assert.equal(await hit(mark.id).getAttribute('data-owner'), t.id)
  assert.equal(await hit(double.id).getAttribute('data-owner'), 'paper')
  await exported(true)
  await click('排版')
  await page.mouse.click(...await at(tile(0, 1), 0.8, 0.47))
  await key('Alt+ArrowUp')
  const reordered = await record()
  assert.deepEqual(reordered.columns[0].tiles, [b, a])
  assert.deepEqual(reordered.annotations, stacked.annotations)
  const [mx, my] = await center(b.annotations[0].id)
  near(mx, cx, 1)
  near(my, cy - second.height, 1)
  const [gx, gy] = await center(double.id)
  near(gx, sx)
  near(gy, sy)
  await undo()
  assert.deepEqual((await record()).columns[0].tiles, [a, b])
  await click('2 栏')
  assert.equal(await exported(false) === selected, true, 'Round-trip layout altered annotation pixels')
  console.log('PASS · panel-relative and canvas-relative marks after grid reflow, undo, redo, reload and round-trip PNG')
} catch (error) {
  await snap('failed-annotations')
  throw error
} finally {
  await finish()
}
