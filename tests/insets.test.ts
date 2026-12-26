import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computeImageDrawRect } from '../src/engine/cropMath.ts'
import {
  drawInsetBorder, drawInsetGuide, insetGeometry, insetSizeRange, moveInset, moveSource, newInset, resizeInset,
} from '../src/engine/insets.ts'
import { newTile, type AssetsMap, type Inset, type PhotoTile } from '../src/types/collage.ts'

function asset(id: string, naturalWidth: number, naturalHeight: number) {
  return { id, name: id, naturalWidth, naturalHeight, mimeType: 'image/png' }
}
const assets: AssetsMap = {
  main: asset('main', 1600, 900), plot: asset('plot', 600, 480),
  tall: asset('tall', 3, 2000), thin: asset('thin', 2000, 3),
}
const rect = { width: 800, height: 500 }
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)

function geometry(tile: PhotoTile, scale = 1) {
  const box = { width: rect.width * scale, height: rect.height * scale }
  const draw = computeImageDrawRect(box.width, box.height, 1600, 900, tile.crop)
  return { draw, views: insetGeometry(tile, box, draw, assets, scale) }
}

test('a local inset enlarges the selected visible region, including crop, pan and all rotations', () => {
  const tile = newTile('main')
  tile.aspectMode = 'custom'
  tile.customAspectRatio = rect.width / rect.height
  const i = { ...newInset(0, 'a'), size: 0.4, zoom: 4, x: 1, y: 1, focusX: 0.2, focusY: 0.3 }
  tile.insets = [i]
  for (const rotation of [0, 90, 180, 270] as const) {
    tile.crop = { rotation, panX: 0.95, panY: -0.8, scale: 2.25 }
    const snapshot = structuredClone(tile)
    const { draw, views: [g] } = geometry(tile)
    assert.equal(g.rotation, rotation)
    assert.equal(g.asset, assets.main)
    assert.deepEqual(g.box, { x: 480, y: 300, width: 320, height: 200 })
    assert.deepEqual(g.source, { x: 144, y: 135, width: 80, height: 50 })
    assert.ok(g.line)
    const rad = rotation * Math.PI / 180
    for (const fx of [0, 0.3, 1]) for (const fy of [0, 0.8, 1]) {
      // Compare the original pixel sampled at equivalent points inside the two rectangles.
      function sourcePixel(x: number, y: number, image: typeof g.draw) {
        const dx = x - image.centerX, dy = y - image.centerY
        return [
          (dx * Math.cos(rad) + dy * Math.sin(rad)) / image.imageWidth + 0.5,
          (dy * Math.cos(rad) - dx * Math.sin(rad)) / image.imageHeight + 0.5,
        ]
      }
      const a = sourcePixel(g.source.x + g.source.width * fx, g.source.y + g.source.height * fy, draw)
      const b = sourcePixel(g.box.x + g.box.width * fx, g.box.y + g.box.height * fy, g.draw)
      near(a[0], b[0]); near(a[1], b[1])
      assert.ok(a.every(n => n >= -1e-7 && n <= 1 + 1e-7))
    }
    assert.deepEqual(tile, snapshot)
  }
})

test('independent assets start uncropped, never inherit the main rotation, and can focus on either edge', () => {
  const tile = newTile('main')
  tile.crop.rotation = 90
  tile.insets = [newInset(0, 'a', 'plot')]
  const [g] = geometry(tile).views
  assert.equal(g.rotation, 0)
  assert.equal(g.source, null)
  assert.equal(g.line, null)
  near(g.box.width / g.box.height, 600 / 480)
  near(g.draw.imageWidth, g.box.width)
  near(g.draw.imageHeight, g.box.height)
  for (const focus of [0, 1]) {
    tile.insets = [{ ...g.inset, zoom: 3, focusX: focus, focusY: focus }]
    const [z] = geometry(tile).views
    near(z.draw.centerX - z.draw.imageWidth / 2, z.box.x - focus * 2 * z.box.width)
    near(z.draw.centerY - z.draw.imageHeight / 2, z.box.y - focus * 2 * z.box.height)
  }
})

test('the guide, stroke, clipped image and display widths stay consistent across preview and export scales', () => {
  const tile = newTile('main')
  tile.insets = [newInset(0, 'a'), { ...newInset(1, 'b', 'plot'), zoom: 2 }]
  const { draw, views } = geometry(tile)
  near(views[0].displayWidth, draw.imageWidth)
  near(views[1].displayWidth, views[1].draw.imageWidth)
  for (const scale of [0.175, 2, 3.14]) {
    const large = geometry(tile, scale)
    large.views.forEach((g, index) => {
      const original = views[index]
      near(g.displayWidth, original.displayWidth)
      near(g.weight, original.weight * scale)
      for (const key of ['box', 'source', 'line', 'draw'] as const) {
        const a = original[key], b = g[key]
        if (a && b) Object.values(a).forEach((n, i) => near(Object.values(b)[i], n * scale))
        else assert.equal(b, a)
      }
    })
  }
})

test('move, focus and bottom-right resize respect the parent edges and preserve the top left', () => {
  const tile = newTile('main')
  tile.insets = [{ ...newInset(0, 'a'), x: 0.1, y: 0.1, size: 0.4 }]
  const [g] = geometry(tile).views
  assert.deepEqual(moveInset(g, rect, -9999, 9999), { x: 0, y: 1 })
  assert.deepEqual(moveSource(g, rect, 9999, -9999), { focusX: 1, focusY: 0 })
  const grown = resizeInset(g, rect, 80, 50)
  near(grown.size, 0.5)
  tile.insets = [{ ...g.inset, ...grown }]
  const [result] = geometry(tile).views
  near(result.box.x, g.box.x)
  near(result.box.y, g.box.y)
  near(resizeInset(g, rect, -9999, -9999).size, 0.1)
  near(resizeInset(g, rect, 9999, 9999).size, 0.9)
})

test('thin and tall independent assets stay inside the parent even at maximum size and extreme focus', () => {
  const tile = newTile('main')
  for (const id of ['tall', 'thin']) for (const size of [0.1, 0.9]) {
    const i: Inset = { ...newInset(0, 'a', id), x: 1, y: 1, size, weight: 8 }
    tile.insets = [i]
    const [g] = geometry(tile).views
    assert.ok(g.box.x >= 0 && g.box.y >= 0)
    near(g.box.x + g.box.width, rect.width)
    near(g.box.y + g.box.height, rect.height)
    near(g.box.width / g.box.height, assets[id].naturalWidth / assets[id].naturalHeight)
    assert.ok(g.weight <= Math.min(g.box.width, g.box.height) / 2)
  }
})

test('size controls stop at the highest uncropped width and switch axes only for very tall sources', () => {
  assert.deepEqual(insetSizeRange(1.6, 1.6), { axis: 'width', maximum: 0.9 })
  assert.deepEqual(insetSizeRange(2, 1), { axis: 'width', maximum: 0.45 })
  assert.deepEqual(insetSizeRange(2, 0.2), { axis: 'height', maximum: 0.9 })
  const tile = newTile('main')
  tile.insets = [{ ...newInset(0, 'a', 'tall'), size: 0.3 }]
  near(geometry(tile).views[0].box.height, 0.3 * rect.height)
})

test('new insets prefer unoccupied positions after deleting an earlier one', () => {
  const first = newInset(0, '0')
  const second = newInset(1, '1', 'plot')
  const replacement = newInset(1, '2', undefined, [second])
  assert.notEqual(second.x, replacement.x)
  assert.equal(first.x, replacement.x)
  const all = Array.from({ length: 4 }, (_, index) => newInset(index, String(index)))
  const fifth = newInset(4, '4', undefined, all)
  assert.ok(all.every(i => i.x !== fifth.x || i.y !== fifth.y))
})

test('guide and border only use exportable geometry and respect visibility and zero line width', () => {
  const tile = newTile('main')
  const calls: string[] = []
  const ctx = {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
    strokeRect() { calls.push('frame') }, stroke() { calls.push('line') },
  } as unknown as CanvasRenderingContext2D
  function render(patch: Partial<Inset>) {
    calls.length = 0
    tile.insets = [{ ...newInset(0, 'a'), ...patch }]
    const [g] = geometry(tile).views
    drawInsetGuide(ctx, g)
    drawInsetBorder(ctx, g)
    return [...calls].sort()
  }
  assert.deepEqual(render({}), ['frame', 'frame', 'line'])
  assert.deepEqual(render({ guide: false }), ['frame'])
  assert.deepEqual(render({ weight: 0 }), [])
  assert.deepEqual(render({ x: 0.5, y: 0.5, focusX: 0.5, focusY: 0.5 }), ['frame', 'frame'])
})
