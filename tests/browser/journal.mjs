import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { at, base, button, click, context, drag, el, finish, graphic, near, open, page, redo, snap, tile, undo, upload } from './driver.mjs'
import { field, fill, num, record, reload } from './paper-driver.mjs'

const journal = field('目标期刊')
const flow = field('子图布局')
const kind = field('图像类型')
const apply = button('应用适配方案')
const slots = doc => doc.columns.flatMap(c => c.tiles).sort((a, b) => a.id.localeCompare(b.id))

function graph(name, crowded = false) {
  const words = crowded ? '<text x="249" y="145">BBB</text>' : ''
  return { name, mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400">' +
    '<path d="M40 320 H120 Q180 310 200 185 Q220 315 320 320 H550" stroke="#286098" stroke-width="5" fill="none"/>' +
    '<g font-family="Arial" font-size="12" text-anchor="middle"><text x="240" y="145">AAA</text>' + words + '</g></svg>') }
}

async function jpg(name, width) {
  const encoded = await page.evaluate(w => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = w * 2 / 3
    const ctx = c.getContext('2d')
    const g = ctx.createLinearGradient(0, 0, w, c.height)
    g.addColorStop(0, '#9b1126')
    g.addColorStop(1, '#ffa93c')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, c.height)
    return c.toDataURL('image/jpeg', 0.95).split(',')[1]
  }, width)
  const buffer = Buffer.from(encoded, 'base64')
  assert.equal(buffer.readUInt16BE(0), 0xffd8)
  return { name, mimeType: 'image/jpeg', buffer }
}

async function compose() {
  await click('2 栏')
  for (const name of ['间距', '外边距']) await num(name, 0)
  const files = [await jpg('film.jpg', 90), graph('peaks.svg', true), await graphic('grain.png', 120, 80),
    graph('curve.svg'), graph('phase.svg'), await graphic('fiber.png', 72, 48),
    await jpg('spot.jpg', 30), await graphic('unused.png', 60, 40)]
  await upload(files)
  for (const file of files.slice(0, 4)) await click('追加到最短栏 · ' + file.name)
  const [x, y] = await at(el('.col-handle').first())
  await drag([x, y], [x + 76, y])
  await tile(1).locator('.tile-surface').click()
  await click('左右拆分')
  await click('选择素材 fiber.png')
  await num('左图占比', 55)
  await tile(0).locator('.tile-surface').click()
  await click('1:1')
  await num('图像缩放', 150)
  await click('上下拆分')
  await click('选择素材 phase.svg')
  await click('插入小图')
  await click('选择素材 spot.jpg')
  await num('小图宽度', 40)
  await click('子图编号')
  await click('自动编号')
  await fill('本图编号', 'X-1')
  await click('排版')
  const doc = await record()
  const [left, right] = doc.columns
  const a = left.tiles[0], b = right.tiles[0]
  const ids = doc.poolAssetIds
  assert.equal(ids.length, 8)
  assert.deepEqual([a.assetId, b.assetId, left.tiles[1].assetId, right.tiles[1].assetId,
    a.split.second.assetId, b.split.second.assetId, a.insets[0].assetId], ids.slice(0, 7))
  assert.deepEqual([a.split.direction, b.split.direction, b.split.share], ['vertical', 'horizontal', 0.55])
  assert.deepEqual([a.label.text, a.customAspectRatio, a.crop.scale, a.insets[0].size], ['X-1', 1, 1.5, 0.4])
  assert.ok(left.widthWeight > right.widthWeight)
  return doc
}

async function show(name = '期刊排版') {
  await click(name)
  await el('.journal-score').waitFor()
  assert.equal(await apply.isEnabled(), true)
}

async function proof() {
  const preview = el('.journal-preview[aria-busy=false] img')
  await preview.waitFor()
  const area = await preview.evaluate(async img => {
    await img.decode()
    return img.naturalWidth * img.naturalHeight
  })
  assert.ok(area > 10000)
}

async function spec(id, name, width, setting) {
  await journal.selectOption(id)
  assert.equal(await journal.locator('option:checked').textContent(), name)
  if (width) assert.equal(await button(width).getAttribute('aria-pressed'), 'true')
  if (setting) assert.equal(await el('.journal-value').first().innerText(), setting)
  assert.ok((await el('.journal-rules a').count()) >= 1)
  assert.equal(await apply.isEnabled(), true)
}

async function dimensions() {
  const [caption, pixels] = await el('.journal-dimensions span').allTextContents()
  const [columns, width, height] = caption.match(/[\d.]+/g).map(Number)
  const [w, h] = pixels.match(/\d+/g).map(Number)
  return { caption, columns, width, height, w, h }
}

// Verify the physical area and the native ppi of every raster use at print
// size. The first 3:2 photo covers a square, then another 150% zoom is applied.
async function quality(width, share, threshold) {
  const left = width * share, right = width - left
  const uses = [
    ['film.jpg', '主图', 90, left, 2.25], ['spot.jpg', '小图', 30, 0.4 * left, 1],
    ['grain.png', '主图', 120, left, 1], ['fiber.png', '主图', 72, 0.45 * right, 1],
  ].map(([name, role, px, mm, scale]) => ({ name, role, mm, ppi: 25.4 * px / (mm * scale) }))
  uses.sort((a, b) => a.ppi - b.ppi)
  const rows = await el('.journal-weak li').evaluateAll(nodes => nodes.map(li =>
    [li.querySelector('[data-photo-name]').textContent, li.lastElementChild.textContent]))
  assert.ok(await el('.journal-weak li b').evaluateAll(nodes => nodes.length && nodes.every(n => n.textContent.length)))
  assert.deepEqual(rows.map(r => r[0]), uses.map(u => u.name))
  for (const [i, [, text]] of rows.entries()) {
    const { role, mm, ppi } = uses[i]
    assert.ok(ppi < threshold)
    assert.ok(text.startsWith(role))
    const [displayWidth, displayPpi] = text.match(/[\d.]+/g).map(Number)
    near(displayWidth, mm, 0.051)
    near(displayPpi, ppi, 0.051)
  }
  const mean = uses.reduce((sum, u) => sum + u.ppi, 0) / uses.length
  return Math.round(20 * (uses[0].ppi + mean) / 2 / threshold)
}

const weights = { '成图尺寸': 20, '文件与分辨率': 15, '原图清晰度': 20, 'SVG 字号': 15, '子图编号': 15, '图格与文字': 15 }
async function score(original, points) {
  const rows = await el('.journal-check').evaluateAll(nodes => nodes.map(item => {
    const [name, grade, detail] = item.children
    return { name: name.textContent, grade: grade.textContent, deduct: grade.classList.contains('deduct'), detail: detail.textContent }
  }))
  assert.deepEqual(rows.map(r => r.name), Object.keys(weights))
  const details = {}
  for (const [i, row] of rows.entries()) {
    assert.equal(row.grade, points[i] + ' / ' + weights[row.name], row.name + ' · ' + row.detail)
    assert.equal(row.deduct, points[i] < weights[row.name])
    details[row.name] = row.detail
  }
  const sum = points.reduce((a, b) => a + b, 0)
  const grades = (await el('.journal-score strong').allTextContents()).map(Number)
  assert.equal(grades[original ? 0 : 1], sum)
  assert.ok((await el('.journal-manual p').textContent()).includes('所得 ' + sum + ' 分 ÷ 适用项满分 100'))
  assert.match(details['原图清晰度'], /4 处不足/)
  assert.match(details['图格与文字'], /1 张可能重叠或越界.*2 处可能重叠/)
  return details
}

async function publishers(share) {
  await flow.selectOption('keep')
  await click('单栏 82.55 mm')
  await spec('mamobx', 'Macromolecules', '单栏 82.55 mm', '300 ppi · TIFF')
  await field('预留图注').fill('5')
  assert.equal(await el('.journal-value').last().innerText(), '211.67 mm')
  await kind.selectOption('gray')
  assert.equal(await el('.journal-value').first().innerText(), '600 ppi · TIFF')
  await kind.selectOption('line')
  assert.equal(await el('.journal-value').first().innerText(), '1200 ppi · TIFF')
  await spec('aapmcd', 'ACS Applied Polymer Materials', '单栏 84 mm', '300 ppi · TIFF')
  await spec('amlccd', 'ACS Macro Letters', '单栏 84 mm', '300 ppi · TIFF')
  await proof()

  await click('Wiley')
  await spec('jps', 'Journal of Polymer Science', '单栏 85 mm', '600 ppi · TIFF')
  assert.equal(await kind.inputValue(), 'mixed')
  await click('当前排版')
  const old = await score(true, [8, 8, await quality(180, share, 300), 4, 5, 10])
  assert.match(old['成图尺寸'], /超出期刊宽度范围/)
  assert.match(old['文件与分辨率'], /300 ppi · 目标 600 ppi/)
  assert.match(old['SVG 字号'], /建议 10 pt/)
  assert.match(old['子图编号'], /建议用小写.*建议 12 pt/)
  await click('适配方案')
  const revised = await score(false, [20, 15, await quality(85, share, 300), 15, 10, 10])
  assert.match(revised['原图清晰度'], /目标 300 ppi/)
  assert.match(revised['SVG 字号'], /10 pt · Arial/)
  assert.match(revised['子图编号'], /建议用小写/)
  await proof()
  await snap('journal-wiley')
  const weakRows = el('.journal-weak li')
  const filenames = await weakRows.locator('[data-photo-name]').allTextContents()
  await weakRows.first().locator('button').click()
  const area = el('.journal-location')
  await area.waitFor()
  for (const name of [...filenames, filenames[0]]) {
    assert.ok((await el('.journal-advice').innerText()).includes(name))
    assert.match(await el('.journal-advice').innerText(),/至少 \d+ × \d+ px/)
    assert.equal(await area.count(),1)
    await click('下一处')
  }
  await page.keyboard.press('Escape')
  await area.waitFor({state:'hidden'})
  assert.equal(await el('dialog[open]').count(),1)
  assert.equal(await flow.inputValue(),'keep')
  console.log('PASS · low resolution proof cycles over main, inset and split uses without changing the comparison')
  await field('SVG 文字 10 pt').uncheck()
  await field('图外编号 12 pt').uncheck()
  const unchanged = await score(false, [20, 15, await quality(85, share, 300), 4, 5, 10])
  assert.equal(unchanged['子图编号'], old['子图编号'])
  assert.equal(unchanged['SVG 字号'], old['SVG 字号'])
  await field('SVG 文字 10 pt').check()
  await field('图外编号 12 pt').check()
  await kind.selectOption('line')
  await score(false, [20, 15, await quality(85, share, 1200), 15, 10, 10])
  await spec('mrc', 'Macromolecular Rapid Communications', '单栏 85 mm', '600 ppi · TIFF')
  await spec('mcp', 'Macromolecular Chemistry and Physics', '单栏 85 mm', '600 ppi · TIFF')

  await click('Nature')
  await spec('pj', 'Polymer Journal')
  assert.equal(await field('目标版宽').inputValue(), '180')
  assert.match(await el('.journal-rules').innerText(), /RGB/)
  await spec('ncomms', 'Nature Communications', '双栏 180 mm', '600 ppi · PNG')
  await click('单栏 88 mm')
  await spec('nature', 'Nature 主刊 · 正文图校样', '单栏 89 mm', '450 ppi · PNG')
  await proof()

  await click('Elsevier')
  await spec('polymer', 'Polymer', '单栏 90 mm', '500 ppi · PNG')
  assert.match(await el('.journal-rules a').first().getAttribute('href'), /sciencedirect\.com\/journal\/polymer\//)
  await click('1.5 栏 140 mm')
  assert.equal((await dimensions()).w, 2756)
  await click('双栏 190 mm')
  await spec('european-polymer-journal', 'European Polymer Journal', '双栏 190 mm', '500 ppi · PNG')
  await spec('polymer-degradation-and-stability', 'Polymer Degradation and Stability', '双栏 190 mm', '500 ppi · PNG')
  await kind.selectOption('photo')
  assert.equal(await el('.journal-value').first().innerText(), '300 ppi · PNG')
  await kind.selectOption('line')
  assert.equal(await el('.journal-value').first().innerText(), '1000 ppi · PNG')
  await proof()
  console.log('PASS · four publishers, journal-specific settings, current vs proposed points, native and export ppi')
}

async function custom() {
  await click('自定义')
  assert.equal(await journal.inputValue(), 'custom')
  await kind.selectOption('mixed')
  for (const [label, invalid, valid] of [
    ['目标版宽', 0, 101.6], ['最大图高', -5, 85], ['目标分辨率', 300.5, 300],
    ['图中文字', 2, 7.5], ['编号字号', 38, 9.5],
  ]) {
    await field(label).fill(String(invalid))
    await el('.journal-results [role=alert]').waitFor()
    assert.equal(await apply.isDisabled(), true)
    await field(label).fill(String(valid))
    await el('.journal-score').waitFor()
    assert.equal(await apply.isEnabled(), true)
  }
  await flow.selectOption('keep')
  await field('目标分辨率').fill('10000')
  await el('.journal-results [role=alert]').waitFor()
  assert.equal(await apply.isDisabled(), true)
  assert.equal(await el('.journal-check').nth(1).locator('strong').textContent(), '0 / 15')
  await field('目标分辨率').fill('300')
  const kept = await dimensions()
  assert.match(kept.caption, /2 栏 · 自由分栏/)
  assert.ok(kept.height > 85)
  assert.equal(await el('.journal-check').first().locator('strong').textContent(), '12 / 20')
  assert.match(await el('.journal-check').first().innerText(), /请增栏或分图/)
  await flow.selectOption('1')
  assert.equal((await dimensions()).columns, 1)
  await flow.selectOption('auto')
  const automatic = await dimensions()
  assert.match(automatic.caption, /等宽网格/)
  assert.ok(automatic.columns > 2 && automatic.height <= 85)
  assert.equal(automatic.w, 1200)
  await proof()
  return automatic
}

function tiff(bytes, width, height, ppi) {
  assert.equal(bytes.subarray(0, 4).toString('hex'), '49492a00')
  const ifd = bytes.readUInt32LE(4)
  const count = bytes.readUInt16LE(ifd)
  const tags = new Map()
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12
    const id = bytes.readUInt16LE(entry)
    if (![256, 257, 282, 283, 296].includes(id)) continue
    const value = bytes.readUInt32LE(entry + 8)
    tags.set(id, id === 282 || id === 283 ? bytes.readUInt32LE(value) / bytes.readUInt32LE(value + 4) : value)
  }
  assert.deepEqual([256, 257, 282, 283, 296].map(k => tags.get(k)), [width, height, ppi, ppi, 2])
}

async function download(plan, format, ppi) {
  await click('导出高清大图')
  assert.equal(await button('按版面').getAttribute('aria-pressed'), 'true')
  assert.equal(await button(format).getAttribute('aria-pressed'), 'true')
  assert.equal(await field('导出版面宽度').inputValue(), String(plan.width))
  assert.equal(await field('导出分辨率').inputValue(), String(ppi))
  assert.equal(await el('.export-summary strong').textContent(), plan.w + ' × ' + plan.h + ' px')
  const pending = page.waitForEvent('download', { timeout: 18000 })
  await click('下载图片')
  const file = await pending
  try {
    assert.equal(await file.failure(), null)
    assert.ok(file.suggestedFilename().endsWith(plan.w + 'x' + plan.h + (format === 'PNG' ? '.png' : '.tif')))
    const bytes = await readFile(await file.path())
    if (format === 'TIFF') tiff(bytes, plan.w, plan.h, ppi)
    else {
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [plan.w, plan.h])
      const i = bytes.indexOf('pHYs')
      const ppm = Math.round(ppi * 1000 / 25.4)
      assert.ok(i > 0 && i < bytes.indexOf('IDAT'))
      assert.deepEqual([bytes.readUInt32BE(i + 4), bytes.readUInt32BE(i + 8), bytes[i + 12]], [ppm, ppm, 1])
    }
  } finally { await file.delete() }
  console.log('PASS · actual download', format, plan.w, '×', plan.h, 'px', ppi, 'ppi')
}

async function applyOnce(before, id) {
  await apply.click()
  await el('.journal-body').waitFor({ state: 'detached' })
  const after = await record()
  assert.equal(after.settings.journal.id, id)
  assert.deepEqual(after.poolAssetIds, before.poolAssetIds)
  assert.deepEqual(slots(after), slots(before))
  assert.equal(await el('[data-label="X-1"]').count(), 1)
  assert.equal(await el('[data-inset]').count(), 1)
  assert.equal(await el('[data-tile]').count(), 6)
  await undo()
  assert.deepEqual(await record(), before)
  await redo()
  assert.deepEqual(await record(), after)
  await reload()
  assert.deepEqual(await record(), after)
  return after
}

try {
  if (base.startsWith('file:')) await context.setOffline(true)
  await open()
  assert.equal(await button('期刊排版').isDisabled(), true)
  assert.equal(await button('期刊排版与评分').isDisabled(), true)
  const initial = await compose()
  const [left, right] = initial.columns
  const share = left.widthWeight / (left.widthWeight + right.widthWeight)
  await show('期刊排版与评分')
  await publishers(share)
  await custom()
  await click('取消')
  assert.deepEqual(await record(), initial)
  console.log('PASS · rejecting invalid custom targets, cancelling all trial settings and layouts')

  await show()
  assert.equal(await journal.inputValue(), 'mamobx')
  await click('单栏 82.55 mm')
  await flow.selectOption('keep')
  await field('预留图注').fill('5')
  const kept = await dimensions()
  const expectedHeight = 82.55 * share * (1 + 2 / 3 + 2 / 3) + 3 * 1.45 * 9 * 25.4 / 72
  near(kept.height, expectedHeight, 0.006)
  assert.deepEqual([kept.w, kept.h], [975, Math.round(expectedHeight / 82.55 * 975)])
  await proof()
  const acs = await applyOnce(initial, 'mamobx')
  assert.deepEqual(acs.columns, initial.columns)
  assert.equal(acs.settings.journal.captionLines, 5)
  assert.deepEqual(acs.settings.print, { widthMm: 82.55, ppi: 300 })
  assert.equal(acs.settings.exportFormat, 'image/tiff')
  await download(kept, 'TIFF', 300)
  const beforeCustom = await record()
  await show()
  assert.equal(await journal.inputValue(), 'mamobx')
  assert.equal(await field('预留图注').inputValue(), '5')
  const plan = await custom()
  await snap('journal-custom')
  const adapted = await applyOnce(beforeCustom, 'custom')
  assert.equal(adapted.columns.length, plan.columns)
  assert.ok(adapted.settings.grid && adapted.columns.every(c => c.widthWeight === 1))
  assert.equal(adapted.settings.svgText.sizePt, 7.5)
  assert.equal(adapted.settings.labels.sizePt, 9.5)
  assert.equal(adapted.settings.journal.maxHeightMm, 85)
  assert.deepEqual(adapted.settings.print, { widthMm: 101.6, ppi: 300 })
  assert.equal(adapted.settings.exportFormat, 'image/png')
  await download(plan, 'PNG', 300)
  await show()
  assert.equal(await journal.inputValue(), 'custom')
  assert.equal(await field('最大图高').inputValue(), '85')
  assert.deepEqual(await dimensions(), plan)
  await click('取消')
  console.log('PASS · keep unequal widths, auto reflow to', plan.columns, 'columns, crop, splits, inset, label, unused source, one-step undo/redo and reload')

  // No raster or panel number is applicable to a single SVG. Drafting from
  // the pool must not populate an empty canvas before the user applies it.
  await click('清空工程')
  await el('dialog .destructive').click()
  await upload([graph('single.svg')])
  const blank = await record()
  assert.equal(slots(blank).length, 0)
  await show()
  await click('初排')
  assert.deepEqual(await el('.journal-check span:first-child').allTextContents(),
    ['成图尺寸', '文件与分辨率', 'SVG 字号', '图格与文字'])
  assert.deepEqual(await el('.journal-check strong').allTextContents(), ['8 / 20', '15 / 15', '15 / 15', '15 / 15'])
  assert.match(await el('.journal-manual p').textContent(), /所得 53 分 ÷ 适用项满分 65/)
  assert.deepEqual(await el('.journal-score strong').allTextContents(), ['82', '100'])
  await click('适配方案')
  await proof()
  assert.equal(await el('.journal-weak').count(), 0)
  await click('取消')
  assert.deepEqual(await record(), blank)
  await show()
  await apply.click()
  await tile(0).waitFor()
  assert.equal(await el('[data-label]').count(), 0)
  assert.equal(slots(await record())[0].assetId, blank.poolAssetIds[0])
  await undo()
  assert.deepEqual(await record(), blank)
  console.log('PASS · empty board, possible points exclude inapplicable categories, 53 / 65 rounds to 82')
} catch (error) {
  await snap('failed-journal')
  throw error
} finally {
  await finish()
}
