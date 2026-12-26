import { toBlob } from '../storage/assetStore.ts'
import { paperPreset } from './paperPreset.ts'
import { changeTile } from './document.ts'
import { newInset } from './insets.ts'
import type { CollageDocument } from '../types/collage.ts'

/** Deterministic analytic wave fields and horizontal sections, for trying the editor.
 * No user files, external image sources, or experimental measurements are involved.
 */
const functions = [
  (x: number, y: number) => Math.cos(1.75 * (x * x + y * y)) * Math.exp(-0.11 * (x * x + y * y)),
  (x: number, y: number) => (Math.sin(8 * Math.hypot(x - 1, y)) + Math.sin(8 * Math.hypot(x + 1, y))) / 2,
  (x: number, y: number) => Math.cos(3.5 * x + 3 * Math.sin(2 * y + 0.8 * x)) * Math.cos(1.2 * y),
]
const colors = ['#1850a9', '#cc4629']
const ramp = [[24, 54, 119], [56, 131, 187], [175, 216, 229], [250, 249, 241],
  [253, 197, 127], [226, 91, 59], [140, 24, 52]]
const W = 1120
const H = 840
const fromX = (x: number) => x * 6 - 3

function field(ctx: CanvasRenderingContext2D, index: number) {
  const pixels = ctx.createImageData(W, H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const f = functions[index](fromX(x / W), (0.5 - y / H) * 4.5)
      const t = (f + 1) * 3
      const i = Math.min(5, Math.floor(t))
      const p = 4 * (y * W + x)
      for (let ch = 0; ch < 3; ch++) {
        pixels.data[p + ch] = ramp[i][ch] + (ramp[i + 1][ch] - ramp[i][ch]) * (t - i)
      }
      pixels.data[p + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
}

function section(ctx: CanvasRenderingContext2D, index: number) {
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, W, H)
  ctx.translate(148, 118)
  const w = 920, h = 584
  ctx.font = '38px Arial'
  ctx.strokeStyle = '#dce2e9'
  ctx.lineWidth = 2
  ctx.textAlign = 'center'
  ctx.fillStyle = '#172330'
  for (let i = 0; i <= 6; i++) {
    const x = w * i / 6
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke()
    ctx.fillText(String(i - 3), x, h + 52)
  }
  ctx.textAlign = 'right'
  for (let i = 0; i <= 4; i++) {
    const y = h * i / 4
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke()
    ctx.fillText((1 - i / 2).toFixed(1), -18, y + 12)
  }
  ctx.strokeStyle = '#142535'
  ctx.lineWidth = 4
  ctx.strokeRect(0, 0, w, h)
  ctx.textAlign = 'center'
  ctx.font = 'italic 52px Georgia'
  ctx.fillText('x', w / 2, h + 115)
  ctx.save(); ctx.rotate(-Math.PI / 2); ctx.fillText('f (x, y)', -h / 2, -100); ctx.restore()
  for (const [series, y] of [0, 0.65].entries()) {
    ctx.strokeStyle = colors[series]
    ctx.lineWidth = 7
    ctx.lineJoin = 'round'
    ctx.setLineDash(series === 1 ? [22, 12] : [])
    ctx.beginPath()
    for (let x = 0; x <= w; x++) {
      ctx.lineTo(x, h * (1 - functions[index](fromX(x / w), y)) / 2)
    }
    ctx.stroke()
    const labelX = 200 + series * 370
    ctx.beginPath(); ctx.moveTo(labelX - 128, -54); ctx.lineTo(labelX - 30, -54); ctx.stroke()
    ctx.textAlign = 'left'
    ctx.font = '40px Arial'
    ctx.fillText('y = ' + y, labelX, -40)
  }
}

/** Same sections, three different source sizes. The annotations are real text
 * so the effect of the paper width and font controls can be checked directly. */
function editableSection(index: number) {
  const w = [400, 720, 960][index]
  const size = [15, 23, 12][index]
  let content = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + w * .75 +
    '" viewBox="0 0 400 300" font-family="Arial" font-size="' + size + '" fill="#172330">' +
    '<rect width="400" height="300" fill="white"/>'
  for (let i = 0; i <= 6; i++) {
    const x = 67 + 52 * i
    content += '<path stroke="#cfd8df" d="M' + x + ' 48v182"/>' +
      '<text text-anchor="middle" x="' + x + '" y="257">' + (i - 3) + '</text>'
  }
  for (let i = 0; i < 3; i++) {
    const y = 48 + i * 91
    content += '<path stroke="#cfd8df" d="M67 ' + y + 'h312"/>' +
      '<text text-anchor="end" x="58" y="' + (y + 6) + '">' + (1 - i) + '</text>'
  }
  content += '<path d="M67 48h312v182H67Z" stroke="#142535" stroke-width="1.7" fill="none"/>' +
    '<g font-style="italic" text-anchor="middle"><text x="223" y="287">x</text>' +
    '<text transform="translate(19 139) rotate(-90)">f (x, y)</text></g>'
  for (const [j, y] of [0, 0.65].entries()) {
    const values = Array.from({ length: 313 }, (_, i) =>
      (i + 67) + ' ' + (139 - functions[index](fromX(i / 312), y) * 91).toFixed(2))
    const x = 76 + j * 146
    content += '<path fill="none" stroke-width="2.6" stroke-linejoin="round" stroke="' + colors[j] +
      (j ? '" stroke-dasharray="8 5' : '') + '" d="M' + values.join(' L') + ' M' + x + ' 22h40"/>' +
      '<text x="' + (x + 50) + '" y="28">y = ' + y + '</text>'
  }
  return new File([content + '</svg>'], '示例-' + (index + 1) + '-section.svg', { type: 'image/svg+xml' })
}

export function paperExample(doc: CollageDocument) {
  const next = paperPreset(doc)
  const tile = next.columns[0].tiles[0]
  if (!tile) return next
  return changeTile(next, tile.id, {
    insets: [{ ...newInset(0, crypto.randomUUID()), focusX: 0.32, focusY: 0.38, size: 0.31, weight: 2 }],
  })
}

export async function exampleFiles(paper = false) {
  const files: File[] = []
  const canvas = document.createElement('canvas')
  for (const name of ['field', 'section']) for (let i = 0; i < 3; i++) {
    if (name === 'section' && paper) {
      files.push(editableSection(i))
      continue
    }
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')!
    if (name === 'field') field(ctx, i)
    else section(ctx, i)
    const blob = await toBlob(canvas, 'image/png')
    files.push(new File([blob], '示例-' + (i + 1) + '-' + name + '.png', { type: blob.type }))
  }
  canvas.width = canvas.height = 0
  return files
}
