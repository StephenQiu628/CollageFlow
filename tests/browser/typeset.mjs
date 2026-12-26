import assert from 'node:assert/strict'
import { at, click, drag, el, finish, near, open, page, rect, redo, snap, tile, undo, upload } from './driver.mjs'
import { decoded, field, num, record, regions, reload } from './paper-driver.mjs'

const graph = { name: 'chart.svg', mimeType: 'image/svg+xml', buffer:Buffer.from(`
<svg width="400pt" height="300pt" viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg">
  <g id="figure_1">
    <g id="axes_1">
      <defs><path id="tick" d="M0 -2v4" stroke="#000"/></defs>
      <path id="data-curve" d="M50 50L300 150L385 132" stroke="blue" fill="none"/>
      <g id="matplotlib.axis_1">
        <g id="xtick_1"><use href="#tick" x="120" y="270"/><g><text x="120" y="278" style="font:9px Arial;text-anchor:middle">2</text></g></g>
        <g id="xtick_2"><use href="#tick" x="280" y="270"/><g><text x="280" y="278" style="font:9px Arial;text-anchor:middle">4</text></g></g>
        <g><text x="200" y="290" style="font:10px Arial;text-anchor:middle">Time</text></g>
      </g>
      <g id="matplotlib.axis_2">
        <g id="ytick_1"><use href="#tick" x="40" y="140"/><g><text x="34" y="143" style="font:9px Arial;text-anchor:end">0.0</text></g></g>
        <g><text x="10" y="140" transform="rotate(-90 10 140)" style="font:10px Arial;text-anchor:middle">Signal</text></g>
      </g>
      <g id="legend_1">
        <g><text x="354" y="24" style="font:9px Arial">Trace A</text></g>
        <g><text x="354" y="36" style="font:9px Arial">Trace B</text></g>
      </g>
    </g>
  </g>
</svg>`.trim()) }
const area = el('.source-stage')
const t = i => el('.text-target').nth(i)
async function readGeometry() {
  return tile(0).locator('.tile-surface img').evaluate(async img => {
    const root = new DOMParser().parseFromString(await (await fetch(img.src)).text(), 'image/svg+xml')
    const texts = Array.from(root.querySelectorAll('text'))
    const box = root.documentElement.getAttribute('viewBox').split(' ').map(Number)
    const legend = root.getElementById('legend_1')
    const scale = legend.getAttribute('transform')?.match(/scale\((.*?)\)/)?.[1] || 1
    return {
      view:box, d:root.getElementById('data-curve').getAttribute('d'),
      ems: texts.map(t => parseFloat(t.style.fontSize) * (legend.contains(t) ? Number(scale) : 1) / box[2]),
      label: texts[4].getAttribute('transform'),
    }
  })
}
try {
  await open()
  await upload([graph])
  await click('追加到最短栏 · chart.svg')
  await click('SVG 文字')
  await click('微调 SVG 文字')
  await t(6).waitFor()
  const before = await readGeometry()
  assert.ok(before.view[2] > 400)
  assert.equal(before.d,'M50 50L300 150L385 132')
  for (const em of before.ems) near(em,before.ems[0],0.000002)
  const stage = await rect(area)
  const ticks = await rect(t(3)), rotate = await rect(t(4)), legendA = await rect(t(5)), legendB = await rect(t(6))
  assert.ok(rotate.x + rotate.width < ticks.x)
  assert.ok(legendA.y + legendA.height < legendB.y)
  assert.ok(legendB.x + legendB.width <= stage.x + stage.width)
  const [x,y] = await at(t(4))
  await drag([x,y],[x+12,y+25])
  const next = await rect(t(4))
  near(next.x,rotate.x+12,.5)
  near(next.y,rotate.y+25,.5)
  await snap('adjust-manual')
  await click('取消')
  assert.equal((await record()).columns[0].tiles[0].svgAdjust, undefined)
  await click('微调 SVG 文字')
  await t(6).waitFor()
  near((await rect(t(4))).x,rotate.x)
  const [sx,sy] = await at(t(5))
  await drag([sx,sy],[sx-80,sy+42])
  await el('.source-note.warn').waitFor()
  near((await rect(area)).y,stage.y,.1)
  near((await rect(t(6))).y,legendB.y,.1)
  near((await rect(t(5))).x,legendA.x-80,.5)
  near((await rect(t(5))).y,legendA.y+42,.5)
  await page.keyboard.press('ArrowLeft')
  near((await rect(t(5))).x,legendA.x-81,.5)
  await click('恢复位置')
  await el('.source-note.warn').waitFor({state:'hidden'})
  near((await rect(area)).y,stage.y,.1)
  near((await rect(t(5))).y,legendA.y,.1)
  near((await rect(t(5))).x,legendA.x)
  await t(4).click()
  await page.keyboard.press('Shift+ArrowDown')
  await field('图内留白').fill('7')
  await click('应用调整')
  const changed=await record()
  assert.equal(changed.columns[0].tiles[0].svgAdjust.margin,7)
  assert.ok(changed.columns[0].tiles[0].svgAdjust.offsets['4'].y > 0)
  await undo()
  assert.equal((await record()).columns[0].tiles[0].svgAdjust, undefined)
  await redo()
  await reload()
  await page.waitForTimeout(120)
  const after = await readGeometry()
  assert.notEqual(after.label, before.label)
  assert.equal(after.d,before.d)
  assert.ok(after.view[2] > before.view[2])
  for (const em of after.ems) near(em,before.ems[0],.000002)
  assert.equal(await record('original:'+changed.poolAssetIds[0]),graph.buffer.toString())
  await click('SVG 文字')
  await field('自动调整图表留白').uncheck()
  await page.waitForTimeout(140)
  const disabled = await readGeometry()
  near(disabled.view[2],400/(1-.14),.001)
  for (const em of disabled.ems) near(em,before.ems[0],.000002)
  console.log('PASS · chart spacing, tick alignment, complete legend, manual text moves, undo, reload, unchanged path and points')

  await click('清空工程')
  await el('dialog .destructive').click()
  await click('1 栏')
  await num('外边距',0)
  await num('圆角',0)
  const marker = { name:'label.svg',mimeType:'image/svg+xml',buffer:Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 250"><g transform="translate(250 125) rotate(90) scale(2)"><text x="0" y="0" font-family="Arial">HH</text></g></svg>') }
  await upload([marker])
  await click('追加到最短栏 · label.svg')
  async function ink() {
    await click('导出高清大图')
    await click('按像素')
    await click('1200')
    assert.deepEqual(await decoded(),[1200,600])
    return (await regions([[0,0,1200,600]]))[0]
  }
  const base = await ink()
  await click('SVG 文字')
  await click('微调 SVG 文字')
  await t(0).waitFor()
  const screen = await rect(area)
  const [x0,y0] = await at(t(0))
  const dx=Math.round(screen.width*.15), dy=Math.round(screen.height*.12)
  await drag([x0,y0],[x0+dx,y0+dy])
  await click('应用调整')
  const moved = await ink()
  near(moved.x - base.x, dx*1200/screen.width, 1.5)
  near(moved.y - base.y, dy*600/screen.height, 1.5)
  near(moved.w,base.w,1.5); near(moved.h,base.h,1.5)
  console.log('PASS · nested rotated group: exported text moves by exact drag without changing glyph size')
} catch (e) { await snap('failed-typeset'); throw e } finally { await finish() }
