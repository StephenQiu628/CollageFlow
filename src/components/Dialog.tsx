import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconButton } from './Controls.tsx'

export function Dialog({ title, close, busy, children }: {
  title: string; close: () => void; busy?: boolean; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { ref.current?.scrollTo(0, 0) }, [title])
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="modal" aria-label={title}
    onCancel={e => { e.stopPropagation(); e.preventDefault(); if (!busy && e.target === e.currentTarget) close() }}
    onClick={e => { if (!busy && e.target === e.currentTarget) close() }}>
    <div className="dialog-body">
      <div className="dialog-head flex items-center justify-between gap-3">
        <h2>{title}</h2><IconButton label="关闭" onClick={close} disabled={busy}><X/></IconButton>
      </div>
      {children}
    </div>
  </dialog>
}
