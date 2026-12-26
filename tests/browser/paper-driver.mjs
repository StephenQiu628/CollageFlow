import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { click, page, el } from './driver.mjs'

export const field = name => page.getByLabel(name, { exact: true })
export async function fill(name, value) {
  const input = field(name)
  await input.fill(String(value))
  await input.press('Enter')
}
export const num = (name, value) => fill(name + '数值', value)
export const saved = async () => page.waitForFunction(() => document.querySelector('.save-state')?.textContent.includes('已保存到本机'))
export async function reload() {
  await saved()
  await page.reload({waitUntil:'networkidle'})
  await el('[data-paper]').waitFor()
}
export async function record(key = 'project:1') {
  await saved()
  const value = await page.evaluate(async key => {
    const db = await new Promise((resolve,reject) => {
      const q = indexedDB.open('CollageFlow')
      q.onsuccess = () => resolve(q.result)
      q.onerror = () => reject(q.error)
    })
    try {
      const value = await new Promise((resolve,reject) => {
        const q = db.transaction('workspace').objectStore('workspace').get(key)
        q.onsuccess = () => resolve(q.result)
        q.onerror = () => reject(q.error)
      })
      return value instanceof Blob ? value.text() : typeof value === 'string' ? JSON.parse(value) : value.meta
    } finally { db.close() }
  },key)
  if (key !== 'project:1') return value
  // Expose the document for comparison to portable v1 manifests and archive
  // snapshots, but require the downgrade guard on the actual local slot.
  assert.equal(value.version, 2)
  return { ...value, version: 1 }
}

export async function decoded(action = '下载图片') {
  const pending = page.waitForEvent('download', { timeout: 16000 })
  await click(action)
  const download = await pending
  try {
    assert.equal(await download.failure(), null)
    const bytes = await readFile(await download.path())
    return await page.evaluate(async bytes => {
      const img = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d',{ willReadFrequently: true })
      ctx.drawImage(img,0,0)
      img.close()
      window.checkExport = ctx
      return [c.width, c.height]
    }, [...bytes])
  } finally { await download.delete() }
}

export async function regions(bounds, threshold = 128) {
  return page.evaluate(({bounds, threshold}) => bounds.map(([x,y,width,height]) => {
    const { data } = window.checkExport.getImageData(x, y, width, height)
    let x0=width, y0=height, x1=-1, y1=-1, count=0
    for(let j=0;j<height;j++) for(let i=0;i<width;i++) {
      const idx=(j*width+i)*4
      if (Math.max(data[idx], data[idx+1], data[idx+2]) > threshold) continue
      count++
      x0=Math.min(x0,i)
      y0=Math.min(y0,j)
      x1=Math.max(x1,i)
      y1=Math.max(y1,j)
    }
    return { x:x+x0, y:y+y0, w:count ? x1-x0+1 : 0, h:count ? y1-y0+1 : 0, count }
  }), {bounds,threshold})
}
