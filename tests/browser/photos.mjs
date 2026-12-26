import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { base, button, click, context, el, finish, near, open, page, snap, thumb, tile, upload } from './driver.mjs'
import { field, fill, num, record, regions, reload } from './paper-driver.mjs'

const formats = [
  ['amber.png', 'image/png', 600, 400, 32],
  ['ocean.jpg', 'image/jpeg', 600, 400, 209],
  ['jade.jpeg', 'image/jpeg', 600, 400, 162],
  ['berry.webp', 'image/webp', 300, 200, 315],
  ['exif-6.jpg', 'image/jpeg', 600, 400, 7],
]
const svg = {
  name: 'spectrum.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">' +
    '<rect width="600" height="400" fill="#fff"/>' +
    '<text x="300" y="180" text-anchor="middle" font-size="11px" font-family="Arial">HH</text>' +
    '<path d="M60 320 H180 Q225 320 240 235 Q255 320 300 320 H540" fill="none" stroke="#2360a2" stroke-width="4"/></svg>'),
}

async function fixtures() {
  // An opaque, shaded object against a graduated backdrop and four asymmetric colour targets.
  const urls = await page.evaluate(formats => formats.map(([, mime, w, h, hue], index) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    ctx.scale(w / 600, h / 400)
    const backdrop = ctx.createLinearGradient(0, 0, 80, 400)
    backdrop.addColorStop(0, '#869aa8')
    backdrop.addColorStop(0.62, '#e8eef0')
    backdrop.addColorStop(1, '#b5c1ce')
    ctx.fillStyle = backdrop
    ctx.fillRect(0, 0, 600, 400)
    ctx.save()
    ctx.translate(330, 321)
    ctx.scale(1, 0.19)
    const shadow = ctx.createRadialGradient(-35, 0, 0, 0, 0, 184)
    shadow.addColorStop(0, '#101727e0')
    shadow.addColorStop(1, '#1e335000')
    ctx.fillStyle = shadow
    ctx.fillRect(-190, -190, 380, 380)
    ctx.restore()
    const surface = ctx.createRadialGradient(245, 122, 2, 300, 190, 132)
    for (const [stop, lightness] of [[0, 99], [0.1, 84], [0.28, 63], [0.61, 45], [0.9, 19], [1, 39]]) {
      surface.addColorStop(stop, 'hsl(' + hue + ', 74%, ' + lightness + '%)')
    }
    ctx.fillStyle = surface
    ctx.beginPath()
    ctx.arc(300, 190, 132, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = '#ffffffab'
    ctx.beginPath()
    ctx.ellipse(244, 117, 24, 9, -0.64, 0, 2 * Math.PI)
    ctx.fill()
    const patches = ['#ee2638', '#16c255', '#2848df', '#ffb515']
    patches.forEach((colour, i) => {
      ctx.fillStyle = colour
      ctx.fillRect(i % 2 ? 556 : 20, i < 2 ? 20 : 356, 24, 24)
    })
    if (index !== 4) return c.toDataURL(mime, 0.97)
    // Simulate a camera holding the sensor 90° left. Keep the untagged JPEG as
    // an independent reference for a clockwise rotation after decoding.
    const sensor = document.createElement('canvas')
    sensor.width = h
    sensor.height = w
    const raw = sensor.getContext('2d')
    raw.translate(0, w)
    raw.rotate(-Math.PI / 2)
    raw.drawImage(c, 0, 0)
    return sensor.toDataURL(mime, 0.97)
  }), formats)
  const files = urls.map((url, i) => {
    const [name, mimeType] = formats[i]
    assert.ok(url.startsWith('data:' + mimeType + ';base64,'), name)
    let buffer = Buffer.from(url.split(',')[1], 'base64')
    if (mimeType === 'image/png') assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    if (mimeType === 'image/webp') {
      assert.equal(buffer.toString('ascii', 0, 4), 'RIFF')
      assert.equal(buffer.toString('ascii', 8, 12), 'WEBP')
    }
    if (mimeType === 'image/jpeg') assert.equal(buffer.readUInt16BE(0), 0xffd8)
    if (i === 4) {
      // APP1, Exif, little-endian TIFF IFD with SHORT tag 0x0112 = 6.
      const app1 = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
      buffer = Buffer.concat([buffer.subarray(0, 2), app1, buffer.subarray(2)])
    }
    return { name, mimeType, buffer }
  })
  return { files: [...files, svg], urls }
}

async function checkLibrary(files) {
  const doc = await record()
  assert.equal(doc.poolAssetIds.length, files.length)
  const originals = await page.evaluate(async ids => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('CollageFlow')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      const store = db.transaction('workspace').objectStore('workspace')
      return await Promise.all(ids.map(id => new Promise((resolve, reject) => {
        const req = store.get('original:' + id)
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          if (!(req.result instanceof Blob)) return reject(new Error('Missing original for ' + id))
          const reader = new FileReader()
          reader.onload = () => resolve({ type: req.result.type, data: reader.result.split(',')[1] })
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(req.result)
        }
      })))
    } finally { db.close() }
  }, doc.poolAssetIds)
  for (const [i, id] of doc.poolAssetIds.entries()) {
    const file = files[i]
    const asset = await record('asset:' + id)
    assert.equal(asset.name, file.name)
    assert.equal(asset.mimeType, file.mimeType)
    assert.equal(originals[i].type, file.mimeType)
    assert.ok(Buffer.from(originals[i].data, 'base64').equals(file.buffer), file.name + ' original changed')
    assert.deepEqual([asset.naturalWidth, asset.naturalHeight], formats[i]?.slice(2, 4) ?? [600, 400])
    if (file === svg) assert.equal(asset.svg.texts, 1)
    else assert.equal(asset.svg, undefined)
  }
  const markers = await thumb(4).locator('img').evaluate(async img => {
    await img.decode()
    const c = document.createElement('canvas')
    c.width = 600
    c.height = 400
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(img, 0, 0)
    return [32, 368].flatMap(y => [32, 568].map(x => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3)))
  })
  const colours = [[238, 38, 56], [22, 194, 85], [40, 72, 223], [255, 181, 21]]
  markers.forEach((rgb, i) => rgb.forEach((value, j) => near(value, colours[i][j], 8)))
  return doc
}

async function render(urls, pt) {
  await click('导出高清大图')
  await click('按像素')
  await click('1200')
  await click('PNG')
  const pending = page.waitForEvent('download', { timeout: 16000 })
  await click('下载图片')
  const download = await pending
  let png
  try {
    assert.equal(await download.failure(), null)
    assert.match(download.suggestedFilename(), /1200x1200\.png$/)
    png = await readFile(await download.path())
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  } finally { await download.delete() }

  // 127 mm = 5 in. At 1200 px (240 ppi), 9 pt and 18 pt are 30 px and 60 px.
  const referenceSvg = svg.buffer.toString().replace('11px', pt * 240 / 72 + 'px')
  const result = await page.evaluate(async ({ urls, encoded, referenceSvg }) => {
    const load = url => createImageBitmap(new Blob([Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0))]))
    const [png, jpg, jpeg, webp, sensor] = await Promise.all(urls.map(load))
    const output = await load('data:image/png;base64,' + encoded)
    function canvas() {
      const c = document.createElement('canvas')
      c.width = c.height = 1200
      return c.getContext('2d', { alpha: false })
    }
    const actual = window.checkExport = canvas()
    actual.drawImage(output, 0, 0)
    // Independent reconstruction in output pixels. Both the main image and the
    // second member of a pair must agree with the manually rotated camera frame.
    const ref = canvas()
    ref.imageSmoothingQuality = 'high'
    ref.drawImage(png, 0, 0)
    ref.drawImage(webp, 300, 200)
    ref.drawImage(jpg, 600, 0)
    ref.drawImage(jpeg, 0, 400)
    ref.save()
    ref.beginPath()
    ref.rect(300, 600, 300, 200)
    ref.clip()
    // The central 150 × 100 px region of the JPEG, enlarged exactly twice.
    ref.drawImage(jpeg, -150, 300, 1200, 800)
    ref.restore()
    for (const [x, y] of [[600, 400], [0, 800]]) {
      ref.save()
      ref.translate(x + 600, y)
      ref.rotate(Math.PI / 2)
      ref.drawImage(sensor, 0, 0)
      ref.restore()
    }
    const spectrum = new Image()
    spectrum.src = URL.createObjectURL(new Blob([referenceSvg], { type: 'image/svg+xml' }))
    try {
      await spectrum.decode()
      ref.drawImage(spectrum, 600, 800)
    } finally { URL.revokeObjectURL(spectrum.src) }
    const expected = ref.getImageData(0, 0, 1200, 1200).data
    const pixels = actual.getImageData(0, 0, 1200, 1200).data
    function region(x, y) {
      if (x >= 600) return y < 400 ? 'jpg' : y < 800 ? 'exif-split' : 'svg'
      if (y >= 800) return 'exif-main'
      if (y < 400) return x >= 300 && y >= 200 ? 'webp' : 'png'
      return x >= 300 && y >= 600 ? 'zoom' : 'jpeg'
    }
    const mismatches = {}
    for (let y = 0; y < 1200; y++) for (let x = 0; x < 1200; x++) {
      const i = (y * 1200 + x) * 4
      let diff = 0
      for (let ch = i; ch < i + 4; ch++) diff = Math.max(diff, Math.abs(expected[ch] - pixels[ch]))
      if (!diff) continue
      const entry = mismatches[region(x, y)] ??= { x, y, count: 0, max: 0 }
      entry.count++
      entry.max = Math.max(entry.max, diff)
    }
    const size = [output.width, output.height], raw = [sensor.width, sensor.height]
    for (const img of [png, jpg, jpeg, webp, sensor, output]) img.close()
    return { size, raw, mismatches }
  }, { urls, encoded: png.toString('base64'), referenceSvg })
  assert.deepEqual(result.size, [1200, 1200])
  assert.deepEqual(result.raw, [400, 600])
  assert.deepEqual(result.mismatches, {})
  const [ink] = await regions([[700, 890, 400, 120]])
  assert.ok(ink.count > 0, 'Missing SVG lettering')
  return { png, ink }
}

const requests = []
page.on('request', req => { if (/^https?:/i.test(req.url()) && !req.url().startsWith(base)) requests.push(req.url()) })
try {
  if (base.startsWith('file:')) await context.setOffline(true)
  await open()
  const { files, urls } = await fixtures()
  await click('2 栏')
  for (const name of ['间距', '外边距', '圆角']) await num(name, 0)
  await upload(files)
  const { poolAssetIds: ids } = await checkLibrary(files)
  console.log('PASS · real PNG / .jpg / .jpeg / WebP / EXIF 6 / editable SVG, original bytes and oriented thumbnail')

  for (const i of [0, 1, 2, 5]) await click('追加到最短栏 · ' + files[i].name)
  await tile(1).locator('.tile-surface').click()
  await click('上下拆分')
  await click('选择素材 exif-6.jpg')
  await click('追加到最短栏 · exif-6.jpg')
  await tile(0).locator('.tile-surface').click()
  await click('插入小图')
  await click('选择素材 berry.webp')
  for (const inset of ['independent', 'zoom']) {
    if (inset === 'zoom') {
      await tile(0, 1).locator('.tile-surface').click()
      await click('局部放大')
      await field('取景框和引线').uncheck()
      await num('放大倍率', 2)
      await num('取景横向', 50)
      await num('取景纵向', 50)
    }
    await num('小图宽度', 50)
    await num('小图横向', 100)
    await num('小图纵向', 100)
    await num('边框粗细', 0)
  }
  await click('SVG 文字')
  assert.equal(await button('统一 SVG 文字').getAttribute('aria-pressed'), 'true')
  await fill('成图版宽', '127')
  await num('SVG 字号', 9)
  const first = await render(urls, 9)
  await num('SVG 字号', 18)
  const second = await render(urls, 18)
  near(second.ink.h, first.ink.h * 2, 2)
  const snapshot = await record()
  const [left, right] = snapshot.columns
  assert.deepEqual(left.tiles.map(t => t.assetId), [ids[0], ids[2], ids[4]])
  assert.equal(left.tiles[0].insets[0].assetId, ids[3])
  assert.equal(left.tiles[1].insets[0].assetId, undefined)
  assert.equal(right.tiles[0].split.second.assetId, ids[4])
  assert.equal(right.tiles[1].assetId, ids[5])
  await snap('photos')
  console.log('PASS · all 1,200,000 photo pixels matched, including zoom, WebP inset and manually rotated EXIF pair')
  await reload()
  assert.deepEqual(await checkLibrary(files), snapshot)
  assert.equal(await el('[data-inset]').count(), 2)
  const restored = await render(urls, 18)
  assert.ok(second.png.equals(restored.png), 'Export changed after reloading the same composition')
  assert.deepEqual(requests, [])
  console.log('PASS · 9 to 18 pt SVG, retained photo pixels, byte-identical 1200 × 1200 PNG after offline reload')
} catch (error) {
  await snap('failed-photos')
  throw error
} finally {
  await finish()
}
