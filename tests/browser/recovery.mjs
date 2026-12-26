import assert from 'node:assert/strict'
import { base, browser, button, click, context, counts, el, finish, graphic, names, open, page, snap, upload } from './driver.mjs'

const saved = async (tab=page) =>
  tab.waitForFunction(()=>document.querySelector('.save-state')?.textContent.includes('已保存到本机'))
const refresh = async () => {
  await page.reload({waitUntil:'networkidle'})
  await el('[data-paper]').waitFor()
}

async function record(action) {
  // Only this test's isolated, newly created browser context is modified.
  return page.evaluate(async action => {
    const db=await new Promise((resolve,reject)=>{
      const r=indexedDB.open('CollageFlow')
      r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
    })
    const tx=db.transaction('workspace','readwrite')
    const store=tx.objectStore('workspace')
    const done=new Promise((resolve,reject)=>{
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)
    })
    const read=key=>new Promise((resolve,reject)=>{
      const r=store.get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
    })
    const json=await read('project:1')
    if (action==='corrupt-preview') {
      const [asset0,asset1]=JSON.parse(json).poolAssetIds
      const a=await read('asset:'+asset0), b=await read('asset:'+asset1)
      delete a.meta.name
      a.transparentPreview='invalid'
      b.thumbnail=new Blob(['broken'],{type:'image/jpeg'})
      store.put(a,'asset:'+asset0)
      store.put(b,'asset:'+asset1)
    } else if (action==='corrupt-original') {
      const [id]=JSON.parse(json).poolAssetIds
      store.put(new Blob(), 'original:'+id)
    } else if (action==='future-project') {
      store.put(JSON.stringify({...JSON.parse(json),version:99}),'project:1')
    }
    await done
    db.close()
    return json
  }, action)
}
async function download(tab) {
  await tab.locator('.export-btn').click()
  const file=tab.waitForEvent('download',{timeout:6000})
  await tab.getByRole('button',{name:'下载图片'}).click()
  const result=await file
  assert.equal(await result.failure(),null)
  await result.delete()
}
try {
  await open()
  const input = [await graphic('field-one.png',800,600),await graphic('field-two.png',800,600)]
  await upload(input)
  await click('自动分配素材池')
  await saved()
  const secondary=await context.newPage()
  await secondary.goto(base,{waitUntil:'networkidle'})
  await secondary.locator('.notice button').click()
  await click('清空工程')
  await el('dialog .destructive').click()
  await saved()
  await refresh()
  assert.deepEqual(await counts(),[0,0,0])
  await download(secondary)
  await secondary.close()
  console.log('PASS · secondary can export after the original tab clears its own workspace')

  await upload(input)
  await click('自动分配素材池')
  await saved()
  await click('清空工程')
  await el('dialog .destructive').click()
  await saved()
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})))
  const writer = await context.newPage()
  await writer.goto(base,{waitUntil:'networkidle'})
  await saved(writer)
  await writer.close()
  const load = page.waitForEvent('load')
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))
  await load
  await saved()
  await page.keyboard.press('Control+z')
  assert.deepEqual(await counts(),[0,0,0])
  assert.equal(await el('.history-group button').first().isDisabled(),true)
  console.log('PASS · restored page cannot reinstate references to collected originals')

  await upload(input)
  await click('自动分配素材池')
  await saved()
  const before = await record('corrupt-preview')
  await refresh()
  await saved()
  assert.deepEqual(await counts(),[1,1,0])
  assert.deepEqual(await names(0),['field-one.png'])
  assert.deepEqual(await names(1),['field-two.png'])
  assert.ok(await el('.asset-entry img').evaluateAll(list => list.every(i => i.naturalWidth>0)))
  assert.equal(await record('read'),before)
  await download(page)
  console.log('PASS · regenerate malformed metadata and unreadable previews from original Blobs')
  await record('corrupt-original')
  await refresh()
  await el('.notice').waitFor()
  assert.deepEqual(await counts(),[0,1,0])
  await click('关闭提示')
  await click('1 栏')
  assert.deepEqual(await counts(),[1])
  await download(page)
  assert.equal(await record('read'),before)
  console.log('PASS · missing original is isolated, recoverable items export, saved document preserved')
  await record('future-project')
  await refresh()
  await el('.notice').waitFor()
  await click('关闭提示')
  await button('2 栏').click()
  assert.equal(JSON.parse(await record('read')).version,99)
  console.log('PASS · unsupported future version is never overwritten')
  // A fresh private window can allow text in IndexedDB but reject Blobs.
  const temporary = await browser.newPage({ acceptDownloads: true })
  try {
    await temporary.addInitScript(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function(value, key) {
        if (value instanceof Blob) throw new DOMException('private window', 'DataCloneError')
        return put.call(this, value, key)
      }
    })
    await temporary.goto(base)
    await saved(temporary)
    await temporary.getByLabel('选择图片', { exact: true }).setInputFiles(await graphic('temporary.png', 120, 60))
    await temporary.locator('.asset-entry').waitFor()
    assert.match(await temporary.locator('.notice').innerText(), /临时编辑.*保存副本/)
    await temporary.getByRole('button', { name: '关闭提示' }).click()
    await temporary.getByRole('button', { name: '保存副本', exact: true }).click()
    const pending = temporary.waitForEvent('download')
    await temporary.getByRole('button', { name: '下载副本' }).click()
    const exported = await pending
    assert.equal(await exported.failure(), null)
    assert.ok(exported.suggestedFilename().endsWith('.collageflow'))
    await exported.delete()
    console.log('PASS · first Blob rejected in a private window, a manual project backup still works')
  } finally { await temporary.close() }
} catch(e) {
  await snap('failed-recovery')
  throw e
} finally {await finish()}
