import assert from 'node:assert/strict'
import { at, base, button, click, context, drag, el, finish, graphic, open, page, redo, snap, tile, undo, upload } from './driver.mjs'

const picker = el('dialog .photo-picker')
const panel = tile(0).locator('.tile-surface')
const selection = () => el('.asset-info [title]').first().getAttribute('title')
const frames = () => el('[data-tile]').evaluateAll(items => items.map(node => {
  const { x, y, width, height } = node.getBoundingClientRect()
  return { id: node.dataset.tile, x, y, width, height }
}))

async function project() {
  await page.waitForFunction(() => document.querySelector('.save-state')?.textContent.includes('已保存到本机'))
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('CollageFlow')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const req = db.transaction('workspace').objectStore('workspace').get('project:1')
        req.onsuccess = () => resolve(JSON.parse(req.result))
        req.onerror = () => reject(req.error)
      })
    } finally { db.close() }
  })
}

async function chooseFile(file, tab = page) {
  const [dialog] = await Promise.all([
    tab.waitForEvent('filechooser', { timeout: 4600 }),
    tab.getByRole('button', { name: '从电脑选择图片', exact: true }).click(),
  ])
  assert.equal(dialog.isMultiple(), false)
  await dialog.setFiles(file)
}

try {
  await open()
  const a = await graphic('field-a.png', 900, 600)
  const b = await graphic('field-b.png', 320, 480)
  const c = await graphic('field-c.png', 640, 480)
  const replacement = await graphic('detail.png', 700, 280)
  const vector = { name: 'profile.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="180" viewBox="0 0 420 180">' +
    '<rect width="420" height="180" fill="#165495"/><path d="M0 160L100 40L300 130L420 30" stroke="white" fill="none"/></svg>') }
  await upload([a, b, c])
  await click('自动分配素材池')
  await panel.click()
  await click('旋转 90°')
  const zoom = page.getByLabel('图像缩放数值', { exact: true })
  await zoom.fill('165')
  await zoom.press('Enter')
  await panel.dblclick()
  const [x, y] = await at(panel)
  await drag([x, y], [x + 19, y - 14])
  await page.keyboard.press('Escape')
  const initial = await project()
  const original = initial.columns[0].tiles[0]
  assert.equal(original.crop.rotation, 90)
  assert.equal(original.crop.scale, 1.65)
  assert.ok(original.crop.panX && original.crop.panY)
  const bounds = await frames()

  await click('替换图片')
  assert.equal(await button('保留原排版').getAttribute('aria-pressed'), 'true')
  assert.equal(await button('选择素材 field-a.png').count(), 0)
  await snap('replace')
  for (const key of ['Delete', 'Control+z', 'Alt+ArrowRight']) await page.keyboard.press(key)
  await page.evaluate(async () => {
    const png = await new Promise(resolve => document.createElement('canvas').toBlob(resolve))
    const data = new DataTransfer()
    data.items.add(new File([png], 'unwanted.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, cancelable: true }))
  })
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'detached' })
  assert.equal(await selection(), a.name)
  assert.deepEqual(await project(), initial)
  await click('替换图片')
  await click('选择素材 field-b.png')
  await picker.waitFor({ state: 'detached' })
  const reused = await project()
  const changed = reused.columns[0].tiles[0]
  assert.deepEqual(changed, { ...original, assetId: initial.poolAssetIds[1], aspectMode: 'custom', customAspectRatio: 2 / 3 })
  assert.deepEqual(reused.poolAssetIds, initial.poolAssetIds)
  assert.deepEqual(await frames(), bounds)
  assert.equal(await selection(), b.name)
  assert.equal(await el('.asset-entry').nth(1).locator('.used-count').textContent(), '2')
  await undo()
  assert.deepEqual(await project(), initial)
  await redo()
  assert.deepEqual(await project(), reused)
  console.log('PASS · picker isolation / pool reuse / exact geometry and crop / single undo and redo')

  await click('替换图片')
  await chooseFile({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('corrupt') })
  await picker.getByRole('alert').waitFor()
  assert.deepEqual(await project(), reused)
  await chooseFile(vector)
  await picker.waitFor({ state: 'detached' })
  const fromDisk = await project()
  assert.equal(fromDisk.poolAssetIds.length, 4)
  assert.deepEqual(fromDisk.columns[0].tiles[0], { ...changed, assetId: fromDisk.poolAssetIds[3] })
  assert.equal(await selection(), vector.name)
  assert.deepEqual(await frames(), bounds)
  await undo()
  assert.deepEqual(await project(), reused)
  assert.equal(await el('.asset-entry').count(), 3)
  await redo()
  assert.deepEqual(await project(), fromDisk)
  await page.reload({ waitUntil: 'networkidle' })
  await panel.click()
  assert.equal(await selection(), vector.name)
  assert.deepEqual(await project(), fromDisk)
  assert.deepEqual(await frames(), bounds)
  console.log('PASS · broken image rollback / disk SVG import and swap as one step / reload')

  await click('替换图片')
  await click('完整显示新图')
  await chooseFile(replacement)
  await picker.waitFor({ state: 'detached' })
  const full = await project()
  const fresh = full.columns[0].tiles[0]
  assert.equal(fresh.id, original.id)
  assert.equal(fresh.aspectMode, 'original')
  assert.deepEqual(fresh.crop, { scale: 1, panX: 0, panY: 0, rotation: 90 })
  assert.equal(await selection(), replacement.name)
  assert.equal(await el('.crop-note').count(), 0)
  await undo()
  assert.deepEqual(await project(), fromDisk)

  const second = await context.newPage()
  second.setDefaultTimeout(4600)
  await second.goto(base, { waitUntil: 'networkidle' })
  await second.locator('.notice button').click()
  await second.locator('.tile-surface').first().click()
  await second.getByRole('button', { name: '替换图片', exact: true }).click()
  await chooseFile(replacement, second)
  await second.locator('dialog .photo-picker').waitFor({ state: 'detached' })
  await second.locator('.asset-info [title="detail.png"]').waitFor()
  await second.close()
  assert.deepEqual(await project(), fromDisk)
  console.log('PASS · full replacement with PNG / temporary window leaves saved project untouched')

  await upload(Array.from({ length: 8 }, (_, i) => ({ ...a, name: 'sample-' + i + '.png' })))
  await page.setViewportSize({ width: 320, height: 720 })
  if (!await el('.inspector').isVisible()) await click('显示属性面板')
  await click('替换图片')
  await picker.waitFor()
  assert.equal(await button('保留原排版').getAttribute('aria-pressed'), 'true')
  assert.ok(await el('dialog').evaluate(d => d.scrollWidth <= d.clientWidth && d.clientWidth <= innerWidth))
  await picker.getByLabel('搜索素材文件名').fill('SAMPLE-7')
  assert.equal(await picker.locator('.picker-grid button').count(), 1)
  await snap('replace-mobile')
  await click('选择素材 sample-7.png')
  await picker.waitFor({ state: 'detached' })
  assert.equal(await selection(), 'sample-7.png')
  assert.equal((await project()).columns[0].tiles[0].id, original.id)
  console.log('PASS · 320 px picker / asset search / default framing restored')
} catch (error) {
  await snap('failed-replace')
  throw error
} finally { await finish() }
