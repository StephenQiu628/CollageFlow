import { newDocument, type CollageDocument, type Settings } from '../types/collage.ts'
import { parseDocument, validSettings } from './documentCodec.ts'

interface Named { id: string; name: string }
export interface ProjectInfo extends Named { opened: number }
export interface StyleTemplate extends Named { settings: Settings }
export interface LibraryIndex {
  version: 1
  current: ProjectInfo
  recent: ProjectInfo[]
  styles: StyleTemplate[]
}
export interface Library extends LibraryIndex {
  recent: (ProjectInfo & { doc: CollageDocument })[]
}

export const nameLimit = 64
const clean = (value: string) => value.trim().normalize('NFC')
export const projects = (library: LibraryIndex) => [library.current, ...library.recent]
const invalidName = (s: string) => !s || s.length > nameLimit || /[\p{Cc}\u2028\u2029]/u.test(s)

export function nameError(value: string, list: Named[], except?: string) {
  const name = clean(value)
  if (invalidName(name)) return '请填写 1 至 64 个字符的名称'
  return list.some(n => n.id !== except && n.name === name) ? '名称已存在，请换一个名称' : ''
}

/** Preserve an identifying suffix on long imported filenames and repeated copies. */
export function availableName(value: string, list: Named[], suffix = '') {
  const base = clean(value.replace(/[\p{Cc}\u2028\u2029]/gu, ' ')) || '未命名工程'
  for (let i = 1; ; i++) {
    const end = suffix + (i === 1 ? '' : ' ' + i)
    const name = base.slice(0, nameLimit - end.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + end
    if (!list.some(n => n.name === name)) return name
  }
}

const named = (name: string) => ({ id: crypto.randomUUID(), name: clean(name) })
const project = (name: string) => ({ ...named(name), opened: Date.now() })
export function firstLibrary(): Library {
  return { version: 1, current: project('未命名工程'), recent: [], styles: [] }
}

/** Keep the index small. Only the active document lives in the original project:1 slot. */
export function encodeIndex(library: Library) {
  return JSON.stringify({ ...library, recent: library.recent.map(({ id, name, opened }) => ({ id, name, opened })) })
}

export function parseIndex(json: string): LibraryIndex {
  const index: LibraryIndex = JSON.parse(json)
  const invalid = new Error('本机工程列表损坏或来自更高版本')
  if (index?.version !== 1 || !Array.isArray(index.recent) || !Array.isArray(index.styles)) throw invalid
  const ids = new Set<string>()
  const names = new Set<string>()
  function check(entry: Named) {
    if (!entry || typeof entry.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(entry.id)
      || ids.has(entry.id) || typeof entry.name !== 'string' || invalidName(entry.name)
      || entry.name !== clean(entry.name) || names.has(entry.name)) throw invalid
    ids.add(entry.id)
    names.add(entry.name)
  }
  for (const p of projects(index)) {
    check(p)
    if (!Number.isSafeInteger(p.opened) || p.opened < 0 || p.opened > 8.64e15 ||
      'doc' in p || 'settings' in p) throw invalid
  }
  names.clear()
  for (const t of index.styles) {
    check(t)
    if (!validSettings(t.settings) || t.settings.grid !== undefined || t.settings.rowCounts !== undefined) throw invalid
  }
  return index
}

/** Verify every inactive document before any orphan collection. */
export function restoreLibrary(index: LibraryIndex, documents: (string | undefined)[]): Library {
  return { ...index, recent: index.recent.map((p, i) => {
    const json = documents[i]
    if (typeof json !== 'string') throw new Error('本机工程不完整')
    return { ...p, doc: parseDocument(json) }
  }) }
}

export function archivedAssets(library: Library) {
  return new Set(library.recent.flatMap(p => p.doc.poolAssetIds))
}

/** A template contains typography, publication and output settings, never
 * the source figure's row pattern, panel positions, annotations or images. */
function styleOf(settings: Settings): Settings {
  const fields = ['canvasWidth', 'gap', 'padding', 'borderRadius', 'backgroundColor', 'exportWidth',
    'exportFormat', 'exportQuality', 'print', 'exportMode', 'labels', 'svgText', 'journal']
  const copy = Object.fromEntries(Object.entries(settings).filter(([k]) => fields.includes(k)))
  return structuredClone(copy) as Settings
}

export function applyStyle(doc: CollageDocument, template: StyleTemplate): CollageDocument {
  const settings = styleOf(template.settings)
  if (doc.settings.grid !== undefined) settings.grid = doc.settings.grid
  if (doc.settings.rowCounts) settings.rowCounts = doc.settings.rowCounts
  return { ...doc, settings }
}

export type LibraryAction =
  | { kind: 'create'; name: string; reuse: boolean }
  | { kind: 'open'; id: string }
  | { kind: 'duplicate'; id: string; name: string }
  | { kind: 'import'; name: string; doc: CollageDocument }
  | { kind: 'rename' | 'renameStyle'; id: string; name: string }
  | { kind: 'delete' | 'deleteStyle'; id: string }
  | { kind: 'saveStyle'; name: string }

/** Compute immutable changes first. Live editor state changes only after
 * restoring target originals and committing the entire operation. */
export function planChange(library: Library, doc: CollageDocument, action: LibraryAction):
  { library: Library; next?: CollageDocument } {
  const { current, recent, styles } = library
  const list = projects(library)
  const missing = new Error('工程或样式不存在，请重新打开列表')
  if ('name' in action && action.kind !== 'import') {
    const style = action.kind === 'renameStyle' || action.kind === 'saveStyle'
    const except = action.kind === 'rename' || action.kind === 'renameStyle' ? action.id : undefined
    const error = nameError(action.name, style ? styles : list, except)
    if (error) throw new Error(error)
  }
  if ('id' in action) {
    const style = action.kind === 'deleteStyle' || action.kind === 'renameStyle'
    if (!(style ? styles : list).some(n => n.id === action.id)) throw missing
  }
  const activate = (target: ProjectInfo, next: CollageDocument) => ({
    library: { ...library, current: target,
      recent: [{ ...current, doc }, ...recent.filter(p => p.id !== target.id)] },
    next,
  })
  switch (action.kind) {
    case 'open': {
      const match = recent.find(p => p.id === action.id)
      if (!match) throw new Error('当前已打开此工程')
      return activate({ id: match.id, name: match.name, opened: Date.now() }, match.doc)
    }
    case 'create': {
      const next = newDocument()
      if (action.reuse) next.settings = styleOf(doc.settings)
      return activate(project(action.name), next)
    }
    case 'import':
      return activate(project(availableName(action.name, list)), action.doc)
    case 'duplicate': {
      const source = action.id === current.id ? doc : recent.find(p => p.id === action.id)!.doc
      return activate(project(action.name), structuredClone(source))
    }
    case 'rename': {
      const rename = <T extends Named>(p: T) => p.id === action.id ? { ...p, name: clean(action.name) } : p
      return { library: { ...library, current: rename(current), recent: recent.map(rename) } }
    }
    case 'delete':
      if (current.id === action.id) throw new Error('请先切换到其他工程')
      return { library: { ...library, recent: recent.filter(p => p.id !== action.id) } }
    case 'saveStyle': {
      const style = { ...named(action.name), settings: styleOf(doc.settings) }
      return { library: { ...library, styles: [style, ...styles] } }
    }
    case 'renameStyle':
      return { library: { ...library,
        styles: styles.map(t => t.id === action.id ? { ...t, name: clean(action.name) } : t) } }
    case 'deleteStyle':
      return { library: { ...library, styles: styles.filter(t => t.id !== action.id) } }
  }
}
