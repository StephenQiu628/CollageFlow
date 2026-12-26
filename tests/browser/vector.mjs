import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { at, click, drag, el, finish, open, page, tile, upload } from './driver.mjs'
import { field } from './paper-driver.mjs'

async function vector() {
  await click('导出高清大图')
  await click('SVG')
  assert.equal(await field('导出分辨率').count(), 0)
  await click('校对成图')
  const preview = el('.proof-stage img')
  await preview.waitFor()
  const result = await preview.evaluate(async img => {
    await img.decode()
    const xml = await (await fetch(img.src)).text()
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
    const count = s => doc.querySelectorAll(s).length
    const ids = [...doc.querySelectorAll('[id]')].map(n => n.id)
    const c = document.createElement('canvas')
    c.width = 1200
    c.height = Math.round(c.width * img.naturalHeight / img.naturalWidth)
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0, c.width, c.height)
    const data = ctx.getImageData(0, 0, c.width, c.height).data
    let color = 0
    for(let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - data[i+2]) > 30) color++
    return {
      valid: !count('parsererror,script,foreignObject,[onload],[onclick]') && new Set(ids).size === ids.length,
      width: doc.documentElement.getAttribute('width'), plots: count('svg svg'), images: count('image'),
      copies: count('use'), arrows: count('polygon'), texts: count('text'), clips: count('clipPath'),
      content: doc.documentElement.textContent, color, bytes: new Blob([xml]).size,
    }
  })
  assert.ok(result.valid)
  const d = page.waitForEvent('download')
  await click('下载图片')
  const saved = await d
  assert.match(saved.suggestedFilename(), /\.svg$/)
  const file = await readFile(await saved.path())
  assert.equal(file.length, result.bytes)
  assert.ok(file.toString().startsWith('<svg'))
  await saved.delete()
  return result
}

try {
  await open()
  await click('SVG 论文示例')
  await el('[data-label]').nth(5).waitFor()
  await click('标注')
  await click('绘制箭头')
  await drag(await at(tile(1), .1, .16), await at(tile(1), .32, .6))
  await click('显微标尺')
  for (const [name, value] of [['标定像素数', '120'], ['标定长度','10'], ['标尺长度','5']]) {
    await field(name).fill(value)
  }
  await click('添加标尺')
  const example = await vector()
  assert.equal(example.width, '180mm')
  assert.equal(example.images, 3)
  assert.equal(example.copies, 4)
  assert.equal(example.plots, 3)
  assert.equal(example.arrows, 1)
  assert.equal(example.texts, 49)
  assert.match(example.content, /5 μm/)
  assert.ok(example.clips >= 9 && example.color > 115000, JSON.stringify(example))
  console.log('PASS · editable SVG panels, source bitmap reuse, linked close-up, arrow, scale, physical size and proof download')

  const chart = name => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" onload="void 0">' +
    '<defs><clipPath id="same"><rect width="250" height="170"/></clipPath></defs>' +
    '<style>.band{fill:#0070be} rect{fill:white}</style><rect class="band" style="width:300px;height:200px" clip-path="url(#same)"/>' +
    '<text x="80" y="150">CO<tspan font-size="70%" baseline-shift="sub">2</tspan></text></svg>') })
  await click('清空工程')
  await el('dialog .destructive').click()
  await upload([chart('left.svg'), chart('right.svg')])
  await click('一键论文排版')
  const both = await vector()
  assert.equal(both.plots, 2)
  assert.ok(both.color > 80000)
  assert.match(both.content, /CO2/)
  console.log('PASS · duplicate source ids are scoped, vector text and styles survive, event handlers are discarded')
} finally { await finish() }
