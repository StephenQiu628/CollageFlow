import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PDFDocument, rgb } from 'pdf-lib'
import { base, button, click, context, counts, el, finish, graphic, names, open, page, snap, undo, upload } from './driver.mjs'
import { field, num, record, reload, saved } from './paper-driver.mjs'

const index = () => record('library:1')
const dismiss = async () => { await click('关闭'); await el('dialog').waitFor({ state: 'hidden' }) }
const enter = async () => {
  await click('本机工程')
  await el('.library-dialog').waitFor()
}
const change = async name => {
  await click(name)
  await el('dialog').waitFor({ state: 'hidden' })
  await saved()
}
const wide = { width: 1280, height: 650 }
const first = 'Figure 1 · DSC', second = 'Figure 2 · WAXD', third = 'Figure S1 · revision'

// Test only the isolated Chromium profile created in driver.mjs.
async function storage(operation = 'read') {
  return page.evaluate(async operation => {
    const db = await new Promise((resolve, reject) => {
      const q = indexedDB.open('CollageFlow')
      q.onsuccess = () => resolve(q.result)
      q.onerror = () => reject(q.error)
    })
    const tx = db.transaction('workspace', 'readwrite')
    const store = tx.objectStore('workspace')
    const complete = new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    const read = q => new Promise((resolve, reject) => {
      q.onsuccess = () => resolve(q.result)
      q.onerror = () => reject(q.error)
    })
    const project = await read(store.get('project:1'))
    const index = await read(store.get('library:1'))
    if (operation === 'legacy' || operation === 'missing-index') store.delete('library:1')
    if (operation === 'legacy' || operation === 'legacy-indexed')
      store.put(JSON.stringify({ ...JSON.parse(project), version: 1 }), 'project:1')
    if (operation === 'previews') {
      for (const id of JSON.parse(project).poolAssetIds) {
        const key = 'asset:' + id
        const data = await read(store.get(key))
        delete data.thumbnail
        delete data.transparentPreview
        store.put(data, key)
      }
    }
    if (operation === 'future') {
      const key = 'archive:' + JSON.parse(index).recent[0].id
      const other = JSON.parse(await read(store.get(key)))
      store.put(JSON.stringify({ ...other, version: 99 }), key)
    }
    if (operation === 'missing-selection') {
      const key = 'archive:' + JSON.parse(index).recent[0].id
      const [pdf, , tiff] = JSON.parse(await read(store.get(key))).poolAssetIds
      store.delete('asset:' + pdf)
      store.delete('asset:' + tiff)
    }
    const keys = await read(store.getAllKeys())
    if (operation === 'v1.1') {
      // The old reader rejected any version other than 1 *before* deleting
      // all previews and originals outside the active project's asset pool.
      const active = JSON.parse(project)
      if (active.version === 1) {
        for (const key of keys) {
          const id = /^(?:original|asset):(.+)$/.exec(key)?.[1]
          if (id && !active.poolAssetIds.includes(id)) store.delete(key)
        }
      }
    }
    await complete
    db.close()
    return { project, index, keys }
  }, operation)
}
function blockWrites({ prefix, migration }) {
  if (migration && !sessionStorage.getItem('migration-test')) return
  if (migration) sessionStorage.removeItem('migration-test')
  const put = IDBObjectStore.prototype.put
  window.allowStorage = () => { IDBObjectStore.prototype.put = put }
  IDBObjectStore.prototype.put = function(value, key) {
    if (this.name === 'workspace' && key.startsWith(prefix)) throw new DOMException('full', 'QuotaExceededError')
    return put.call(this, value, key)
  }
}
const refuseWrites = prefix => page.evaluate(blockWrites, { prefix })
async function checkFit() {
  const fits = await el('dialog').evaluate(d => d.scrollWidth <= d.clientWidth + 1
    && d.getBoundingClientRect().top >= 0 && d.getBoundingClientRect().bottom <= innerHeight
    && [...d.querySelectorAll('button')].every(b => b.getBoundingClientRect().right <= innerWidth))
  assert.ok(fits, 'project controls should fit on screen')
}

// Two uncompressed 16-bit TIFF frames, each with three equal gray bands.
function microscope() {
  const w = 60, h = 30, size = w * h * 2, directory = 6 + 6 * 12, stride = size + directory
  const bytes = Buffer.alloc(8 + 2 * stride)
  bytes.set([73, 73, 42, 0, 8])
  for (const [i, levels] of [[50, 80, 100], [100, 900, 1700]].entries()) {
    const start = 8 + i * stride, data = start + directory
    const tags = [[256, w], [257, h], [258, 16], [262, 1], [273, data], [279, size]]
    bytes.writeUInt16LE(tags.length, start)
    tags.forEach(([id, value], j) => {
      const pos = start + 2 + 12 * j
      bytes.writeUInt16LE(id, pos)
      bytes.writeUInt16LE(id === 273 || id === 279 ? 4 : 3, pos + 2)
      bytes.writeUInt32LE(1, pos + 4)
      bytes.writeUInt32LE(value, pos + 8)
    })
    if (!i) bytes.writeUInt32LE(start + stride, data - 4)
    for (let n = 0; n < w * h; n++) bytes.writeUInt16LE(levels[Math.floor((n % w) / 20)], data + n * 2)
  }
  return bytes
}

async function backup() {
  await click('保存副本')
  assert.match(await el('.project-dialog').innerText(), /全部页面/)
  const next = page.waitForEvent('download')
  await click('下载副本')
  const file = await next
  try {
    const buffer = await readFile(await file.path())
    const end = 16 + buffer.readUInt32BE(8)
    return { buffer, meta: JSON.parse(buffer.subarray(16, end).toString()), originals: buffer.subarray(end) }
  } finally { await file.delete() }
}

async function mixedRoundtrip() {
  const title = 'Figure 3 · PDF + TIFF'
  await enter()
  await click('新建工程')
  await field('工程名称').fill(title)
  await change('创建并打开')
  const source = await PDFDocument.create()
  for (const color of [rgb(1,0,0), rgb(0,0,1)]) {
    source.addPage([240, 120]).drawRectangle({ width: 240, height: 120, color })
  }
  const pdf = Buffer.from(await source.save()), tiff = microscope()
  await el('input[type=file]').first().setInputFiles([
    { name: 'DSC.pdf', mimeType: 'application/pdf', buffer: pdf },
    { name: 'stack.tif', mimeType: 'image/tiff', buffer: tiff },
  ])
  await field('批量选页').check()
  await field('导入页码').fill('2,1')
  await click('导入 2 页')
  await field('TIFF 页码').selectOption('2')
  await el('.tiff-mapping').filter({ hasText: '100 – 1700' }).waitFor()
  await field('黑点').fill('500')
  await field('白点').fill('1500')
  await click('导入此页')
  await el('.asset-entry').nth(2).waitFor()
  await click('自动分配素材池')
  const prior = await record()
  const { buffer, meta, originals } = await backup()
  assert.equal(buffer.readUInt16BE(4), 1)
  assert.equal(meta.doc.version, 1)
  assert.deepEqual(meta.files.map(f => f.blob), [0,0,1])
  assert.deepEqual(meta.files.slice(0,2).map(f => f.pdfPage), [2,1])
  assert.deepEqual(meta.files[2].tiff, { page: 2, black: 500, white: 1500 })
  assert.deepEqual(originals, Buffer.concat([pdf, tiff]))
  await field('选择工程文件').setInputFiles({ name: title + '.collageflow', mimeType: 'application/octet-stream', buffer })
  await change('打开此工程')
  const opened = await index()
  assert.equal(opened.current.name, title + ' 2')
  assert.deepEqual(await record('archive:' + opened.recent[0].id), prior)
  const restored = await record()
  assert.ok(restored.poolAssetIds.every(id => !prior.poolAssetIds.includes(id)))
  await storage('previews')
  await reload()
  assert.deepEqual(await el('.asset-name').allTextContents(), ['P2 · DSC.pdf', 'P1 · DSC.pdf', 'P2 · stack.tif'])
  const pixels = await el('.asset-drag img').evaluateAll(images => Promise.all(images.map(async img => {
    await img.decode()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(img, 0, 0, 120, 60)
    return [...ctx.getImageData(60, 30, 1, 1).data].slice(0, 3)
  })))
  const expected = [[0,0,255], [255,0,0], [102,102,102]]
  assert.ok(pixels.every((rgb, i) => rgb.every((v, j) => Math.abs(v - expected[i][j]) <= 2)), JSON.stringify(pixels))
  const rebuilt = await backup()
  assert.deepEqual(rebuilt.originals, originals)
  assert.deepEqual(rebuilt.meta.files[2].tiff, meta.files[2].tiff)
  await enter()
  await click('复制 ' + opened.current.name)
  await field('工程名称').fill('多相体系拉伸曲线'.repeat(8))
  await change('复制并打开')
  await enter()
  await checkFit()
  await field('搜索工程').fill('figure 2')
  assert.equal(await el('.library-list li').count(), 1)
  await change('打开工程 ' + second)
  const lost = await storage('missing-selection')
  const target = JSON.parse(lost.index).recent[0].name
  await enter()
  await click('打开工程 ' + target)
  await el('dialog [role=alert]').filter({ hasText: '2 个素材' }).waitFor()
  assert.deepEqual(await storage(), lost, 'missing page/window must not silently switch to the first page')
  await dismiss()
  console.log('PASS · PDF page order, 16-bit TIFF page/window, byte-identical multi-page originals, preview reconstruction and project search')
}

try {
  await page.setViewportSize(wide)
  await open()
  await click('2 栏')
  await num('间距', 9)
  await upload([await graphic('DSC.png', 550, 410)])
  await click('自动分配素材池')
  const original = await record()
  const [id] = original.poolAssetIds
  const raw = await storage('missing-index')
  assert.equal(JSON.parse(raw.project).version, 2)
  const orphaned = await storage()
  assert.equal(orphaned.index, undefined)
  await reload()
  await el('.notice').waitFor()
  await click('关闭提示')
  assert.deepEqual(await names(0), ['DSC.png'])
  await click('3 栏')
  assert.deepEqual(await storage(), orphaned, 'an unindexed v2 slot must stay read-only, even with no inactive projects')

  await storage('legacy')
  const v1 = await storage()
  assert.deepEqual(JSON.parse(v1.project), original)
  assert.equal(v1.index, undefined)
  await page.addInitScript(blockWrites, { prefix: 'library:1', migration: true })
  await page.evaluate(() => sessionStorage.setItem('migration-test', '1'))
  await page.reload({ waitUntil: 'networkidle' })
  await el('.save-state.warn').waitFor()
  assert.deepEqual(await storage(), v1, 'failed migration must roll back the v2 marker as well as the index')
  await page.reload({ waitUntil: 'networkidle' })
  await saved()
  assert.equal((await storage()).project, raw.project)
  assert.deepEqual(await record(), original)
  const legacy = await index()
  assert.equal(legacy.current.name, '未命名工程')
  assert.equal(legacy.recent.length, 0)
  await enter()
  assert.ok(await button('删除 未命名工程').isDisabled())
  await click('重命名 未命名工程')
  await field('工程名称').fill('   ')
  assert.ok(await button('保存名称').isDisabled())
  await field('工程名称').fill(first)
  await click('保存名称')
  await button('当前工程 ' + first).waitFor()
  await click('样式模板')
  await click('保存当前样式')
  await field('样式名称').fill('ACS')
  await click('保存样式')
  await button('应用样式 ACS').waitFor()
  await click('最近打开')
  await click('新建工程')
  await field('工程名称').fill(first)
  assert.ok(await button('创建并打开').isDisabled())
  await field('工程名称').fill(second)
  await change('创建并打开')
  assert.deepEqual((await index()).recent.map(p => p.name), [first])
  assert.deepEqual(await record('archive:' + legacy.current.id), original)
  assert.deepEqual(await counts(), [0,0,0])
  assert.ok(await el('.history-group button').first().isDisabled())
  await upload([await graphic('WAXD.png', 490, 420)])
  await click('自动分配素材池')
  await click('网格对齐')
  const other = await record()
  const protectedLibrary = await storage()
  assert.ok(!other.poolAssetIds.includes(id) && protectedLibrary.keys.includes('original:' + id))
  await storage('v1.1')
  assert.deepEqual(await storage(), protectedLibrary, 'the legacy collector must stop before deleting inactive originals')
  await storage('legacy-indexed')
  await reload()
  assert.deepEqual(await storage(), protectedLibrary, 'an indexed legacy workspace upgrades without changing existing records')
  assert.deepEqual(await record(), other)
  assert.deepEqual(await record('archive:' + legacy.current.id), original)
  console.log('PASS · local v2 downgrade guard, missing-index protection and transactional v1 migration retry')
  await enter()
  await click('样式模板')
  await click('应用样式 ACS')
  await change('确认应用')
  const styled = await record()
  assert.deepEqual(styled.columns, other.columns)
  assert.equal(styled.settings.grid, other.settings.grid)
  assert.equal(styled.settings.gap, 9)
  await undo()
  assert.deepEqual(await record(), other)
  console.log('PASS · legacy migration, automatic archival, protected current project, saved styles and undo')

  await enter()
  await click('复制 ' + first)
  await field('工程名称').fill(third)
  await change('复制并打开')
  assert.deepEqual(await record(), original)
  assert.deepEqual(await names(0), ['DSC.png'])
  await upload([await graphic('revision-only.png', 445, 390)])
  const local = (await record()).poolAssetIds[1]
  await enter()
  await change('打开工程 ' + second)
  await enter()
  await checkFit()
  await snap('library-wide')
  await page.setViewportSize({ width: 320, height: 580 })
  await checkFit()
  await snap('library-narrow')
  await click('删除 ' + third)
  await checkFit()
  await click('取消')
  assert.equal((await index()).recent.length, 2)
  await click('删除 ' + third)
  await click('确认删除')
  await button('打开工程 ' + third).waitFor({ state: 'detached' })
  await dismiss()
  await page.setViewportSize(wide)
  const keys = (await storage()).keys
  assert.ok(keys.includes('original:' + id) && keys.includes('asset:' + id))
  assert.ok(!keys.includes('original:' + local) && !keys.includes('asset:' + local))
  await reload()
  assert.ok((await storage()).keys.includes('original:' + id))
  await enter()
  await change('打开工程 ' + first)
  assert.deepEqual(await record(), original)
  assert.deepEqual(await names(0), ['DSC.png'])
  await click('保存副本')
  assert.equal(await field('工程文件名').inputValue(), first)
  await click('取消')
  console.log('PASS · duplicate of inactive figure, narrow and wide layouts, shared originals protected during deletion and reload')

  await click('3 栏')
  await saved()
  const before = await storage()
  await refuseWrites('archive:')
  await enter()
  await click('打开工程 ' + second)
  await el('dialog [role=alert]').waitFor()
  assert.deepEqual(await storage(), before, 'a partial archive transaction must roll back')
  await dismiss()
  await page.evaluate(() => window.allowStorage())
  await undo()
  assert.deepEqual(await record(), original)
  await refuseWrites('project:1')
  await click('4 栏')
  await el('.save-state.warn').waitFor()
  await enter()
  await click('打开工程 ' + second)
  await el('dialog [role=alert]').waitFor()
  assert.deepEqual(JSON.parse((await storage()).project), { ...original, version: 2 })
  assert.deepEqual(await counts(), [1,0,0,0])
  await page.evaluate(() => window.allowStorage())
  await change('打开工程 ' + second)
  assert.deepEqual(await record(), other)
  assert.equal((await record('archive:' + legacy.current.id)).columns.length, 4)
  console.log('PASS · rejected writes roll back the whole switch, preserve Undo and block unsaved transitions until retry')
  await mixedRoundtrip()
  assert.deepEqual(await record(), other)

  // Simulate a second client without Web Locks. Only the index changes in
  // the main tab. A stale client must not clobber the active slot on edit.
  const stale = await context.newPage()
  await stale.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
  await stale.goto(base, { waitUntil: 'networkidle' })
  assert.match(await stale.locator('.save-state').innerText(), /已保存/)
  await enter()
  await click('重命名 ' + second)
  await field('工程名称').fill('WAXD 2')
  await click('保存名称')
  await button('当前工程 WAXD 2').waitFor()
  await dismiss()
  const latest = await storage()
  await stale.getByRole('button', { name: '4 栏', exact: true }).click()
  await stale.locator('.save-state.warn').waitFor({ timeout: 5400 })
  assert.deepEqual(await storage(), latest)
  await stale.close()
  await storage('future')
  await page.reload({ waitUntil: 'networkidle' })
  await el('.notice').waitFor()
  await click('关闭提示')
  assert.deepEqual(await names(0), ['WAXD.png'])
  await click('1 栏')
  const safe = await storage()
  assert.equal(safe.index, latest.index)
  assert.equal(safe.project, latest.project)
  assert.ok(safe.keys.includes('original:' + id))
  console.log('PASS · stale index rejected without Web Locks, unknown archive version protects all projects and originals')
} catch (e) {
  await snap('failed-library')
  throw e
} finally { await finish() }
