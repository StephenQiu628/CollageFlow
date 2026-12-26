import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { at, base, button, click, context, counts, drag, el, finish, graphic, names, near, open, page, rect, snap, thumb, tile, upload } from './driver.mjs'

const red = [240,22,37,255], green = [23,195,79,255], blue = [23,71,205,255], yellow = [238,177,28,255]
const white = [255,255,255,255], black = [0,0,0,255]
const pngSign = [137,80,78,71,13,10,26,10]
const inputs = label => page.getByLabel(label, {exact:true})
const read = async key => page.evaluate(async key => {
  const db = await new Promise((resolve,reject) => {
    const req = indexedDB.open('CollageFlow')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    const request = db.transaction('workspace').objectStore('workspace').get(key)
    const result = await new Promise((resolve,reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    if (result instanceof Blob) return { size: result.size, type:result.type }
    if (result?.thumbnail) {
      const bmp = await createImageBitmap(result.thumbnail)
      const shape = [bmp.width,bmp.height]
      bmp.close()
      return { meta:result.meta, type:result.thumbnail.type, shape }
    }
    return result
  } finally { db.close() }
},key)

async function saved() {
  await page.waitForFunction(() => document.querySelector('.save-state')?.textContent.includes('已保存到本机'))
  const json = await read('project:1')
  assert.doesNotMatch(json, /data:image|blob:|thumbUrl|base64/)
  return JSON.parse(json)
}
async function number(label,n) {
  await inputs(label+'数值').fill(String(n))
  await inputs(label+'数值').press('Enter')
  assert.equal(await page.getByRole('slider',{name:label,exact:true}).inputValue(), String(n))
}
async function reload() {
  await page.reload({waitUntil:'networkidle'})
  await el('[data-paper]').waitFor()
  await saved()
}

async function exportImage(format, width, height, points=[], capture='') {
  await click('导出高清大图')
  if ([1200,2400,3600].includes(width)) await click(String(width))
  else { await click('自定义'); await inputs('自定义宽度').fill(String(width)) }
  await click(format)
  if (format !== 'PNG') await number('导出质量', 87)
  const dimensions = await el('.export-summary strong').textContent()
  assert.equal(dimensions, width + ' × ' + height + ' px')
  if (capture) await snap(capture)
  const pending = page.waitForEvent('download', { timeout: 16000 })
  await click('下载图片')
  const download = await pending
  assert.equal(await download.failure(), null)
  assert.ok(download.suggestedFilename().endsWith(width + 'x' + height + '.' + format.toLowerCase()))
  const bytes = await readFile(await download.path())
  if (format === 'PNG') assert.deepEqual([...bytes.subarray(0,8)], pngSign)
  else if (format === 'JPG') assert.deepEqual([...bytes.subarray(0,3)], [255,216,255])
  else assert.equal(bytes.subarray(8,12).toString(), 'WEBP')
  const decoded = await page.evaluate(async ({bytes,points}) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    const canvas = document.createElement('canvas')
    canvas.width = image.width; canvas.height = image.height
    const ctx = canvas.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(image,0,0)
    const pixels = points.map(([x,y]) => [...ctx.getImageData(x,y,1,1).data])
    image.close()
    return {width:canvas.width,height:canvas.height,pixels}
  }, {bytes:[...bytes],points})
  assert.equal(decoded.width,width)
  assert.equal(decoded.height,height)
  console.log('decoded',format,width,height,'bytes',bytes.length)
  await download.delete()
  return decoded.pixels
}

try {
  await open()
  assert.equal(await button('导出高清大图').isDisabled(),true)
  await click('1 栏')
  await number('间距',0); await number('外边距',0); await number('圆角',0)
  const source = await graphic('原图-带单像素标记.png',2400,1500)
  await upload([source])
  await click('自动分配素材池')
  const first = await saved()
  const id = first.poolAssetIds[0]
  const meta = await read('asset:'+id)
  assert.equal(meta.meta.thumbUrl, undefined)
  assert.equal(meta.meta.naturalWidth, 2400)
  assert.equal(meta.meta.naturalHeight, 1500)
  assert.deepEqual(meta.shape, [1200,750])
  assert.equal(meta.type, 'image/jpeg')
  assert.deepEqual(await read('original:'+id), { size:source.buffer.length, type:'image/png' })
  const firstUrl = await thumb(0).locator('img').getAttribute('src')
  assert.ok(firstUrl.startsWith('blob:'))
  assert.equal(await page.evaluate(() => localStorage.length),0)
  await reload()
  assert.deepEqual(await saved(),first)
  assert.deepEqual(await counts(),[1])
  const secondUrl = await thumb(0).locator('img').getAttribute('src')
  assert.ok(secondUrl.startsWith('blob:') && secondUrl!==firstUrl)
  console.log('PASS · IndexedDB raw / thumbnail / JSON / rehydration')
  const p = await exportImage('PNG',2400,1500,[[27,33],[26,33],[28,33],[2300,50],[80,1250],[2000,1200]],'export')
  assert.deepEqual(p, [[5,8,9,255],red,red,green,blue,yellow])
  console.log('PASS · original single-pixel detail preserved at 1:1')
  await exportImage('JPG',1200,750)
  await exportImage('WebP',3600,2250,[],'large')
  const settings = (await saved()).settings
  assert.equal(settings.exportQuality,0.87)
  assert.equal(settings.exportFormat,'image/webp')
  await click('导出高清大图'); await click('自定义')
  for (const x of ['','0','-7','33.5','56000','26000']) {
    await inputs('自定义宽度').fill(x)
    assert.equal(await button('下载图片').isDisabled(),true)
    assert.ok(await el('.export-error').textContent())
  }
  await click('取消')
  console.log('PASS · PNG/JPEG/WebP signatures, dimensions, quality, bad input guards')
  await tile(0).locator('.tile-surface').click()
  await click('旋转 90°')
  const rotated = await exportImage('PNG',640,1024,[[80,100],[560,100],[80,900],[560,900]])
  assert.deepEqual(rotated,[blue,red,yellow,green])
  await tile(0).locator('.tile-surface').click()
  await click('1:1')
  await number('图像缩放', 150)
  await tile(0).locator('.tile-surface').dblclick()
  const [x,y] = await at(tile(0))
  const size = await rect(tile(0))
  await drag([x,y],[x+size.width*0.2,y-size.height*0.15])
  await page.keyboard.press('Escape')
  const state = await saved()
  const crop = state.columns[0].tiles[0].crop
  near(crop.panX,0.8,0.02)
  near(crop.panY,-0.15/0.7,0.02)
  assert.equal(crop.rotation,90)
  await reload()
  assert.deepEqual(await saved(),state)
  const rotatedImg = await rect(tile(0).locator('img'))
  const frame = await rect(tile(0))
  near((rotatedImg.x+rotatedImg.width/2-frame.x)/frame.width,0.7,0.003)
  near((rotatedImg.y+rotatedImg.height/2-frame.y)/frame.height,0.35,0.003)
  const cropped = await exportImage('PNG',1000,1000,[[660,310],[740,310],[660,390],[740,390]],'cropped-export')
  assert.deepEqual(cropped,[blue,red,yellow,green])
  console.log('PASS · rotated and panned color boundaries in CSS and exported PNG after refresh')
  await click('清空工程'); await el('dialog .destructive').click()
  await saved(); await reload()
  assert.deepEqual(await counts(),[0,0,0])
  assert.equal(await read('asset:'+id),undefined)
  assert.equal(await read('original:'+id),undefined)
  console.log('PASS · unreferenced files released after reload')
  await click('2 栏')
  await click('纯黑')
  await number('圆角',20)
  await upload([await graphic('alpha.png',500,500,true),await graphic('B.png',500,500)])
  await click('自动分配素材池')
  const edges = await exportImage('PNG',1200,616,[[5,5],[24,24],[80,80],[510,80],[600,350],[610,25],[655,80],[1140,80]])
  assert.deepEqual(edges,[black,black,red,black,black,black,red,green])
  await click('纯白')
  const alpha = await exportImage('PNG',2400,1232,[[1020,160],[1200,600],[20,20]])
  assert.deepEqual(alpha,[white,white,white])
  console.log('PASS · transparent PNG / border radius / padding / gap / background')
  await saved()
  const other = await context.newPage()
  await other.goto(base,{waitUntil:'networkidle'})
  const secondary = await other.locator('.save-state').innerText()
  assert.match(secondary,/另一窗口/)
  await other.getByRole('button',{name:'关闭提示'}).click()
  await other.getByRole('button',{name:'1 栏', exact:true}).click()
  assert.equal((await saved()).columns.length,2)
  await other.close()
  await reload()
  assert.deepEqual(await names(0), ['alpha.png'])
  assert.deepEqual(await names(1), ['B.png'])
  console.log('PASS · second session cannot overwrite the active figure')
} catch (e) {
  console.log('storage state:',await el('.save-state').textContent().catch(()=>''), 'error:',await el('.export-error').allTextContents())
  await snap('failed-export')
  throw e
} finally { await finish() }
