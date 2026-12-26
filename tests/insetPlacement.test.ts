import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestInsetPosition } from '../src/engine/insetPlacement.ts'
import type { InsetBox } from '../src/engine/insets.ts'

const white = [255, 255, 255], black = [0, 0, 0]
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)
function sample(width: number, height: number, color: number[]) {
  const data = new Uint8ClampedArray(width * height * 4)
  function paint(x: number, y: number, w: number, h: number, rgb: number[]) {
    const pixel = [...rgb, 255]
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.set(pixel, 4 * (j * width + i))
  }
  paint(0, 0, width, height, color)
  function find(box: InsetBox, obstacles: InsetBox[] = []) {
    const result = suggestInsetPosition(width, height, data, box, obstacles)
    assert.ok(result.x >= 0 && result.x <= 1 && result.y >= 0 && result.y <= 1)
    const x = result.x * (width - box.width), y = result.y * (height - box.height)
    return { ...result, left: x, top: y, right: x + box.width, bottom: y + box.height }
  }
  return { data, paint, find }
}

test('white and black plots avoid axes, tick labels and a legend without changing inset size', () => {
  for (const [paper, ink] of [[white, black], [black, white]]) {
    const { paint, find } = sample(120, 90, paper)
    paint(18, 4, 1, 72, ink)
    paint(18, 75, 101, 1, ink)
    for (let y = 10; y < 75; y += 10) paint(3, y, 17, 2, ink)
    for (let x = 20; x < 118; x += 10) paint(x, 75, 2, 12, ink)
    paint(62, 5, 55, 2, ink)
    paint(62, 15, 55, 2, [212, 61, 78])
    const p = find({ x: 3, y: 54, width: 49, height: 28 })
    assert.ok(p.clear)
    assert.ok(p.left > 18 && p.bottom < 75 && p.top > 16)
    near(p.right - p.left, 49)
    near(p.bottom - p.top, 28)
  }
})

test('single-pixel colored data lines remain visible even at similar luminance', () => {
  for (const [paper, ink] of [
    [white, [255, 255, 0]], [black, [0, 0, 255]], [[76, 76, 76], [255, 0, 0]],
  ]) {
    const { paint, find } = sample(90, 60, paper)
    paint(44, 0, 1, 60, ink)
    paint(0, 30, 90, 1, ink)
    const p = find({ x: 27, y: 20, width: 31.5, height: 19.2 })
    assert.ok(p.clear)
    assert.ok(p.right <= 44 || p.left >= 45)
    assert.ok(p.bottom <= 30 || p.top >= 31)
  }
})

test('source frame, other inset and partially off-image label reserve space on an empty plot', () => {
  const { find } = sample(100, 80, white)
  const box = { x: 6, y: 8, width: 30, height: 22 }
  const obstacles = [
    { x: 0, y: 0, width: 51, height: 80 },
    { x: 51, y: -4, width: 49, height: 29 },
    { x: 48, y: 55, width: 52, height: 25 },
  ]
  const p = find(box, obstacles)
  assert.ok(p.clear && p.left > 51 && p.top > 25 && p.bottom < 55)
  assert.deepEqual(find(box, [...obstacles].reverse()), p)
})

test('a fractional gap that exactly fits the inset is not lost to pixel rounding', () => {
  const { find } = sample(100, 60, black)
  const p = find({ x: 0, y: 3.5, width: 20.5, height: 20 }, [
    { x: 0, y: 0, width: 14.25, height: 60 },
    { x: 34.75, y: 0, width: 65.25, height: 60 },
  ])
  assert.ok(p.clear)
  near(p.left, 14.25)
  near(p.right, 34.75)
  near(p.top, 3.5)
})

test('uniform paper preserves a valid fractional position and handles zero available travel', () => {
  const { find, data } = sample(61, 48, [41, 154, 208])
  const before = data.slice()
  const box = { x: 23.75, y: 11.3, width: 19.6, height: 15 }
  const p = find(box)
  assert.ok(p.clear)
  near(p.left, box.x)
  near(p.top, box.y)
  assert.deepEqual(find(box), p)
  assert.deepEqual(data, before)
  const full = find({ x: 0, y: 0, width: 61, height: 48 })
  assert.ok(full.clear && full.x === 0 && full.y === 0)
})

test('near-white noise is tolerated and repeated searches do not shift the chosen position', () => {
  const { paint, find } = sample(128, 96, white)
  for (let x = 0; x < 128; x += 2) paint(x, 0, 1, 96, [250, 248, 251])
  paint(95, 2, 1, 94, [75, 121, 201])
  const box = { x: 79.5, y: 8.5, width: 34.2, height: 27.5 }
  const first = find(box)
  assert.ok(first.clear && first.right < 95)
  const second = find({ ...box, x: first.left, y: first.top })
  near(first.x, second.x)
  near(first.y, second.y)
  assert.ok(second.clear)
})

test('if no blank area fits, choose a sparser area and report the remaining obstruction', () => {
  const { paint, find } = sample(100, 60, white)
  for (let x = 0; x < 50; x += 2) paint(x, 0, 1, 60, black)
  for (let x = 51; x < 100; x += 6) paint(x, 0, 1, 60, black)
  const box = { x: 0, y: 4, width: 24, height: 20 }
  const p = find(box)
  assert.ok(!p.clear && p.left >= 49)
  const reserved = find(box, [{ x: 50, y: 0, width: 50, height: 60 }])
  assert.ok(!reserved.clear && reserved.right <= 50)
})

test('an unavoidable obstacle is overlapped as little as possible and never marked clear', () => {
  const { find } = sample(100, 80, white)
  const p = find({ x: 0, y: 14, width: 40, height: 30 }, [{ x: 0, y: 0, width: 85, height: 80 }])
  assert.ok(!p.clear)
  near(p.left, 60)
  near(p.top, 14)
})

test('reject inconsistent sample geometry before computing a position', () => {
  const box = { x: 0, y: 0, width: 1, height: 1 }
  assert.throws(() => suggestInsetPosition(2, 2, new Uint8ClampedArray(4), box, []), RangeError)
  assert.throws(() => suggestInsetPosition(1, 1, new Uint8ClampedArray(4), { ...box, width: 2 }, []), RangeError)
})
