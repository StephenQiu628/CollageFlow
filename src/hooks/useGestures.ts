import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { useEditor } from '../state/editor.ts'

interface Gesture {
  move: (dx: number, dy: number, event: PointerEvent) => void
  finish?: () => void
}

/** One undo entry per gesture, even when the cursor leaves the handle or the window. */
export function useGesture() {
  const end = useRef<((abort: boolean) => void) | null>(null)
  useEffect(() => () => end.current?.(true), [])
  return (e: ReactPointerEvent, { move, finish }: Gesture) => {
    if (e.button !== 0 || !e.isPrimary || end.current) return
    e.preventDefault()
    e.stopPropagation()
    const { begin, commit, cancel } = useEditor.getState()
    const { clientX, clientY, pointerId } = e
    const controller = new AbortController()
    const { signal } = controller
    begin()
    const stop = (abort: boolean) => {
      controller.abort()
      end.current = null
      if (abort) cancel()
      else commit()
      finish?.()
    }
    end.current = stop
    window.addEventListener('pointermove', ev => {
      if (ev.pointerId !== pointerId) return
      if (!useEditor.getState().initial) return stop(true)
      move(ev.clientX - clientX, ev.clientY - clientY, ev)
    }, { signal })
    window.addEventListener('pointerup', ev => { if (ev.pointerId === pointerId) stop(false) }, { signal })
    window.addEventListener('pointercancel', () => stop(true), { signal })
    window.addEventListener('blur', () => stop(false), { signal })
    window.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') {
        ev.stopImmediatePropagation()
        stop(true)
      }
    }, { signal, capture: true })
  }
}

export function useWheelGesture() {
  const timer = useRef<number>()
  const finish = () => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      useEditor.getState().commit()
      timer.current = undefined
    }
  }
  useEffect(() => finish, [])
  return {
    start: () => {
      if (timer.current !== undefined) clearTimeout(timer.current)
      useEditor.getState().begin()
      timer.current = window.setTimeout(finish, 250)
    },
    finish,
  }
}
