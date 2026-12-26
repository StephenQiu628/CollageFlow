import assert from 'node:assert/strict'
import { click, el, finish, near, open, page, snap, tile, undo, upload } from './driver.mjs'
import { decoded, field, num, regions, reload } from './paper-driver.mjs'

// A single cap on the centre baseline. The source em is deliberately much
// larger than the 8 pt target, even at 40% of the original placement.
const marker = {
  name: 'cap.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">' +
    '<text x="500" y="500" text-anchor="middle" font-family="Arial" font-size="150">H</text></svg>'),
}
const cap = 8 * 300 / 72 * 0.69

async function place() {
  for (const [name, value] of [['小图宽度', 40], ['小图横向', 100], ['小图纵向', 100], ['边框粗细', 0]]) {
    await num(name, value)
  }
}

// Check the actual preview blobs as well as the independent Canvas export.
// null means the source font-size attribute should have no inline override.
async function preview(mm, expected) {
  await page.waitForFunction(async ({ mm, expected }) => {
    const paper = document.querySelector('[data-paper]').getBoundingClientRect().width
    const images = document.querySelectorAll('.tile-surface img, .inset-photo img')
    if (images.length !== expected.length) return false
    for (const [i, img] of images.entries()) {
      const blob = await (await fetch(img.src)).blob()
      if (blob.type !== 'image/svg+xml') return false
      const t = new DOMParser().parseFromString(await blob.text(), blob.type).querySelector('text')
      if (!t) return false
      if (expected[i] === null) {
        if (t.style.fontSize || t.getAttribute('font-size') !== '150') return false
      } else {
        const pt = parseFloat(t.style.fontSize) / 1000 * img.getBoundingClientRect().width / paper * mm / 25.4 * 72
        if (!(Math.abs(pt - expected[i]) < 0.05)) return false
      }
    }
    return true
  }, { mm, expected })
}

async function heights(mm, columns, adjusted, skipped) {
  await click('导出高清大图')
  await click('按版面')
  await click('300 ppi')
  await click('PNG')
  const checks = await el('.preflight').textContent()
  if (skipped === 2) assert.match(checks, /字号例外位于 子图 1 主图、子图 1 小图 1/)
  assert.equal(Number(checks.match(/已统一 (\d+) 张 SVG/)?.[1] ?? 0), adjusted, checks)
  assert.equal(Number(checks.match(/(\d+) 张 SVG 保留了原文件字号/)?.[1] ?? 0), skipped, checks)
  const [width, height] = await decoded()
  assert.equal(width, Math.ceil(mm * 300 / 25.4))
  near(height, width / columns, 1)
  // The main glyph and its lower-right inset occupy disjoint parts of the square.
  const area = (start, side) => [start, start, side, side].map(n => Math.round(n * height))
  const ink = await regions([area(0.2, 0.38), area(0.61, 0.38)])
  assert.ok(ink.every(b => b.count > 0))
  const result = ink.map(b => b.h)
  console.log('PNG ·', mm, 'mm ·', columns, 'column(s) · main / inset cap height (px)', result)
  return result
}

try {
  await open()
  await click('1 栏')
  await num('间距', 0)
  await num('外边距', 0)
  await upload([marker])
  await click('追加到最短栏 · cap.svg')
  await tile(0).locator('.tile-surface').click()
  await click('局部放大')
  await place()
  await num('放大倍率', 3)
  await num('取景横向', 50)
  await num('取景纵向', 50)
  assert.equal(await field('文字随图放大').isChecked(), false)
  for (const [mm, columns] of [[180, 1], [180, 2], [90, 1]]) {
    await click(columns + ' 栏')
    await click('设为 ' + mm + ' mm')
    await preview(mm, [8, 8])
    const [main, inset] = await heights(mm, columns, 1, 0)
    near(main, cap, 3)
    near(inset, main, 2)
  }
  await field('文字随图放大').check()
  await preview(90, [8, 24])
  const [main, magnified] = await heights(90, 1, 1, 0)
  near(main, cap, 3)
  near(magnified, 3 * main, 4)
  await click('SVG 文字')
  assert.match(await el('.svg-exceptions').textContent(), /子图 1 小图 1.*文字放大 3 倍/)
  await click('统一这 1 处为 8 pt')
  await preview(90, [8,8])
  await undo()
  await preview(90, [8,24])
  await el('.svg-exceptions .text-findings button').click()
  assert.equal(await field('文字随图放大').isChecked(),true)
  console.log('PASS · linked SVG compensates 3× magnification across page widths and columns unless opted out')

  await click('删除小图')
  await click('SVG 文字')
  await field('此图保留原字号和字体').check()
  await click('排版')
  await click('插入小图')
  await click('选择素材 cap.svg')
  await place()
  assert.equal(await field('小图保留原字号和字体').isChecked(), false)
  await preview(90, [null, 8])
  const [original, adjusted] = await heights(90, 1, 1, 1)
  assert.ok(original > 3 * cap)
  near(adjusted, cap, 3)
  await field('小图保留原字号和字体').check()
  await reload()
  await preview(90, [null, null])
  const [same, kept] = await heights(90, 1, 0, 2)
  near(same, original, 2)
  near(kept, original * 0.4, 2)
  await tile(0).locator('.tile-surface').click()
  await click('SVG 文字')
  assert.equal(await el('.svg-exceptions .text-findings button').count(),2)
  await snap('type-exceptions')
  await click('统一这 2 处为 8 pt')
  await preview(90, [8, 8])
  assert.equal(await el('.svg-exceptions').count(),0)
  const uniform = await heights(90, 1, 2, 0)
  near(uniform[0],uniform[1],2)
  await undo()
  await preview(90,[null,null])
  console.log('PASS · typography exceptions locate a linked zoom and reset both uses of the same source with one undo')
  await field('此图保留原字号和字体').uncheck()
  await preview(90, [8, null])
  const [restored, stillKept] = await heights(90, 1, 1, 1)
  near(restored, cap, 3)
  near(stillKept, kept, 2)
  await el('.inset-photo').click()
  await field('小图保留原字号和字体').uncheck()
  await num('放大倍率', 2)
  await preview(90, [8, 8])
  const [parent, zoomed] = await heights(90, 1, 2, 0)
  near(parent, cap, 3)
  near(zoomed, parent, 2)
  console.log('PASS · reused SVG has separate font exceptions, preflight counts and persisted inset preference')
} finally {
  await finish()
}
