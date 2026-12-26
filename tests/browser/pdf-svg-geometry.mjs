import assert from 'node:assert/strict'
import { click, context, el, finish, open, page, upload } from './driver.mjs'
import { num } from './paper-driver.mjs'

const svg = body => ({
  name: 'maps.svg', mimeType: 'image/svg+xml',
  buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 320 160">' +
    body + '</svg>'),
})

async function proof(file) {
  await upload(Array.isArray(file) ? file : [file])
  await click('自动分配素材池')
  await click('导出高清大图')
  await click('PDF')
  await click('校对成图')
  await el('.proof-stage img,.export-error').first().waitFor({ timeout: 16000 })
}

async function reset() {
  if (await el('.proof-stage img').count()) await click('返回设置')
  await click('取消')
  await click('清空工程')
  await el('dialog .destructive').click()
}

try {
  await context.setOffline(true)
  await open()
  await click('1 栏')
  await num('外边距', 0)
  await num('圆角', 0)
  const [png, jpeg, webp] = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 80
    canvas.height = 40
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ff0000'
    ctx.fillRect(0, 0, 80, 40)
    const png = canvas.toDataURL('image/png')
    ctx.fillStyle = '#0000ff'
    ctx.fillRect(0, 0, 80, 40)
    const jpeg = canvas.toDataURL('image/jpeg', 1)
    ctx.clearRect(40, 0, 40, 40)
    return [png, jpeg, canvas.toDataURL('image/webp', 1)]
  })
  assert.match(webp, /^data:image\/webp/)
  await proof(svg(
    '<rect width="100%" height="100%" fill="#00ff00"/>' +
    '<image href="' + png + '"/>' + // intrinsic size
    '<image x="50%" width="50%" href="' + jpeg + '"/>' + // infer height
    '<image y="50%" width="50%" height="50%" href="' + webp + '"/>' + // alpha
    '<g style="transform: translate(160px, 80px)">' +
    '<svg width="50%" height="50%" viewBox="0 0 80 40">' +
    '<g transform="translate(80 0) scale(-1 1)"><rect width="50%" height="100%" fill="red"/></g>' +
    '</svg></g>'))
  if (await el('.export-error').count()) assert.fail(await el('.export-error').textContent())
  const colors = await el('.proof-stage img').evaluate(async img => {
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 160
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, 320, 160)
    const { data } = ctx.getImageData(0, 0, 320, 160)
    return [20, 60, 120].map(y => [40, 120, 200, 280].map(x => {
      const p = (y * 320 + x) * 4
      const rgb = data.slice(p, p + 3)
      const strong = rgb.findIndex(v => v > 245)
      return strong >= 0 && rgb.every((v, i) => i === strong || v < 10) ? 'RGB'[strong] : '?'
    }).join(''))
  })
  assert.deepEqual(colors, ['RGBB', 'GGBB', 'BGGR'])
  await reset()

  // Many plot exporters reuse the same ids across files. Both color bars
  // must keep their own stops when they share a jsPDF document.
  await click('2 栏')
  await num('外边距', 0)
  await num('间距', 0)
  await num('圆角', 0)
  const bar = '<rect width="100%" height="100%" fill="url(#scale)"/>'
  await proof([
    svg('<defs><linearGradient id="template" x2="100%">' +
      '<stop offset="0%" stop-color="red"/><stop offset="100%" stop-color="blue"/></linearGradient>' +
      '<linearGradient id="scale" href="#template"/></defs>' + bar),
    svg('<defs><radialGradient id="scale" cx="50%" cy="50%" r="50%">' +
      '<stop offset="0%" stop-color="lime"/><stop offset="100%" stop-color="yellow"/></radialGradient></defs>' + bar),
  ])
  if (await el('.export-error').count()) assert.fail(await el('.export-error').textContent())
  const bars = await el('.proof-stage img').evaluate(async img => {
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 160
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, 640, 160)
    const { data } = ctx.getImageData(0, 80, 640, 1)
    return [16, 304, 480, 636].map(x => [...data.slice(x * 4, x * 4 + 3)].map(v => v > 220 ? 1 : v < 35 ? 0 : null))
  })
  assert.deepEqual(bars, [[1,0,0], [0,0,1], [0,1,0], [1,1,0]])
  await reset()

  await click('1 栏')
  await num('外边距', 0)
  await num('圆角', 0)
  await proof(svg(
    '<rect width="80" height="60" fill="hsl(120, 100%, 50%)"/>' +
    '<rect x="80" width="80" height="60" fill="rgb(0 0 255)"/>' +
    '<rect x="160" width="80" height="60" fill="#ff000080"/>' +
    '<rect x="240" width="80" height="60" style="fill:rgba(0,0,255,0.5)"/>' +
    '<rect y="60" width="80" height="60" fill="red" fill-opacity="30%"/>' +
    '<g opacity="50%"><rect id="layer" x="80" y="60" width="80" height="60" opacity=".5" fill="blue"/></g>' +
    '<defs><linearGradient id="uniform"><stop stop-color="red" stop-opacity="50%"/>' +
    '<stop offset="100%" stop-color="blue" stop-opacity=".5"/></linearGradient></defs>' +
    '<rect x="160" y="60" width="160" height="60" fill="url(#uniform)"/>' +
    '<g stroke-width="3.175mm"><path d="M0 140 H320" stroke="black" stroke-width="inherit"/></g>'))
  if (await el('.export-error').count()) assert.fail(await el('.export-error').textContent())
  const swatches = await el('.proof-stage img').evaluate(async img => {
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 160
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, 320, 160)
    return [[40,30], [120,30], [200,30], [280,30], [40,90], [120,90], [240,90], [40,136], [40,130]]
      .map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)])
  })
  const expected = [[0,255,0], [0,0,255], [255,127,127], [127,127,255], [255,179,179],
    [191,191,255], [191,127,191], [0,0,0], [255,255,255]]
  assert(swatches.every((rgb, i) => rgb.every((v, j) => Math.abs(v - expected[i][j]) <= 5)), JSON.stringify(swatches))
  await reset()

  const gradient = '<defs><linearGradient id="ramp" gradientUnits="userSpaceOnUse">' +
    '<stop stop-color="red" stop-opacity="0"/><stop offset="1" stop-color="red"/></linearGradient></defs>'
  for (const [body, message] of [
    [gradient + '<path d="M0 80 H320" fill="none" stroke="url(#ramp)" stroke-width="10"/>', /渐变或图案描边/],
    [gradient + '<rect width="320" height="160" fill="url(#ramp)"/>', /渐变透明度变化/],
    ['<defs><radialGradient id="base" fr="25%"><stop stop-color="red"/><stop offset="1" stop-color="blue"/>' +
      '</radialGradient><radialGradient id="scale" href="#base"/></defs>' +
      '<rect width="320" height="160" fill="url(#scale)"/>', /渐变内半径/],
    ['<text x="10" y="70" fill="black" stroke="white" stroke-width="4" paint-order="stroke">μm</text>', /描边顺序/],
    ['<g opacity=".5"><rect width="100" height="50"/><circle cx="70" cy="25" r="25" fill="red"/></g>', /组透明度/],
    ['<rect width="120" height="100" style="mix-blend-mode:multiply"/>', /混合模式/],
  ]) {
    await proof(svg(body))
    assert.match(await el('.export-error').innerText(), message)
    await reset()
  }

  await proof(svg('<image width="40" height="40" preserveAspectRatio="xMidYMid slice" href="' + png + '"/>'))
  assert.match(await el('.export-error').innerText(), /slice/)
  await reset()
  await proof(svg('<g style="transform-origin:100px 50px;transform:rotate(180deg)">' +
    '<rect width="60" height="40" fill="red"/></g>'))
  assert.match(await el('.export-error').innerText(), /变换原点/)
  console.log('PASS · PDF preserves SVG geometry, color bars, CSS paint, transparent colors and absolute line widths')
} finally { await finish() }
