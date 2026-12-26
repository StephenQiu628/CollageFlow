import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reviewText } from '../src/engine/textReview.ts'
import type { TextTarget } from '../src/engine/svgAdjust.ts'

const target = (id: string, x: number, y = 0, outside = false): TextTarget =>
  ({ id, title: id, x, y, width: 0.1, height: 0.05, outside })

test('advisory text bounds ignore edge contacts, small metric differences, empty spans and separate rows', () => {
  const { issues, summary } = reviewText([
    target('x', 0), target('y', 0.1), target('z', 0.197), target('a', 0, 0.049),
    { ...target('empty', 0.02), width: 0 },
  ])
  assert.deepEqual(issues, [])
  assert.equal(summary, '')
})

test('report each suspect once and navigate in source order, even for contained and overlapping marks', () => {
  const all = [target('right', 0.15, 0, true), target('left', 0.1), target('outside', 0.97, 0.2, true),
    { ...target('inner', 0.13), width: 0.03 }, target('safe', 0.3, 0.25)]
  const before = structuredClone(all)
  const { issues, colliding, summary } = reviewText(all)
  assert.deepEqual(issues.map(t => t.id), ['right','left','outside','inner'])
  assert.deepEqual(colliding, new Set(['right','left','inner']))
  assert.match(summary, /2 处可能越界，3 处可能重叠/)
  assert.deepEqual(all, before)
})
