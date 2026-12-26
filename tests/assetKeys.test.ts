import { test } from 'node:test'
import assert from 'node:assert/strict'
import { obsoleteKeys, originalId, originalKey, recordKey, viewId } from '../src/storage/assetKeys.ts'

test('new views keep a stable source ID and a unique preview ID', () => {
  const source = viewId(), second = viewId(source), third = viewId(second)
  assert.equal(new Set([source, second, third]).size, 3)
  assert.equal(originalId(second), source)
  assert.equal(originalId(third), source)
  assert.equal(originalKey('previous-version'), 'original:previous-version')
  assert.equal(originalKey('custom~older'), 'original:custom~older')
  assert.equal(originalKey(second), originalKey(third))
  assert.notEqual(recordKey(second), recordKey(third))
})

test('source collection respects other pages, history and archived projects', () => {
  const source = viewId(), second = viewId(source), third = viewId(second)
  assert.deepEqual(obsoleteKeys([source], [second]), [recordKey(source)])
  assert.deepEqual(obsoleteKeys([source, second], [third, second]), [recordKey(source)])
  assert.deepEqual(obsoleteKeys([third], [source]), [recordKey(third)])
  assert.deepEqual(obsoleteKeys([source, third], []), [recordKey(source), recordKey(third), originalKey(source)])
  assert.deepEqual(obsoleteKeys([third], []), [recordKey(third), originalKey(source)])
})
