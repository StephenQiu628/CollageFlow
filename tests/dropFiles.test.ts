import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropFiles, isImage } from '../src/storage/dropFiles.ts'

function image(name: string) {
  const file = new File(['file'], name, {type: 'image/png'})
  return { name, isFile: true, isDirectory: false, file: (ok: (f: File) => void) => ok(file) }
}
function directory(name: string, children: unknown[]) {
  return { name, isFile: false, isDirectory: true, createReader: () => {
    let offset = 0
    return { readEntries: (ok: (items: unknown[]) => void) => {
      const page = children.slice(offset, offset + 100)
      offset += page.length
      ok(page)
    }}
  }}
}

test('native file drops preserve input order when directory entries are unavailable', async () => {
  const files = [new File(['b'],'b.png'), new File(['a'],'a.jpg')]
  const transfer = { files, items: [] } as unknown as DataTransfer
  assert.deepEqual(await dropFiles(transfer),files)
  assert.ok(isImage(files[0]))
  assert.equal(isImage(new File(['text'],'note.txt')),false)
})
test('recursive folder import reads every page, sorts naturally, and ignores hidden entries', async () => {
  const items = Array.from({length:205},(_,i) => image('Plot-' + (205-i) + '.png'))
  const folder = directory('Batch',[...items, directory('Sub',[image('x.png')]), image('.DS_Store')])
  const transfer = { files: [], items: [
    { kind: 'file', webkitGetAsEntry: () => folder, getAsFile: () => null },
    { kind: 'file', webkitGetAsEntry: () => image('other.png'), getAsFile: () => null },
  ]} as unknown as DataTransfer
  const files = await dropFiles(transfer)
  assert.equal(files.length,207)
  assert.equal(files[0].name,'Plot-1.png')
  assert.equal(files[204].name,'Plot-205.png')
  assert.equal(files[205].name,'x.png')
  assert.equal(files[206].name,'other.png')
})

test('one unreadable file or subdirectory does not prevent the rest of a batch from loading', async () => {
  const denied = { ...image('blocked.png'), file: (_: unknown, reject: (reason: Error) => void) => reject(new Error('denied')) }
  const broken = { ...directory('unreadable', []), createReader: () => { throw new Error('denied') } }
  const folder = directory('mixed', [denied, broken, image('1.png'), image('Z.png')])
  const transfer = { files: [], items: [
    { kind: 'file', webkitGetAsEntry: () => folder, getAsFile: () => null },
  ] } as unknown as DataTransfer
  const skipped: string[] = []
  const result = await dropFiles(transfer, name => skipped.push(name))
  assert.deepEqual(result.map(file => file.name), ['1.png','Z.png'])
  assert.deepEqual(skipped, ['blocked.png', 'unreadable'])
})
