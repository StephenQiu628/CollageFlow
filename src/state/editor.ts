import { create } from 'zustand'
import { newDocument, type AnnotationTool, type AssetsMap, type CollageDocument, type PhotoAsset } from '../types/collage.ts'
import { findTile } from '../engine/document.ts'
import { findMark } from '../engine/annotations.ts'

type Doc = CollageDocument
type Change = (doc: Doc) => Doc
export type InspectorTab = 'layout' | 'labels' | 'svg' | 'annotations'
const limit = 60
const push = (stack: Doc[], doc: Doc) => [...stack.slice(1 - limit), doc]

interface Editor {
  doc: Doc
  assets: AssetsMap
  undoStack: Doc[]
  redoStack: Doc[]
  initial: Doc | null
  selected: string | null
  cropping: string | null
  activeInset: string | null
  activeMark: string | null
  drawing: AnnotationTool | null
  onPaper: boolean
  startDrawing: (tool: AnnotationTool | null) => void
  selectMark: (id: string | null) => void
  tab: InspectorTab
  setTab: (tab: InspectorTab) => void
  selectInset: (tileId: string, id: string | null) => void
  load: (doc: Doc, assets: AssetsMap, undoImport?: boolean) => void
  register: (items: PhotoAsset[]) => void
  forget: (ids: string[]) => void
  edit: (change: Change) => void
  begin: () => void
  commit: () => void
  cancel: () => void
  undo: () => void
  redo: () => void
  select: (id: string | null, crop?: boolean) => void
}

function selection(s: Editor, doc: Doc) {
  if (s.activeMark && !findMark(doc, s.activeMark)) return { activeMark: null }
  const tile = findTile(doc, s.selected)
  if (s.selected && !tile) return { selected: null, cropping: null, activeInset: null }
  return s.activeInset && !tile?.insets?.some(i => i.id === s.activeInset) ? { activeInset: null } : {}
}

const emptyHistory = {
  initial: null, selected: null, cropping: null, activeInset: null, undoStack: [] as Doc[], redoStack: [] as Doc[],
  activeMark: null, drawing: null,
}

export const useEditor = create<Editor>((set, get) => ({
  doc: newDocument(), assets: {}, ...emptyHistory,
  tab: 'layout', onPaper: false,
  setTab: tab => set({ tab, activeMark: null, drawing: null, ...(tab === 'annotations' && { cropping: null, activeInset: null }) }),
  startDrawing: drawing => set({ tab: 'annotations', drawing, selected: null, cropping: null, activeInset: null, activeMark: null }),
  selectMark: activeMark => set({ tab: 'annotations', activeMark, drawing: null, selected: null, cropping: null, activeInset: null }),
  // Explicit project switches start fresh. Importing a backup keeps exactly
  // one undo step, without exposing the previous project's older edit history.
  load: (doc, assets, undoImport = false) => set(s => ({
    ...emptyHistory, doc, tab: 'layout', onPaper: false,
    assets: undoImport ? { ...s.assets, ...assets } : assets,
    undoStack: undoImport ? [s.doc] : [],
  })),
  register: items => set(s => ({
    assets: { ...s.assets, ...Object.fromEntries(items.map(asset => [asset.id, asset])) },
  })),
  forget: ids => set(s => {
    const assets = { ...s.assets }
    ids.forEach(id => delete assets[id])
    return { assets }
  }),
  edit: change => set(s => {
    const doc = change(s.doc)
    if (doc === s.doc) return s
    const history = s.initial ? {} : { undoStack: push(s.undoStack, s.doc), redoStack: [] }
    return { doc, ...selection(s, doc), ...history }
  }),
  begin: () => set(s => s.initial ? s : { initial: s.doc }),
  commit: () => set(s => {
    if (!s.initial) return s
    if (s.initial === s.doc || JSON.stringify(s.initial) === JSON.stringify(s.doc)) {
      return { doc: s.initial, initial: null }
    }
    return { initial: null, undoStack: push(s.undoStack, s.initial), redoStack: [] }
  }),
  cancel: () => set(s => s.initial ? { doc: s.initial, initial: null, ...selection(s, s.initial) } : s),
  undo: () => {
    if (get().initial) return get().cancel()
    set(s => {
      const doc = s.undoStack.at(-1)
      if (!doc) return s
      return { doc, undoStack: s.undoStack.slice(0, -1), redoStack: push(s.redoStack, s.doc),
        cropping: null, ...selection(s, doc) }
    })
  },
  redo: () => set(s => {
    const doc = s.redoStack.at(-1)
    if (s.initial || !doc) return s
    return { doc, redoStack: s.redoStack.slice(0, -1), undoStack: push(s.undoStack, s.doc),
      cropping: null, ...selection(s, doc) }
  }),
  select: (id, crop = false) => set(s => ({ selected: id, cropping: crop ? id : null, activeInset: null, activeMark: null, drawing: null,
    ...(crop || (id && s.tab === 'annotations') ? { tab: 'layout' as const } : {}) })),
  selectInset: (tileId, id) => set({ selected: tileId, activeInset: id, cropping: null, tab: 'layout',
    drawing: null, activeMark: null }),
}))
