import { useEffect } from 'react'
import { useEditor } from '../state/editor.ts'
import { changeTile, findTile, moveByKey, removeTile } from '../engine/document.ts'
import { addMark, duplicateMark, editMark, placeMarks, translateMark } from '../engine/annotations.ts'
import { computeLayout } from '../engine/layout.ts'

export function useKeys(dragging: boolean, dismiss: () => void) {
  useEffect(() => {
    const handle = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing || dragging || document.querySelector('dialog[open]')) return
      const { undo, redo, edit, selected, cropping, select, initial, commit, activeInset, activeMark,
        drawing, selectMark, doc, assets } = useEditor.getState()
      if (ev.key === 'Escape') {
        if (activeMark || drawing) { commit(); selectMark(null); dismiss() }
        else if (cropping || activeInset) { commit(); select(selected) }
        else if (!initial) {
          select(null)
          dismiss()
        }
        return
      }
      const el = ev.target as HTMLElement
      const form = el.closest('input, textarea, select, [contenteditable="true"]')
      if (form && !(form instanceof HTMLInputElement && ['range', 'color', 'checkbox'].includes(form.type))) return
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault()
        if (ev.shiftKey) redo()
        else undo()
        return
      }
      if (ev.key === 'Enter' && cropping && !el.closest('button')) {
        ev.preventDefault()
        commit()
        select(selected)
        return
      }
      if (initial || form) return
      if (activeMark) {
        const duplicate = (ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'd'
        if (ev.key === 'Backspace' || ev.key === 'Delete') {
          ev.preventDefault()
          edit(d => editMark(d, activeMark, 'remove'))
        } else if (ev.key.startsWith('Arrow') || duplicate) {
          ev.preventDefault()
          const item = placeMarks(doc, computeLayout(doc, assets), assets).find(m => m.mark.id === activeMark)
          if (!item) return
          if (duplicate) {
            const mark = duplicateMark(item)
            edit(d => addMark(d, item.owner, mark))
            selectMark(mark.id)
          } else {
            const n = ev.shiftKey ? 10 : 1
            const dx = ev.key === 'ArrowRight' ? n : ev.key === 'ArrowLeft' ? -n : 0
            const dy = ev.key === 'ArrowDown' ? n : ev.key === 'ArrowUp' ? -n : 0
            edit(d => editMark(d, activeMark, translateMark(item, dx, dy)))
          }
        }
        return
      }
      if (!selected) return
      if (ev.key === 'Backspace' || ev.key === 'Delete') {
        ev.preventDefault()
        edit(doc => activeInset ? changeTile(doc, selected, {
          insets: findTile(doc, selected)?.insets?.filter(i => i.id !== activeInset),
        }) : removeTile(doc, selected))
      } else if (ev.altKey && ev.key.startsWith('Arrow') && !cropping) {
        ev.preventDefault()
        edit(doc => moveByKey(doc, selected, ev.key))
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [dragging, dismiss])
}
