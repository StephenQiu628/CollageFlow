import assert from 'node:assert/strict'
import { at, button, click, drag, el, finish, near, open, page, rect, snap, tile, undo, upload } from './driver.mjs'
import { decoded, field, fill, num, record, regions, reload } from './paper-driver.mjs'

const svg = (name, viewport, body, mimeType = 'image/svg+xml') => ({
  name: name + '.svg', mimeType, buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" ' + viewport + '>' + body + '</svg>'),
})
const files = [
  svg('raw', 'width="400" height="200" viewBox="0 0 400 200"',
    '<text x="200" y="110" font-size="12pt" font-family="Arial" text-anchor="middle">HH</text>'),
  svg('group', 'viewBox="0 0 1000 500"',
    '<style>.b{font:66px Arial !important;text-anchor:middle}</style><g transform="translate(500 275) scale(2)"><text class="b"><tspan style="font-size:44px!important">HH</tspan></text></g>'),
  svg('matrix', 'width="375pt" height="187.5pt" viewBox="0 0 100 50"',
    '<g transform="matrix(0.5 0 0 0.5 50 27.5)"><text style="font: 24px Arial; text-anchor:middle">HH</text></g>'),
]
const svgText = async i => tile(i).locator('.tile-surface img').evaluate(async image => {
  await image.decode()
  return (await fetch(image.src)).text()
})
async function proof() {
  await page.waitForFunction(async () => {
    const all = Array.from(document.querySelectorAll('.tile-surface img')).slice(0,3)
    const texts = await Promise.all(all.map(async img => {
      try { return await (await fetch(img.src)).text() } catch { return '' }
    }))
    return texts.length === 3 && texts.every(t => t.includes('font-size:') && t.includes('important'))
  })
}
const intervals = async () => {
  const paper = await rect(el('[data-paper]'))
  return Promise.all([0,1,2].map(async i => {
    const box = await rect(tile(i))
    return [(box.x - paper.x) / paper.width, box.width / paper.width]
  }))
}
async function testGlyphs(pt, ppi, expected) {
  const slots = await intervals()
  await click('导出高清大图')
  await click('按版面')
  await click(ppi + ' ppi')
  await click('PNG')
  const [width,height] = await decoded()
  const ink = await regions(slots.map(([x, w]) => [Math.round(x*width),0,Math.round(w*width),height]))
  console.log('real PNG',width,height,pt + 'pt',ppi + 'ppi',ink.map(b => [b.w,b.h]))
  if (expected) assert.equal(width, expected)
  for(const b of ink) {
    near(b.h, ink[0].h, 2.5)
    near(b.w, ink[0].w, 3.5)
    near(b.h, pt * ppi / 72 * .69, 3)
  }
  return ink
}

const outgoing = []
page.on('request', req => { if (/^https?:/i.test(req.url())) outgoing.push(req.url()) })
try {
  await open()
  await upload(files)
  await click('自动分配素材池')
  await click('SVG 文字')
  await proof()
  await snap('svg')
  assert.equal(await button('统一 SVG 文字').getAttribute('aria-pressed'),'true')
  assert.equal(await field('SVG 字号数值').inputValue(),'8')
  assert.equal(await field('成图版宽').inputValue(),'180')
  const project = await record()
  assert.deepEqual(project.settings.svgText,{ enabled:true,sizePt:8,font:'original' })
  for (const [i, id] of project.poolAssetIds.entries()) {
    assert.equal(await record('original:'+id),files[i].buffer.toString())
    assert.equal((await record('asset:'+id)).svg.texts,1)
    assert.match(await svgText(i),/font-size: .*px !important/)
  }
  assert.equal((await record('asset:'+project.poolAssetIds[1])).naturalWidth, 1000)
  await testGlyphs(8,300,2126)
  const [x,y] = await at(el('.col-handle').first())
  await drag([x,y],[x+90,y])
  await num('SVG 字号', 9)
  await field('SVG 字体').selectOption('Arial')
  await fill('成图版宽',152.4)
  await testGlyphs(9,600,3600)
  await reload()
  await click('SVG 文字')
  await proof()
  assert.equal(await field('SVG 字号数值').inputValue(),'9')
  await testGlyphs(9,300,1800)
  console.log('PASS · true printed glyphs, styles, transforms, nested spans, uneven columns, physical width and persistence')

  await tile(0).locator('.tile-surface').click()
  await field('此图保留原字号和字体').check()
  await page.waitForTimeout(180)
  assert.doesNotMatch(await svgText(0), /important/)
  assert.match(await svgText(1),/important/)
  await field('此图保留原字号和字体').uncheck()
  await click('排版')
  await num('图像缩放', 150)
  await testGlyphs(9,300,1800)
  await click('SVG 文字')
  await click('统一 SVG 文字')
  await page.waitForTimeout(180)
  assert.doesNotMatch(await svgText(0),/important/)
  await upload([svg('outlines','width="500" height="300"', '<path d="M40 20L60 42" stroke="blue"/>'),
    svg('nosuffix','viewBox="0 0 40 20"', '<text x="3" y="12">sample</text>', '')])
  assert.equal(await el('.svg-list li .warn').count(),1)
  assert.equal(await button('统一 SVG 文字').getAttribute('aria-pressed'),'false')
  await undo()
  assert.equal(await el('.svg-list li').count(),3)
  assert.deepEqual(outgoing,[])
  console.log('PASS · original byte retention, disable and per-tile exceptions, crop zoom, no text, offline')
} catch (e) { await snap('failed-svg'); throw e } finally { await finish() }
