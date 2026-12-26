import { create } from 'zustand'
import type { CollageDocument, PhotoAsset } from '../types/collage.ts'
import { useEditor } from '../state/editor.ts'
import { liveAsset, prepareAsset, putAsset, putAssets, releaseAssets, restoreAssets,
  revokePreview, storedKeys, type AssetRecord, type SourceSelection } from './assetStore.ts'
import { archivedAssets, firstLibrary, planChange, type Library, type LibraryAction } from './library.ts'
import { encodeActive, readLibrary, readRevision, RevisionChanged, writeWorkspace,
  type ImportedAsset, type Revision } from './workspace.ts'
import { recoverCell } from '../engine/panels.ts'
import { rebindAssets } from './projectFile.ts'
import { computeLayout } from '../engine/layout.ts'
import { withPdfDocument, type PdfReader } from '../engine/pdfImport.ts'

export type SaveStatus = 'loading' | 'saving' | 'saved' | 'error' | 'memory' | 'conflict'
export const useSession = create<{ status: SaveStatus; notice: string; library: Library }>(() => (
  { status: 'loading', notice: '', library: firstLibrary() }
))
let persistent = false
let exclusive = false
let revision: Revision = {}
let protectedIds = new Set<string>()
let queued: CollageDocument | undefined
let writing = false
let pending: Promise<void>
let changing = false
let replacing = false
const report = (status: SaveStatus, notice = '') => useSession.setState({ status, notice })
const library = () => useSession.getState().library
const changed = () => new Error('当前排版有变动，请重新打开工程')

function install(next: Library) {
  protectedIds = archivedAssets(next)
  useSession.setState({ library: next })
}

function conflict() {
  persistent = false
  report('conflict', '另一窗口已保存更新，此处的修改仅在本次打开期间有效。请先保存副本。')
}

/** Avoid overwriting the same paper figure in two tabs. A second tab can still export. */
async function acquireWriter() {
  if (!navigator.locks) return true
  return new Promise<boolean>((resolve, reject) => {
    navigator.locks.request('CollageFlow:writer', { ifAvailable: true }, async lock => {
      exclusive = !!lock
      resolve(exclusive)
      if (lock) await new Promise<void>(release => {
        window.addEventListener('pagehide', () => { exclusive = false; release() }, { once: true })
      })
    }).catch(reject)
  })
}

export async function storeAsset(record: AssetRecord, original: File) {
  try {
    await putAsset(record, original, persistent)
  } catch (error) {
    // Some private WebKit sessions allow IndexedDB text but reject Blob
    // writes. In a fresh workspace keep the chosen files available for
    // editing and a manual backup. Never silently detach an existing project.
    if (persistent && revision.project === undefined && revision.index === undefined && !writing) {
      persistent = false
      report('memory', '当前窗口不能保存原图。已转为临时编辑，请在关闭前「保存副本」。')
      await putAsset(record, original, false)
      return
    }
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new Error('本机存储空间不足，请先保存工程副本并释放空间')
    }
    throw error
  }
}

/** Validate all assets before changing the live document. Fresh IDs keep the
 * previous version fully available to Undo, including repeated and split panels. */
export async function importProject(doc: CollageDocument, files: File[], report: (n: number) => void,
  filename: string, choices?: SourceSelection[]) {
  const state = useEditor.getState()
  const before = state.doc
  const entries: ImportedAsset[] = []
  const sources = new Map<File, string>()
  async function append(index: number, pdf?: PdfReader) {
    const original = files[index]
    report(index + 1)
    const record = await prepareAsset(original, choices?.[index], { related: sources.get(original), pdf })
    if (!sources.has(original)) sources.set(original, record.meta.id)
    entries.push({ original, record })
  }
  // Consecutive pages of the same original share a decoder. Retain no
  // decoder for a completed file, even in a large mixed project.
  for (let i = 0; i < files.length;) {
    const original = files[i]
    if (choices?.[i]?.pdfPage) {
      await withPdfDocument(original, async pdf => {
        do { await append(i++, pdf) } while (files[i] === original)
      })
    } else await append(i++)
  }
  const next = rebindAssets(doc, entries.map(e => e.record.meta.id))
  const layout = computeLayout(next, Object.fromEntries(entries.map(e => [e.record.meta.id, e.record.meta])))
  if (!Number.isFinite(layout.totalHeight)) throw new Error('工程包含无效的图格尺寸')
  if (useEditor.getState().doc !== before || state.initial) throw changed()
  if (persistent)
    return commitChange({ kind: 'import', name: filename.replace(/\.collageflow$/i, ''), doc: next }, entries)
  // A secondary / recovery window can open and export an archive in memory.
  await putAssets(entries, false)
  state.load(next, Object.fromEntries(entries.map(({ record }) => [record.meta.id, liveAsset(record)])), true)
}

function collectExpired(candidates: string[] = []) {
  const { doc, undoStack, redoStack, assets, forget, initial } = useEditor.getState()
  if (initial) return
  const keep = new Set([...undoStack, doc, ...redoStack].flatMap(d => d.poolAssetIds))
  const stale = Object.keys(assets).filter(id => !keep.has(id))
  if (!stale.length && !candidates.length) return
  stale.forEach(id => revokePreview(assets[id]))
  if (stale.length) forget(stale)
  const unused = [...new Set([...stale, ...candidates])].filter(id => !keep.has(id) && (!persistent || !protectedIds.has(id)))
  void releaseAssets(unused, persistent && exclusive, [...keep, ...protectedIds]).catch(() => {
    // Retried on the next clean startup.
  })
}

function save(doc: CollageDocument) {
  queued = doc
  if (!writing) pending = flush()
  return pending
}

/** Serialize writes, keeping only the newest pending edit. A drag commits on release. */
async function flush() {
  writing = true
  report('saving')
  try {
    while (queued && persistent) {
      const json = encodeActive(queued)
      queued = undefined
      if (json !== revision.project || revision.index === undefined)
        revision = await writeWorkspace(revision, json, library(), library(), () => persistent)
    }
    if (!persistent) return
    collectExpired()
    report('saved')
  } catch (error) {
    if (!persistent) return
    if (error instanceof RevisionChanged) {
      conflict()
    } else {
      report('error', '本地保存失败，请检查存储空间。修改会在下次操作时重试。')
    }
  } finally {
    writing = false
  }
}

/** Keep the current figure live until the destination can be rendered and
 * the archive/index transaction commits. A failed switch never clears Undo. */
export function changeLibrary(action: Exclude<LibraryAction, { kind: 'import' }>) {
  return commitChange(action)
}

async function commitChange(action: LibraryAction, imported?: ImportedAsset[]) {
  if (changing) throw new Error('请等待上一次操作完成')
  if (!persistent) throw new Error('当前仅可临时编辑，请先保存工程副本')
  const state = useEditor.getState()
  const doc = state.doc
  if (state.initial) throw changed()
  const before = library()
  const { library: after, next } = planChange(before, doc, action)
  const json = encodeActive(doc)
  let restored: PhotoAsset[] = []
  changing = true
  try {
    if (writing || revision.project !== json || !revision.index || useSession.getState().status !== 'saved') await save(doc)
    if (!persistent || revision.project !== json || useSession.getState().status !== 'saved')
      throw new Error('当前工程尚未保存，已取消操作。请检查本机空间或先保存副本')
    if (imported) {
      for (const { record } of imported) restored.push(liveAsset(record))
    } else if (next) {
      const { assets, missing } = await restoreAssets(next.poolAssetIds, false)
      restored = Object.values(assets)
      if (missing.length) throw new Error('目标工程有 ' + missing.length +
        ' 个素材或导入设置无法恢复。已取消切换，请尝试打开工程副本')
      if (!Number.isFinite(computeLayout(next, assets).totalHeight)) throw new Error('目标工程包含无效图格')
    }
    const unchanged = () => useEditor.getState().doc === doc && !useEditor.getState().initial
    if (!unchanged()) throw changed()
    const active = next ? encodeActive(next) : json
    revision = await writeWorkspace(revision, active, before, after, () => persistent && unchanged(), imported)
  } catch (e) {
    restored.forEach(revokePreview)
    if (restored.length) await releaseAssets(restored.map(a => a.id), false)
    changing = false
    if (e instanceof RevisionChanged) {
      conflict()
      throw new Error('本地工程已在其他窗口更新，请先保存副本')
    }
    if (e instanceof DOMException) throw new Error('无法写入本机工程，请检查存储空间后重试')
    throw e
  }
  const candidates = action.kind === 'delete'
    ? before.recent.find(p => p.id === action.id)!.doc.poolAssetIds
    : next && !imported ? Object.keys(state.assets) : []
  replacing = true
  try {
    install(after)
    if (next) {
      state.load(next, Object.fromEntries(restored.map(a => [a.id, a])), !!imported)
      if (!imported) Object.values(state.assets).forEach(revokePreview)
    }
  } finally {
    replacing = false
    changing = false
  }
  collectExpired(candidates)
}

export async function openWorkspace() {
  try {
    const writer = await acquireWriter()
    const { revision: stored, doc, upgrade } = await readRevision()
    revision = stored
    const keys = writer ? await storedKeys() : undefined
    const { assets, missing } = await restoreAssets(doc.poolAssetIds, !writer)
    if (missing.length) {
      doc.poolAssetIds = doc.poolAssetIds.filter(id => !!assets[id])
      doc.columns = doc.columns.map(c => ({ ...c, tiles: c.tiles.flatMap(t => recoverCell(t, id => !!assets[id])) }))
    }
    useEditor.getState().load(doc, assets)
    install(await readLibrary(revision, keys))
    persistent = writer && !missing.length
    if (missing.length) {
      report('memory', missing.length + ' 个素材或导入设置无法恢复。已保留原工程，当前窗口仅临时编辑。')
    } else if (!writer) {
      report('conflict', '另一窗口正在编辑本地工程。此窗口可以导出，修改仅本次有效。')
    } else {
      // Migrate v1 in place. Missing/invalid originals or index entries never
      // reach this branch, so the old document remains recoverable.
      if (upgrade) await save(doc)
      else report('saved')
      // A reload has no in-memory undo/redo history. Only retire assets owned by this database.
      if (exclusive && keys && useSession.getState().status === 'saved') {
        const unused = new Set<string>()
        for (const key of keys) {
          const id = /^(?:original|asset):(.+)$/.exec(key)?.[1]
          if (id && !assets[id] && !protectedIds.has(id)) unused.add(id)
        }
        void releaseAssets([...unused], true, [...doc.poolAssetIds, ...protectedIds]).catch(() => {})
      }
    }
  } catch {
    persistent = false
    report('memory', '无法读取本地工程。为保护已存内容，此窗口仅临时编辑，请及时导出。')
  }
  useEditor.subscribe((state, old) => {
    if (replacing || state.initial || (state.doc === old.doc && !old.initial)) return
    if (!persistent) return collectExpired()
    void save(state.doc)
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
    if (useSession.getState().status === 'saved' && !writing && !changing && !queued && !useEditor.getState().initial) {
      window.location.reload()
    } else {
      report('memory', '返回时仍有未保存的修改。已暂停自动保存，请先导出。')
    }
  })
}
