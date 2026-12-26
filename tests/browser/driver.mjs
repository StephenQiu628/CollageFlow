import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
export const base = process.env.TEST_URL || new URL('../../dist/index.html', import.meta.url).href
export const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
export const context = await browser.newContext({viewport: { width: 1440, height: 900 }, acceptDownloads: true})
export const page = await context.newPage()
export const errors = []
page.setDefaultTimeout(4600)
page.on('pageerror', e => errors.push(e.message))
page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
export const button = name => page.getByRole('button', { name, exact: true })
export const click = async name => button(name).click()
export const el = selector => page.locator(selector)
export const col = i => el('[data-column]').nth(i)
export const tile = (i, j = 0) => col(i).locator('[data-tile]').nth(j)
export const thumb = i => el('.asset-drag').nth(i)
export const rect = async locator => {
  await locator.first().waitFor()
  return locator.first().boundingBox()
}
export const near = (a, b, tol = 0.2) => assert(Math.abs(a - b) < tol, a + ' ≠ ' + b)
export async function at(locator, x = 0.5, y = 0.5) {
  const r = await rect(locator)
  return [r.x + r.width * x, r.y + r.height * y]
}
export async function drag(start, end, check) {
  await page.mouse.move(...start)
  await page.mouse.down()
  await page.mouse.move(...end, { steps: 16 })
  await page.waitForTimeout(70)
  if (check) await check()
  await page.mouse.up()
  await page.waitForTimeout(90)
}
export const counts = async () => el('[data-column]').evaluateAll(cc => cc.map(c => c.querySelectorAll('[data-tile]').length))
export const names = async i => col(i).locator('img').evaluateAll(images => images.map(i => i.alt))
export const undo = async () => { await page.keyboard.press('Control+z'); await page.waitForTimeout(60) }
export const redo = async () => { await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(60) }
export async function open() {
  await page.goto(base, { waitUntil: 'networkidle' })
  await el('[data-paper]').waitFor()
}
export async function snap(name) {
  if (!process.env.SNAP_DIR) return
  await mkdir(process.env.SNAP_DIR, { recursive: true })
  await page.waitForTimeout(220)
  await page.screenshot({ path: process.env.SNAP_DIR + '/' + name + '.png' })
}
export async function finish() {
  if (errors.length) console.error(errors)
  await browser.close()
  assert.deepEqual(errors, [])
}
export async function graphic(name, width, height, alpha = false) {
  const png = await page.evaluate(async ([w,h,alpha]) => {
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d')
    ;['#f01625','#17c34f','#1747cd','#eeb11c'].forEach((color, i) => {
      if (alpha && i === 1) return
      ctx.fillStyle = color
      ctx.fillRect((i % 2) * w/2, (i > 1 ? h/2 : 0), w/2, h/2)
    })
    // A one-pixel test target that would be lost in a resampled preview.
    ctx.fillStyle = '#050809'; ctx.fillRect(27, 11, 1, 41)
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  }, [width, height, alpha])
  return { name, mimeType: 'image/png', buffer: Buffer.from(png) }
}
export const upload = async files => {
  const before = await el('.asset-entry').count()
  await el('input[type=file]').first().setInputFiles(files)
  await el('.asset-entry').nth(before + files.length - 1).waitFor()
}
