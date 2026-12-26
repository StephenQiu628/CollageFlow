import { useEffect, type RefObject } from 'react'
import { useEditor } from '../state/editor.ts'
import { changeTile, findTile, moveByKey, removeTile } from '../engine/document.ts'
import { addMark, duplicateMark, editMark, placeMarks, translateMark } from '../engine/annotations.ts'
import { computeLayout } from '../engine/layout.ts'

export const previewScales = [10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200]

// Fit can be below the minimum manual scale. Do not jump up when zooming out.
export function nextScale(zoom: number, direction: -1 | 1) {
  const current = Math.round(zoom * 100)
  const steps = direction === 1 ? previewScales : [...previewScales].reverse()
  const target = steps.find(n => (n - current) * direction > 0)
  return target === undefined ? zoom : target / 100
}

// Capture before dnd-kit, so viewport navigation never moves a panel or creates an undo step.
function useCanvasPan(stageRef: RefObject<HTMLDivElement>, dragging: boolean) {
  useEffect(() => {
    const stage = stageRef.current
    if (!stage || dragging) return
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    let space = false, used = false
    let start: { id: number; x: number; y: number } | undefined
    const release = () => {
      if (start && stage.hasPointerCapture(start.id)) stage.releasePointerCapture(start.id)
      start = undefined
      if (space) stage.dataset.pan = 'ready'
      else delete stage.dataset.pan
    }
    const reset = () => {
      space = used = false
      release()
    }
    window.addEventListener('keydown', e => {
      if (e.key !== ' ' || e.repeat || e.isComposing || e.altKey || e.metaKey || e.ctrlKey ||
        document.querySelector('dialog[open]') || useEditor.getState().initial) return
      const target = e.target as HTMLElement
      if (target.closest('textarea,input,select,[contenteditable="true"]')) return
      if (!target.closest('button, a, summary')) e.preventDefault()
      space = true
      stage.dataset.pan = 'ready'
    }, options)
    window.addEventListener('keyup', e => {
      if (e.key !== ' ' || !space) return
      if (used) { e.preventDefault(); e.stopPropagation() }
      space = used = false
      if (!start) delete stage.dataset.pan
    }, options)
    window.addEventListener('blur', reset, options)
    stage.addEventListener('pointerdown', e => {
      if ((!space || e.button !== 0) && e.button !== 1) return
      if (!e.isPrimary || start || useEditor.getState().initial) return
      e.preventDefault()
      e.stopPropagation()
      used = space
      start = { id: e.pointerId, x: stage.scrollLeft + e.clientX, y: stage.scrollTop + e.clientY }
      stage.dataset.pan = 'active'
      stage.setPointerCapture(e.pointerId)
    }, options)
    stage.addEventListener('pointermove', e => {
      if (start?.id === e.pointerId) stage.scrollTo(start.x - e.clientX, start.y - e.clientY)
    }, options)
    stage.addEventListener('lostpointercapture', e => { if (start?.id === e.pointerId) release() }, options)
    return () => { controller.abort(); reset() }
  }, [stageRef, dragging])
}

export function useKeys(dragging: boolean, dismiss: () => void, zoom: number, setZoom: (v: number | null) => void,
  stageRef: RefObject<HTMLDivElement>) {
  useCanvasPan(stageRef, dragging)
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
      if (!initial && (!form || form.matches('.zoom-value select')) && (ev.metaKey || ev.ctrlKey) && !ev.altKey &&
        ['0', '+', '=', '-'].includes(ev.key)) {
        ev.preventDefault()
        const next = ev.key === '0' ? null : nextScale(zoom, ev.key === '-' ? -1 : 1)
        if (next !== zoom) setZoom(next)
        return
      }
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
  }, [dragging, dismiss, zoom, setZoom])
}
