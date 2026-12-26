import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatPdfPages, inspectPdf, isPdfFile, maxPdfSelection, parsePdfPages, renderPdfPage } from '../src/engine/pdfImport.ts'

test('PDF input accepts MIME parameters and files with an unlabelled upper-case suffix', () => {
  assert.ok(isPdfFile(new Blob([], { type: 'Application/PDF; version=1.7' })))
  assert.ok(isPdfFile(new File([], 'DSC.PDF')))
  assert.equal(isPdfFile(new File([], 'DSC.pdf.png', { type: 'image/png' })), false)
  assert.equal(isPdfFile(new Blob([], { type: 'application/pdfx' })), false)
})

test('PDF selection keeps figure order and deduplicates repeated ranges in Chinese and English input', () => {
  assert.deepEqual(parsePdfPages(' ４，1、2 – 3, 2-5, 7 至 8, 6 ', 8), [4, 1, 2, 3, 5, 7, 8, 6])
  assert.deepEqual(parsePdfPages('1', 1), [1])
  assert.equal(parsePdfPages('1-' + maxPdfSelection, maxPdfSelection).length, maxPdfSelection)
  assert.equal(formatPdfPages([4, 1, 2, 3, 7, 8, 5]), '4，1–3，7–8，5')
  assert.equal(formatPdfPages([]), '')
})

test('malformed and unbounded page selections fail before any PDF is rendered', () => {
  for (const value of ['', ' ', '1,', '-1', '1,0', '3.5', '3-2', '1-6', '5-', '1e2', 'NaN', '2 4']) {
    assert.throws(() => parsePdfPages(value, 5), RangeError, value)
  }
  assert.throws(() => parsePdfPages('1-999999999', 999999999), /最多/)
  assert.throws(() => parsePdfPages('1-100,102', 102), /最多/)
})

test('an empty file or cancelled job stops before decoding or creating any worker', async () => {
  await assert.rejects(inspectPdf(new Blob()), /文件为空/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(renderPdfPage(new Blob(['bad pdf']), 1, 1000, controller.signal), { name: 'AbortError' })
})
