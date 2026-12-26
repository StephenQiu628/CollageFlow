import assert from 'node:assert/strict'
import { at, button, click, drag, el, finish, graphic, near, open, page, rect, snap, tile, undo, upload } from './driver.mjs'
import { decoded, record, reload } from './paper-driver.mjs'

const rowInput = page.getByRole('textbox', { name: '每行图数', exact: true })
const names = () => el('.tile-surface img').evaluateAll(images => images.map(i => i.alt))
async function checkRows(pattern) {
  const paper = await rect(el('[data-paper]'))
  const margin = paper.width * 24 / 1200
  let index = 0
  for (const n of pattern) {
    const first = await rect(tile(0,index))
    near(first.x, paper.x + margin)
    for (let k = 0; k < n; k++) {
      const box = await rect(tile(0,index++))
      near(box.y, first.y)
      near(box.height, first.height)
      if (k === n - 1) near(box.x + box.width, paper.x + paper.width - margin)
    }
  }
  assert.equal(await el('[data-tile]').count(), index)
}

try {
  await open()
  const files = await Promise.all([300,210,240,330,270,180,300,220,150].map((w,i) => graphic(i+'.png',w,180)))
  await upload(files.slice(0,4))
  await click('按行等高')
  await click('1+3')
  await click('将素材排入画布')
  await checkRows([1,3])
  await click('一键论文排版')
  await checkRows([1,3])
  assert.equal(await el('[data-label]').count(), 4)
  await snap('rows-one-three')
  await drag(await at(tile(0,3)), await at(tile(0,0),.17,.45), async () => {
    assert.ok(await el('.row-drop').isVisible())
  })
  assert.deepEqual(await names(), ['3.png','0.png','1.png','2.png'])
  await undo()
  await checkRows([1,3])
  await upload(files.slice(4,5))
  await click('自动分配素材池')
  await click('左 1 右 4')
  const slots = await Promise.all([0,1,2,3,4].map(i=>rect(tile(0,i))))
  near(slots[0].y,slots[1].y)
  near(slots[1].x,slots[2].x)
  near(slots[3].x,slots[4].x)
  near(slots[0].y+slots[0].height,slots[4].y+slots[4].height)
  assert.deepEqual(await el('[data-label]').evaluateAll(nodes=>nodes.map(n=>n.dataset.label)),['(a)','(b)','(d)','(c)','(e)'])
  await snap('rows-one-four')
  await page.keyboard.down('Alt')
  await drag(await at(tile(0,0)), await at(tile(0,4)), async () => {
    const swap = await rect(el('.swap-target'))
    near(swap.x, slots[3].x)
    near(swap.width, slots[3].width)
    assert.ok(swap.height > slots[3].height + slots[4].height)
  })
  await page.keyboard.up('Alt')
  assert.deepEqual(await names(), ['2.png','4.png','1.png','3.png','0.png'])
  await undo()
  await undo()
  await upload(files.slice(5))
  await click('自动分配素材池')
  await rowInput.fill('2+0')
  assert.equal(await button('应用').isDisabled(), true)
  await rowInput.fill('2 + 3 + 4')
  await rowInput.press('Enter')
  await checkRows([2,3,4])
  const before = await record()
  assert.deepEqual(before.settings.rowCounts, [2,3,4])
  await snap('rows-two-three-four')
  await reload()
  await checkRows([2,3,4])
  assert.deepEqual(await record(), before)
  const paper = await rect(el('[data-paper]'))
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  const [width,height] = await decoded()
  assert.equal(width,1200)
  near(height,1200 * paper.height / paper.width,1)
  await click('每行 3 张')
  await checkRows([3,3,3])
  const ids = await names()
  await click('自由分栏')
  assert.equal(await el('[data-column]').count(),3)
  await click('按行等高')
  assert.deepEqual(await names(),ids)
  console.log('PASS · row composition, mixed ratios, full-width diagram, split stacks, drag, undo, reload and PNG')
} catch (error) {
  await snap('failed-rows')
  throw error
} finally {
  await finish()
}
