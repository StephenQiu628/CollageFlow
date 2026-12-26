import assert from 'node:assert/strict'
import { at, base, button, click, context, drag, el, finish, near, open, page, rect, redo, snap, undo, upload } from './driver.mjs'
import { decoded, field, num, record, regions, reload } from './paper-driver.mjs'

// At 8 pt the 1200 px composition has an em of 18.8 px at 180 mm and 39.8 px
// at 85 mm. Each triplet is about 2 em wide. Only one pair is 54 px apart.
function graph(name, crowded) {
  const labels = [
    ['Control', 300, 95], ['AAA', crowded ? 235 : 170, 225],
    ['BBB', crowded ? 289 : 385, 225], ['EDGE', crowded ? 559 : 430, 340],
  ]
  const text = labels.map(([word, x, y]) => '<text x="' + x + '" y="' + y + '">' + word + '</text>').join('')
  return { name, mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">' +
    '<rect width="600" height="400" fill="#fff"/><path d="M50 255H550" stroke="#3668ae" stroke-width="3"/>' +
    '<g text-anchor="middle" font-family="Arial" font-size="12">' + text + '</g></svg>') }
}
const crowded = graph('peaks.svg', true)
const control = graph('control.svg', false)
const edge = '1 处可能越界'
const both = edge + '，2 处可能重叠'
const report = el('.text-review')
const row = report.locator('button')
const selected = field('选择 SVG 文字')
const target = i => el('[data-text-index="' + i + '"]')

async function review(summary, count = 2) {
  if (!summary) {
    await report.getByText('已检查 ' + count + ' 张主图，未发现明显的文字重叠或越界。', { exact: true }).waitFor()
    assert.equal(await row.count(), 0)
    return
  }
  await row.getByText(summary, { exact: true }).waitFor()
  assert.equal(await row.count(), 1)
  assert.equal(await row.getAttribute('title'), crowded.name)
  assert.equal(await row.locator('.warn').innerText(), summary)
}

const preflight = el('.preflight')
const preflightLine = summary => '建议在「SVG 文字」复查 1 张主图。' + crowded.name + ' ' + summary
async function exportWarning(summary) {
  if (summary) {
    await preflight.getByText(preflightLine(summary), { exact: true }).waitFor()
    assert.doesNotMatch(await preflight.innerText(), /control\.svg/)
  } else {
    await preflight.getByText(/已统一 2 张 SVG/).waitFor()
    // A clean export has no completion message. Allow the 180 ms review to settle.
    await page.waitForTimeout(400)
    assert.doesNotMatch(await preflight.innerText(), /复查|可能重叠|可能越界/)
  }
}

async function ink(summary) {
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  await exportWarning(summary)
  assert.deepEqual(await decoded(), [1200, 400])
  const [pair, boundary, comparison, untouched, left, right] = await regions([
    [50, 155, 480, 85], [360, 270, 240, 100], [960, 270, 240, 100], [0, 0, 600, 125],
    [700, 155, 140, 85], [915, 155, 140, 85],
  ])
  for (const region of [pair, boundary, comparison, untouched, left, right]) assert.ok(region.count > 0)
  return { pair, boundary, comparison, untouched, gap: pair.w - left.w - right.w }
}

async function issues(ids) {
  const marked = await el('[data-text-index][data-check=review]').evaluateAll(nodes => nodes.map(n => n.dataset.textIndex))
  assert.deepEqual(marked, ids.map(String))
  assert.equal(await target(0).getAttribute('title'), 'Control')
  assert.equal(await el('dialog .source-note.warn').count(), ids.length ? 1 : 0)
  if (ids.length) assert.ok((await el('dialog .source-note.warn').innerText()).startsWith(ids.length === 1 ? edge : both))
}

async function focused(id) {
  await target(id).waitFor()
  assert.equal(await selected.inputValue(), String(id))
  assert.equal(await target(id).getAttribute('aria-pressed'), 'true')
  assert.equal(await el('.source-stage img').getAttribute('alt'), crowded.name)
}

async function moveLeft(id) {
  const stage = await rect(el('.source-stage'))
  const initial = await rect(target(id))
  const [x, y] = await at(target(id), 0.25, 0.5)
  const distance = Math.round(stage.width * 0.14)
  await drag([x, y], [x - distance, y])
  near((await rect(target(id))).x, initial.x - distance, 0.5)
  return -distance / stage.width
}

try {
  if (base.startsWith('file:')) await context.setOffline(true)
  await open()
  await click('2 栏')
  for (const name of ['间距', '外边距', '圆角']) await num(name, 0)
  await upload([crowded, control])
  for (const file of [crowded, control]) await click('追加到最短栏 · ' + file.name)
  await click('SVG 文字')
  assert.equal(await button('统一 SVG 文字').getAttribute('aria-pressed'), 'true')
  assert.equal(await field('SVG 字号数值').inputValue(), '8')
  await click('设为 180 mm')
  await review()
  await num('SVG 字号', 16)
  await review(both)
  await num('SVG 字号', 8)
  await review()
  console.log('PASS · changing type size flags only the crowded plot, then clears both warnings')

  // The export dialog has its own width. Its review must follow this draft and
  // also reach the proof screen without changing the editor when cancelled.
  await click('导出高清大图')
  await click('按版面')
  await click('85 mm')
  await exportWarning(both)
  await click('180 mm')
  await exportWarning()
  await click('85 mm')
  await exportWarning(both)
  await click('校对成图')
  await el('.proof-checks summary').click()
  await el('.proof-checks').getByText(preflightLine(both), { exact: true }).waitFor()
  await click('返回设置')
  await click('取消')
  assert.equal(await field('成图版宽').inputValue(), '180')
  await review()
  await click('设为 85 mm')
  await review(both)
  await click('设为 180 mm')
  await review()
  await click('设为 85 mm')
  await review(both)
  const before = await ink(both)
  assert.ok(before.gap < -12, 'AAA and BBB should overlap before the repair')
  assert.ok(before.boundary.w + 8 < before.comparison.w, 'EDGE should be clipped before the repair')
  await review(both)
  await snap('text-review')
  console.log('PASS · narrow width, export preflight, proof, cancelled draft and clipped output')

  // The clean tile was selected last. The report should select the other tile
  // and jump directly past its first, unaffected text node.
  await row.click()
  await focused(1)
  await issues([1, 2, 3])
  for (const id of [2, 3, 1]) {
    await click('定位下一处')
    await focused(id)
  }
  await snap('text-locate')
  await click('取消')
  await field('此图保留原字号和字体').check()
  await review(undefined, 1)
  await field('此图保留原字号和字体').uncheck()
  await review(both)
  await row.click()
  await focused(1)
  const dx1 = await moveLeft(1)
  await issues([3])
  await click('应用调整')
  await review(edge)
  const first = await record()
  near(first.columns[0].tiles[0].svgAdjust.offsets['1'].x, dx1, 0.001)
  assert.equal(first.columns[1].tiles[0].svgAdjust, undefined)
  await undo()
  await review(both)
  assert.equal((await record()).columns[0].tiles[0].svgAdjust, undefined)
  await redo()
  await review(edge)
  await reload()
  await click('SVG 文字')
  await review(edge)
  await click('导出高清大图')
  await exportWarning(edge)
  await click('取消')
  console.log('PASS · issue selection, cyclic navigation, drag, partial repair, undo, redo and restored preflight')

  await row.click()
  await focused(3)
  await issues([3])
  const dx3 = await moveLeft(3)
  await issues([])
  await click('应用调整')
  await review()
  await undo()
  await review(edge)
  await redo()
  await review()
  await reload()
  await click('SVG 文字')
  await review()
  const fixed = await ink()
  assert.ok(fixed.gap > 20, 'AAA and BBB should be separated after the repair')
  near(fixed.pair.x - before.pair.x, dx1 * 600, 1.5)
  near(fixed.pair.x + fixed.pair.w, before.pair.x + before.pair.w, 1.5)
  near(fixed.boundary.x - before.boundary.x, dx3 * 600, 1.5)
  near(fixed.boundary.w, fixed.comparison.w, 1.5)
  assert.deepEqual(fixed.comparison, before.comparison)
  assert.deepEqual(fixed.untouched, before.untouched)
  const doc = await record()
  assert.equal(await record('original:' + doc.poolAssetIds[0]), crowded.buffer.toString())
  await click('设为 180 mm')
  await review()
  console.log('PASS · no stale warnings, full edge text in exported PNG, exact drag displacement, controls and source preserved')
} catch (error) {
  await snap('failed-text-review')
  throw error
} finally {
  await finish()
}
