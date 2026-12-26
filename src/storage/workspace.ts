import { getMany } from 'idb-keyval'
import { newDocument, type CollageDocument } from '../types/collage.ts'
import { db, originalKey, recordKey, type AssetRecord } from './assetStore.ts'
import { originalId } from './assetKeys.ts'
import { parseDocument } from './documentCodec.ts'
import { encodeIndex, firstLibrary, parseIndex, restoreLibrary, type Library } from './library.ts'

const projectKey = 'project:1'
const indexKey = 'library:1'
const prefix = 'archive:'
const archiveKey = (id: string) => prefix + id
export interface Revision { project?: string; index?: string }
export interface ImportedAsset { record: AssetRecord; original: File }
export class RevisionChanged extends Error {}

/** v1.1 reads this slot before removing all originals outside the active pool.
 * A local v2 marker makes it stop before collection. Documents in memory,
 * inactive snapshots and portable .collageflow files keep their v1 schema. */
const localVersion = 2
export const encodeActive = (doc: CollageDocument) => JSON.stringify({ ...doc, version: localVersion })

export async function readRevision() {
  const [project, index] = await getMany<string>([projectKey, indexKey], db)
  const revision = { project, index }
  if (project === undefined) return { revision, doc: newDocument(), upgrade: false }
  const stored = JSON.parse(project)
  if (stored?.version === localVersion) {
    stored.version = 1
    return { revision, doc: parseDocument(JSON.stringify(stored)), upgrade: false }
  }
  // parseDocument still rejects newer or damaged records. Preserve the exact
  // raw bytes in revision for the transactional compare-and-swap.
  return { revision, doc: parseDocument(project), upgrade: true }
}

export async function readLibrary(revision: Revision, keys?: Set<string>) {
  const { index, project } = revision
  const legacy = index === undefined
  const metadata = legacy ? firstLibrary() : parseIndex(index)
  const expected = new Set(metadata.recent.map(p => archiveKey(p.id)))
  // A missing index is only a legacy workspace when no inactive records exist.
  if ((legacy && project !== undefined && JSON.parse(project)?.version !== 1) ||
    (!legacy && project === undefined) || (keys && [...keys].some(k =>
    typeof k === 'string' && k.startsWith(prefix) && !expected.has(k)))) throw new Error('本机工程列表不完整')
  return restoreLibrary(metadata, await getMany<string>([...expected], db))
}

/** Switch the active slot, the compact index and only affected inactive
 * documents together. Comparing both keys also protects identical duplicates
 * in browsers without Web Locks. Never read or rewrite other images on edit. */
export async function writeWorkspace(previous: Revision, project: string, before: Library, after: Library,
  canWrite: () => boolean, imported: ImportedAsset[] = []): Promise<Revision> {
  const index = before === after && previous.index !== undefined ? previous.index : encodeIndex(after)
  const expected = new Map<string, string | undefined>([[projectKey, previous.project], [indexKey, previous.index]])
  const writes = new Map<string, string | undefined>()
  if (project !== previous.project) writes.set(projectKey, project)
  if (index !== previous.index) writes.set(indexKey, index)
  if (before !== after) {
    const retained = new Set(after.recent.map(p => p.id))
    for (const p of before.recent) {
      if (retained.has(p.id)) continue
      expected.set(archiveKey(p.id), JSON.stringify(p.doc))
      writes.set(archiveKey(p.id), undefined)
    }
    if (before.current.id !== after.current.id) {
      const snapshot = after.recent.find(p => p.id === before.current.id)?.doc
      if (!snapshot || encodeActive(snapshot) !== previous.project) throw new Error('请先保存当前工程')
      const key = archiveKey(before.current.id)
      expected.set(key, undefined)
      writes.set(key, JSON.stringify(snapshot))
    }
  }
  return db('readwrite', store => new Promise<Revision>((resolve, reject) => {
    const tx = store.transaction
    let error: unknown
    tx.onabort = () => reject(error ?? tx.error ?? new Error('本机存储写入中断'))
    tx.oncomplete = () => resolve({ project, index })
    let pending = expected.size
    for (const [key, value] of expected) {
      const request = store.get(key)
      request.onsuccess = () => {
        try {
          if (!canWrite() || request.result !== value) throw new RevisionChanged()
          if (--pending) return
          for (const [key, data] of writes) {
            if (data === undefined) store.delete(key)
            else store.put(data, key)
          }
          // A .collageflow import is all-or-nothing, including every file.
          // add() never replaces another project's original on an ID collision.
          for (const { record, original } of imported) {
            if (record.meta.id === originalId(record.meta.id)) store.add(original, originalKey(record.meta.id))
            store.add(record, recordKey(record.meta.id))
          }
        } catch (e) {
          // A synchronous put exception (e.g. storage revoked) must also
          // roll back any writes already queued in this transaction.
          error = e
          tx.abort()
        }
      }
    }
  }))
}
