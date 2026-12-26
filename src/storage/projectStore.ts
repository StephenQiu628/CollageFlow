import { get, update } from 'idb-keyval'
import { create } from 'zustand'
import { newDocument, type CollageDocument } from '../types/collage.ts'
import { useEditor } from '../state/editor.ts'
import { db, liveAsset, prepareAsset, putAsset, putAssets, releaseAssets, restoreAssets,
  revokePreview, storedKeys, type AssetRecord } from './assetStore.ts'
import { parseDocument } from './documentCodec.ts'
import { recoverCell } from '../engine/panels.ts'
import { rebindAssets } from './projectFile.ts'
import { computeLayout } from '../engine/layout.ts'

export type SaveStatus = 'loading' | 'saving' | 'saved' | 'error' | 'memory' | 'conflict'
export const useSession = create<{ status: SaveStatus; notice: string }>(() => ({ status: 'loading', notice: '' }))
const projectKey = 'project:1'
let persistent = false
let exclusive = false
let last: string | undefined
let queued: CollageDocument | undefined
let writing = false
const report = (status: SaveStatus, notice = '') => useSession.setState({ status, notice })

/** Avoid overwriting the same paper figure in two tabs. A second tab can still export. */
async function acquireWriter() {
  if (!navigator.locks) return true
  return new Promise<boolean>((resolve, reject) => {
    navigator.locks.request('CollageFlow:writer', { ifAvailable: true }, async lock => {
      exclusive = !!lock
      resolve(exclusive)
      if (lock) await new Promise<void>(release => {
        window.addEventListener('pagehide', () => release(), { once: true })
      })
    }).catch(reject)
  })
}

export const storeAsset = (record: AssetRecord, original: File) => putAsset(record, original, persistent)

/** Validate all assets before changing the live document. Fresh IDs keep the
 * previous version fully available to Undo, including repeated and split panels. */
export async function importProject(doc: CollageDocument, files: File[], report: (n: number) => void) {
  const state = useEditor.getState()
  const before = state.doc
  const entries: { record: AssetRecord; original: File }[] = []
  for (const [index, original] of files.entries()) {
    report(index + 1)
    const record = await prepareAsset(original)
    entries.push({ original, record })
  }
  const next = rebindAssets(doc, entries.map(e => e.record.meta.id))
  const layout = computeLayout(next, Object.fromEntries(entries.map(e => [e.record.meta.id, e.record.meta])))
  if (!Number.isFinite(layout.totalHeight)) throw new Error('工程包含无效的图格尺寸')
  if (useEditor.getState().doc !== before || state.initial) throw new Error('当前排版有变动，请重新打开工程')
  await putAssets(entries, persistent)
  if (useEditor.getState().doc !== before) {
    await releaseAssets(next.poolAssetIds, persistent && exclusive)
    throw new Error('当前排版有变动，请重新打开工程')
  }
  state.register(entries.map(e => liveAsset(e.record)))
  state.select(null)
  state.setTab('layout')
  state.edit(() => next)
}

function collectExpired() {
  const { doc, undoStack, redoStack, assets, forget } = useEditor.getState()
  const keep = new Set([...undoStack, doc, ...redoStack].flatMap(d => d.poolAssetIds))
  const stale = Object.keys(assets).filter(id => !keep.has(id))
  if (!stale.length) return
  stale.forEach(id => revokePreview(assets[id]))
  forget(stale)
  void releaseAssets(stale, persistent && exclusive).catch(() => {
    // Retried on the next clean startup.
  })
}

class RevisionChanged extends Error {}

/** Serialize writes, keeping only the newest pending edit. A drag commits on release. */
async function flush() {
  if (writing || !persistent) return
  writing = true
  report('saving')
  try {
    while (queued && persistent) {
      const json = JSON.stringify(queued)
      queued = undefined
      if (json !== last) {
        await update<string>(projectKey, existing => {
          if (!persistent || existing !== last) throw new RevisionChanged()
          return json
        }, db)
        last = json
      }
    }
    if (!persistent) return
    collectExpired()
    report('saved')
  } catch (error) {
    if (!persistent) return
    if (error instanceof RevisionChanged) {
      persistent = false
      report('conflict', '另一窗口已保存更新，此处的修改仅在本次打开期间有效。请先导出。')
    } else {
      report('error', '本地保存失败，请检查存储空间。修改会在下次操作时重试。')
    }
  } finally {
    writing = false
  }
}

export async function openWorkspace() {
  try {
    const writer = await acquireWriter()
    last = await get<string>(projectKey, db)
    const doc = last === undefined ? newDocument() : parseDocument(last)
    const keys = exclusive ? await storedKeys() : []
    const { assets, missing } = await restoreAssets(doc.poolAssetIds, !writer)
    if (missing.length) {
      doc.poolAssetIds = doc.poolAssetIds.filter(id => !!assets[id])
      doc.columns = doc.columns.map(c => ({ ...c, tiles: c.tiles.flatMap(t => recoverCell(t, id => !!assets[id])) }))
    }
    useEditor.getState().load(doc, assets)
    persistent = writer && !missing.length
    if (missing.length) {
      report('memory', missing.length + ' 张原图无法恢复。已保留原工程，当前窗口仅临时编辑。')
    } else if (!writer) {
      report('conflict', '另一窗口正在编辑本地工程。此窗口可以导出，修改仅本次有效。')
    } else {
      report('saved')
      // A reload has no in-memory undo/redo history. Only retire assets owned by this database.
      if (exclusive) {
        const unused = new Set<string>()
        for (const key of keys) {
          const id = /^(?:original|asset):(.+)$/.exec(key)?.[1]
          if (id && !assets[id]) unused.add(id)
        }
        void releaseAssets([...unused], true).catch(() => {})
      }
    }
  } catch {
    report('memory', '无法读取本地工程。为保护已存内容，此窗口仅临时编辑，请及时导出。')
  }
  useEditor.subscribe((state, old) => {
    if (state.initial || (state.doc === old.doc && !old.initial)) return
    if (!persistent) return collectExpired()
    queued = state.doc
    void flush()
  })
  window.addEventListener('visibilitychange', () => {
    if (document.hidden && useEditor.getState().initial) useEditor.getState().commit()
  })
  window.addEventListener('pageshow', event => {
    if (!event.persisted || !persistent) return
    // pagehide released our writer lock. Even when the JSON stayed identical,
    // another tab may have removed originals referenced only by our undo stack.
    persistent = false
    exclusive = false
    if (useSession.getState().status === 'saved' && !writing && !queued && !useEditor.getState().initial) {
      window.location.reload()
    } else {
      report('memory', '返回时仍有未保存的修改。已暂停自动保存，请先导出。')
    }
  })
}
