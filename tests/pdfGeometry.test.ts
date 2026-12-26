import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pdfPageMatrix, pdfPlacement, pdfViewport, type Matrix6 } from '../src/engine/pdfGeometry.ts'
import { imageQuality } from '../src/engine/imageQuality.ts'
import { exportPlan } from '../src/engine/exportPlan.ts'
import { computeImageDrawRect } from '../src/engine/cropMath.ts'
import { newDocument, newTile, type PhotoAsset } from '../src/types/collage.ts'
import { newInset } from '../src/engine/insets.ts'

const angles = [0, 90, 180, 270] as const
function apply([a,b,c,d,e,f]: Matrix6, x: number, y: number) {
  return [a*x + c*y + e, b*x + d*y + f].map(v => Math.round(v*1e7)/1e7 || 0)
}

test('offset PDF boxes and all quarter turns map to a unit square before placement', () => {
  const corners = [[-12, -25], [108, -25], [108, 55], [-12, 55]]
  const expected = [[0,0], [1,0], [1,1], [0,1]]
  for (const [i, rotation] of angles.entries()) {
    const matrix = pdfPageMatrix({ rotation, view: [-12,-25,108,55] })
    corners.forEach(([x, y], j) => assert.deepEqual(apply(matrix, x, y), expected[(j+4-i)%4]))
  }
  assert.throws(() => pdfPageMatrix({ rotation: 0, view: [0,1,5,1] }))
})

test('PDF bitmap clipping agrees with vector placement for every rotation and extreme crop', () => {
  for (const rotation of angles) {
    const draw = computeImageDrawRect(555.3, 777.6, 320, 190, { scale: 3, panX: -0.77, panY: 1, rotation })
    const box = { x: 132.56, y: 207.22, width: 27.5, height: 42.8 }
    const region = pdfViewport(draw, rotation, box)
    const mx = pdfPlacement(draw, rotation)
    const transformed = [region.x, region.x + region.width].flatMap(x =>
      [region.y, region.y + region.height].map(y => apply(mx, x/draw.imageWidth, 1 - y/draw.imageHeight)))
    for (const axis of [0,1]) {
      const t = transformed.map(point => point[axis])
      const start = axis ? box.y : box.x, end = start + (axis ? box.height : box.width)
      assert.ok(Math.min(...t) <= start && Math.min(...t) > start - 1)
      assert.ok(Math.max(...t) >= end && Math.max(...t) < end + 1)
    }
    assert.ok(region.width * region.height < 1400)
  }
})

test('PDF points and zoomed insets are never counted as low resolution photo pixels', () => {
  const doc = newDocument()
  const asset: PhotoAsset = {
    name: 'DSC.pdf', id: 'plot', mimeType: 'application/pdf', naturalWidth: 98.3, naturalHeight: 70.49,
    pdf: { page: 2, count: 6, width: 98.3, height: 70.49, view: [0,0,98.3,70.49], rotation: 0, userUnit: 1 },
  }
  doc.poolAssetIds.push('plot')
  doc.columns[0].tiles.push({ ...newTile('plot'), insets: [{ ...newInset(0, 'region'), zoom: 12 }] })
  const quality = imageQuality(doc, { plot: asset }, 180)
  assert.deepEqual(quality.map(q => [q.type, q.ppi]), [['pdf', null], ['pdf', null]])
  for (const format of ['image/png', 'application/pdf', 'image/svg+xml'] as const) {
    const plan = exportPlan(doc, { plot: asset }, 4800, format)
    assert.equal(plan.maxNativeWidth, null)
    assert.equal(plan.upscaled + plan.insetUpscaled, 0)
    if (format !== 'image/png') assert.deepEqual(plan.draws[0].rect, plan.draws[0].ideal)
  }
})
