import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { at, base, browser, button, click, counts, drag, el, finish, graphic, near, open, page, rect, snap, thumb, tile, undo, upload } from './driver.mjs'

const dir = await mkdtemp(join(tmpdir(),'collageflow-fixture-'))
const foreign = []
page.on('request', r => {
  if (/^https?:/i.test(r.url()) && !r.url().startsWith(base)) foreign.push(r.url())
})
const saved = () => page.waitForFunction(()=>document.querySelector('.save-state')?.textContent.includes('已保存到本机'))
const input = name => page.getByLabel(name + '数值',{exact:true})
async function number(name,v) {
  await input(name).fill(String(v))
  await input(name).press('Enter')
}
async function clear() {
  await click('清空工程')
  await el('dialog .destructive').click()
  await saved()
}

try {
  await open()
  const a = await graphic('test.png',640,480)
  const b = await graphic('test2.png',690,500)
  await mkdir(join(dir,'sub'))
  await writeFile(join(dir,'field.png'),a.buffer)
  await writeFile(join(dir,'sub','field2.png'),b.buffer)
  await writeFile(join(dir,'note.txt'),'Not an image')
  await writeFile(join(dir,'corrupted.png'),'invalid image')
  const chooser = page.waitForEvent('filechooser')
  await click('选择文件夹')
  await (await chooser).setFiles(dir)
  await thumb(1).waitFor()
  assert.equal(await el('.asset-entry').count(), 2)
  assert.match(await el('.toast').textContent(), /1 项未能读取/)
  assert.deepEqual(await counts(),[0,0,0])
  await click('自动分配素材池')
  await saved()
  await page.reload({waitUntil:'networkidle'})
  assert.deepEqual(await counts(),[1,1,0])
  console.log('PASS · nested folder picker / isolated corrupt file / persistence')

  const slider = page.getByRole('slider',{name:'间距',exact:true})
  await drag(await at(slider,.25),await at(slider,.8))
  assert.ok(Number(await slider.inputValue())>48)
  await undo()
  assert.equal(await slider.inputValue(),'16')
  await number('间距',100)
  assert.equal(await slider.inputValue(),'64')
  await number('间距',-16)
  assert.equal(await slider.inputValue(),'0')
  await button('重置画布设置').click()
  assert.equal(await slider.inputValue(),'16')
  const handle = el('.col-handle').first()
  const initialWidth = (await rect(tile(0))).width
  const [x,y] = await at(handle)
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x-98,y)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  near((await rect(tile(0))).width,initialWidth)
  await tile(0).locator('.tile-surface').click()
  await page.keyboard.press('Alt+ArrowRight')
  assert.deepEqual(await counts(),[0,2,0])
  await undo()
  await tile(0).locator('.tile-surface').dblclick()
  await page.mouse.move(...await at(tile(0)))
  await page.mouse.wheel(0,-100)
  await page.waitForTimeout(350)
  await page.mouse.click(5,65)
  assert.equal(await el('.thirds').count(),0)
  console.log('PASS · grouped range edits / numeric limits / gesture rollback / keyboard / outside crop')
  await clear()
  const solid = await page.evaluate(async () => {
    const c=document.createElement('canvas')
    c.width=480; c.height=360
    const ctx=c.getContext('2d')
    ctx.fillStyle='#112233';ctx.fillRect(0,0,480,360)
    const blob=await new Promise(resolve=>c.toBlob(resolve))
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  })
  await upload(Array.from({ length:6 }, (_,i) => ({name:'solid'+i+'.png',mimeType:'image/png',buffer:Buffer.from(solid)})))
  await click('自动分配素材池')
  await number('外边距',0)
  await number('间距',0)
  await number('圆角',0)
  await click('导出高清大图')
  await click('自定义')
  await page.getByLabel('自定义宽度').fill('1223')
  const ready=page.waitForEvent('download')
  await click('下载图片')
  const download=await ready
  const data=await readFile(await download.path())
  const scan=await page.evaluate(async bytes => {
    const src = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    const c = document.createElement('canvas')
    c.width=src.width;c.height=src.height
    const ctx=c.getContext('2d')
    ctx.drawImage(src,0,0)
    const {data}=ctx.getImageData(0,0,c.width,c.height)
    let count=0,max=0
    for(let i=0;i<data.length;i+=4) {
      const error=Math.max(Math.abs(data[i]-17),Math.abs(data[i+1]-34),Math.abs(data[i+2]-51))
      if(error>1)count++
      max=Math.max(max,error)
    }
    return {width:c.width,height:c.height,count,max}
  },[...data])
  console.log('solid-field seam scan',scan)
  await download.delete()
  assert.equal(scan.count,0)
  await clear()
  assert.deepEqual(foreign,[])
  console.log('PASS · no external requests / no seams across subpixel boundaries')

  const noDb = await browser.newContext()
  const fallback = await noDb.newPage()
  await fallback.addInitScript(()=>Object.defineProperty(window,'indexedDB',{value:undefined}))
  await fallback.goto(base,{ waitUntil:'networkidle' })
  assert.match(await fallback.locator('.save-state').textContent(), /仅本次可用/)
  await fallback.locator('.notice button').click()
  await fallback.locator('input[type=file]').first().setInputFiles([a])
  await fallback.locator('.quick-add').click()
  await fallback.locator('.export-btn').click()
  const promise=fallback.waitForEvent('download')
  await fallback.getByRole('button',{name:'下载图片'}).click()
  const out=await promise
  assert.equal(await out.failure(),null)
  await out.delete()
  await noDb.close()
  console.log('PASS · IndexedDB disabled still supports in-memory editing and original download')
} catch(e) {
  await snap('failed-edge')
  throw e
} finally {
  await rm(dir,{recursive:true,force:true})
  await finish()
}
