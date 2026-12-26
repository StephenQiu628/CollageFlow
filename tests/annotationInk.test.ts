import assert from 'node:assert/strict'
import { test } from 'node:test'
import { annotationGeometry, paintAnnotation, type Frame } from '../src/engine/annotationInk.ts'
import { defaultSettings, type Annotation } from '../src/types/collage.ts'

const settings = { ...defaultSettings, print: { widthMm: 254, ppi: 300 } }
const frame = { x: 40, y: 10, width: 300, height: 200 }
const mark: Annotation = {
  id: 'ink', kind: 'line', x1: 0.8, y1: 0.5, x2: 0.2, y2: 0.5,
  color: '#403080', weightPt: 2, dash: 'solid', fill: 'none',
  text: 'A', sizePt: 10, font: 'Arial', bold: true, italic: true,
}
const geometry = (changes: Partial<Annotation>, area: Frame = frame, width = 720) =>
  annotationGeometry({ ...mark, ...changes }, area, width, settings)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)

test('absolute coordinates preserve direction and bound thick strokes and arrowheads inside the frame', () => {
  const line = geometry({})
  assert.deepEqual([line.x1, line.y1, line.x2, line.y2], [280, 110, 100, 110])
  near(line.weight, 2)
  assert.ok(line.bounds.y <= 109 && line.bounds.y + line.bounds.height >= 111)
  const arrow = geometry({ kind: 'arrow' })
  assert.ok(arrow.bounds.height > line.bounds.height)
  const edge = geometry({ kind: 'double', x1: 1, y1: 1, x2: 0, y2: 0, weightPt: 8 })
  assert.deepEqual(edge.bounds, frame)
  const rect = geometry({ kind: 'rect', x1: 1, y1: 1, x2: 0, y2: 0 })
  assert.deepEqual(rect.bounds, frame)
})

test('text moves to fit before reducing size, including explicit line breaks and non-Latin text', () => {
  const text = { kind: 'text', text: 'α\r\n\n强度', x1: 1, y1: 1 } as const
  const g = geometry(text)
  assert.equal(g.fitted, false)
  near(g.x2, frame.x + frame.width)
  near(g.y2, frame.y + frame.height)
  assert.ok(g.x1 < g.x2 && g.y2 - g.y1 >= 30)
  const reduced = geometry(text, { ...frame, height: 5 })
  assert.equal(reduced.fitted, true)
  near(reduced.y1, frame.y)
  near(reduced.y2, frame.y + 5)
  near((reduced.x2 - reduced.x1) / 5, (g.x2 - g.x1) / (g.y2 - g.y1))
  const wide = geometry({ ...text, text: 'X'.repeat(300) })
  assert.equal(wide.fitted, true)
  near(wide.x1, frame.x)
  near(wide.x2, frame.x + frame.width)
})

test('font placement and stroke weight scale with output width, independent of ppi and tile size', () => {
  const text = { kind: 'text', text: 'Figure\nB', x1: 1, y1: 1 } as const
  const a = geometry(text)
  const b = annotationGeometry({ ...mark, ...text }, { x: 80, y: 20, width: 600, height: 400 }, 1440,
    { ...settings, print: { widthMm: 254, ppi: 600 } })
  for (const k of ['x1', 'y1', 'x2', 'y2', 'weight'] as const) near(b[k], 2 * a[k])
  near(geometry({}, { ...frame, width: 30 }).weight, a.weight)
  near(annotationGeometry(mark, frame, 720, defaultSettings).weight, 2 * 254 / 180)
})

// Record calls without requiring a DOM, native canvas or browser fonts in Node.
function paint(changes: Partial<Annotation>, sourceScale?: number) {
  const calls: { name: string; args: unknown[] }[] = []
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_, name: string) => (...args: unknown[]) => calls.push({ name, args }),
    set: (_, name: string, value: unknown) => { calls.push({ name, args: [value] }); return true },
  })
  const g = annotationGeometry({ ...mark, ...changes }, frame, 720, settings, sourceScale)
  paintAnnotation(ctx, g)
  const all = (name: string) => calls.filter(c => c.name === name).map(c => c.args)
  if (g.bar?.error) {
    assert.deepEqual(calls, [])
    return all
  }
  assert.equal(calls[0].name, 'save')
  assert.equal(calls.at(-1)?.name, 'restore')
  assert.deepEqual(all('rect')[0], [40, 10, 300, 200])
  assert.equal(all('clip').length, 1)
  assert.ok(calls.every(c => c.args.every(v => typeof v !== 'number' || Number.isFinite(v))))
  return all
}

test('line patterns differ and both arrow directions have solid heads, even on very short strokes', () => {
  for (const [dash, count] of [['solid', 0], ['dash', 2], ['dot', 2], ['dash-dot', 4]] as const) {
    const calls = paint({ dash })
    assert.equal((calls('setLineDash')[0][0] as number[]).length, count)
    assert.equal(calls('stroke').length, 1)
  }
  assert.notDeepEqual(paint({ dash: 'dash' })('setLineDash'), paint({ dash: 'dot' })('setLineDash'))
  for (const kind of ['arrow', 'double'] as const) {
    const calls = paint({ kind, dash: 'dot', x2: 0.799 })
    assert.equal(calls('fill').length, kind === 'double' ? 2 : 1)
    assert.equal(calls('stroke').length, 0)
    const normal = paint({ kind, dash: 'dash' })
    assert.equal(normal('stroke').length, 1)
    assert.deepEqual(normal('moveTo').slice(1), kind === 'double' ? [[280, 110], [100, 110]] : [[100, 110]])
    paint({ kind, x2: mark.x1 })
  }
})

test('reversed shapes and styled multiline text support backgrounds and independent outlines', () => {
  for (const kind of ['ellipse', 'rect'] as const) {
    const calls = paint({ kind, fill: 'tint', y2: 0.2 })
    assert.equal(calls('fill').length, 1)
    assert.equal(calls('stroke').length, 1)
    assert.equal(paint({ kind, y2: 0.2 })('fill').length, 0)
  }
  const calls = paint({ kind: 'text', font: 'Times New Roman', text: 'A\r\nB', fill: 'white' })
  assert.equal(calls('fillRect').length, 1)
  assert.match(String(calls('font')[0][0]), /italic bold 200px "Times New Roman"/)
  assert.deepEqual(calls('fillText').map(c => c[0]), ['A', 'B'])
  assert.ok(Number(calls('fillText')[0][2]) < Number(calls('fillText')[1][2]))
})

const calibration = { pixels: 125, distance: 4, length: 2.5, unit: 'μm' } as const
const scaleMark = { ...mark, x1: 1, y1: 1, calibration, dash: 'dot' } as const

test('a calibrated bar uses the exact fractional source length without line caps, dashes or rounding', () => {
  for (const unit of ['nm', 'μm', 'mm', 'cm'] as const) {
    const m = { ...scaleMark, calibration: { ...calibration, unit } }
    const g = annotationGeometry(m, frame, 720, settings, 0.75)
    assert.ok(g.bar && !g.bar.error)
    assert.equal(g.text, null)
    assert.equal(g.bar.label, '2.5 ' + unit)
    near(g.bar.span, 58.59375)
    near(g.bar.x + g.bar.span / 2, (g.x1 + g.x2) / 2)
    near(g.x2, frame.x + frame.width)
    near(g.y2, frame.y + frame.height)
    assert.ok(g.bar.y > g.y1 && g.bar.y + g.weight <= g.y2)
    const calls = paint(m, 0.75)
    assert.deepEqual(calls('fillRect'), [[g.bar.x, g.bar.y, g.bar.span, g.weight]])
    assert.deepEqual(calls('fillText').map(c => c[0]), [g.bar.label])
    assert.equal(calls('stroke').length + calls('setLineDash').length, 0)
  }
  assert.equal(geometry({}).bar, null)
})

test('reflow changes the scale bar span independently of typography, while higher export resolution scales both', () => {
  const a = annotationGeometry(scaleMark, frame, 720, settings, 1)
  const narrow = annotationGeometry(scaleMark, { ...frame, width: 150 }, 720, settings, 0.5)
  const large = annotationGeometry(scaleMark, { x: 80, y: 20, width: 600, height: 400 }, 1440, settings, 2)
  assert.ok(a.bar && narrow.bar && large.bar)
  near(2 * narrow.bar.span, a.bar.span)
  near(narrow.y2 - narrow.y1, a.y2 - a.y1)
  near(narrow.weight, a.weight)
  for (const k of ['x1', 'x2', 'y1', 'y2', 'weight'] as const) near(large[k], 2 * a[k])
  for (const k of ['span', 'x', 'y'] as const) near(large.bar[k], 2 * a.bar[k])
})

test('exactly full-width decimal calibrations drop spare padding and reject real overflows', () => {
  const m = { ...scaleMark, calibration: { ...calibration, pixels: 900, distance: 0.3, length: 0.1 } }
  const g = annotationGeometry(m, frame, 720, settings, 1)
  assert.ok(g.bar && !g.bar.error)
  near(g.bar.x, frame.x)
  near(g.bar.span, frame.width)
  near(g.x2 - g.x1, frame.width)
  assert.equal(annotationGeometry(m, frame, 720, settings, 1 + 1e-10).bar?.error, undefined)
  assert.ok(annotationGeometry(m, frame, 720, settings, 1.000001).bar?.error)
})

test('a short bar stays centred under its longer label and its optional background covers both', () => {
  for (const fill of ['tint', 'white'] as const) {
    const m = { ...scaleMark, fill, x1: 0.1, y1: 0.2 }
    const g = annotationGeometry(m, frame, 720, settings, 0.05)
    assert.ok(g.bar && !g.bar.error)
    near(g.x1, frame.x + 30)
    near(g.y1, frame.y + 40)
    near(g.bar.x + g.bar.span / 2, (g.x1 + g.x2) / 2)
    assert.ok(g.x2 - g.x1 > g.bar.span)
    const calls = paint(m, 0.05)
    assert.equal(calls('fillRect').length, 2)
    const [x, y, w, h] = calls('fillRect')[0] as number[]
    near(x, g.x1); near(y, g.y1)
    near(w, g.x2 - g.x1); near(h, g.y2 - g.y1)
    assert.equal(calls('fillStyle')[0][0], fill === 'white' ? '#ffffff' : mark.color + '26')
    assert.equal(calls('fillStyle').at(-1)?.[0], mark.color)
  }
})

test('missing, invalid or unrenderable calibration never produces a false or clipped scale', () => {
  for (const sourceScale of [undefined, -1, 0, NaN, Infinity, 5]) {
    const g = annotationGeometry(scaleMark, frame, 720, settings, sourceScale)
    assert.ok(g.bar?.error)
    assert.ok(Object.values(g.bounds).every(Number.isFinite))
    if (sourceScale === 5) near(g.bar.span, 390.625)
    paint(scaleMark, sourceScale)
  }
  for (const patch of [{ distance: 0 }, { pixels: NaN }, { length: -5 }, { length: Number.MAX_VALUE }]) {
    const m = { ...scaleMark, calibration: { ...calibration, ...patch } }
    const g = annotationGeometry(m, frame, 720, settings, 1)
    assert.ok(g.bar?.error)
    assert.ok(Number.isFinite(g.bar.span))
    paint(m, 1)
  }
  for (const area of [{ ...frame, width: 20 }, { ...frame, height: 5 }]) {
    const g = annotationGeometry(scaleMark, area, 720, settings, 0.05)
    assert.ok(g.bar?.error && g.bar.span < area.width)
    near(g.bar.caption.size, 10)
    assert.equal(g.fitted, false)
    assert.ok(g.x1 >= area.x && g.y1 >= area.y)
    assert.ok(g.x2 <= area.x + area.width && g.y2 <= area.y + area.height)
  }
})
