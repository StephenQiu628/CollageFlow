import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeSave } from '../src/storage/nativeSave.ts'

type Invoke = Parameters<typeof nativeSave>[0]

test('cancelling the native picker never sends the image or commits', async () => {
  const calls: string[] = []
  const invoke: Invoke = async <T>(name: string) => { calls.push(name); return false as T }
  assert.equal(await nativeSave(invoke, new Blob(['paper']), 'Figure.png'), false)
  assert.deepEqual(calls, ['begin_save'])
})

test('stream a project in order and commit only after its last partial chunk', async () => {
  const src = Uint8Array.from({length: 2 * 1024 * 1024 + 57}, (_,i) => i % 253)
  const parts: Uint8Array[] = []
  const invoke: Invoke = async <T>(name: string, args: Record<string, unknown> | ArrayBuffer) => {
    if (name === 'begin_save') assert.deepEqual(args, {name:'图件.collageflow', size:src.length})
    else if (name === 'save_part') {
      assert.ok(args instanceof ArrayBuffer)
      parts.push(new Uint8Array(args))
    } else {
      assert.equal(name,'end_save')
      assert.deepEqual(args,{commit:true})
      assert.deepEqual(parts.map(p=>p.length), [1048576,1048576,57])
    }
    return true as T
  }
  assert.ok(await nativeSave(invoke,new Blob([src]),'图件.collageflow'))
  assert.deepEqual(new Uint8Array(Buffer.concat(parts)),src)
})

test('write errors and stop requests discard the draft and leave the previous file alone', async () => {
  for (const stop of [false,true]) {
    const controller = new AbortController()
    let aborted = false
    const invoke: Invoke = async <T>(name:string, args: Record<string, unknown> | ArrayBuffer) => {
      if (name === 'save_part') {
        if (!stop) throw '写入失败'
        controller.abort()
      }
      if (name === 'end_save') {
        assert.deepEqual(args, {commit:false})
        aborted = true
      }
      return true as T
    }
    await assert.rejects(nativeSave(invoke, new Blob(['data']), '图.png', controller.signal),
      stop ? {name:'AbortError'} : /写入失败/)
    assert.ok(aborted)
  }
})
