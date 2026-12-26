import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { formatPdfPages, maxPdfSelection, openPdfDocument, parsePdfPages, type PdfReader } from '../engine/pdfImport.ts'
import { IconButton } from './Controls.tsx'
import { Dialog } from './Dialog.tsx'
import './pdfPageDialog.css'

interface PdfPageDialogProps {
  file: File
  count: number
  /** A reader supplied by the importer stays open until that importer closes it. */
  reader?: PdfReader
  initialPage?: number
  multiple?: boolean
  choose: (pages: number[]) => void
  close: () => void
}

const message = (error: unknown) => error instanceof Error ? error.message : '无法预览 PDF 页面'
const mm = (points: number) => Number((points * 25.4 / 72).toFixed(2))

export function PdfPageDialog({ file, count, reader: supplied, initialPage = 1, multiple = true, choose, close }: PdfPageDialogProps) {
  const stage = useRef<HTMLDivElement>(null)
  const [localReader, setReader] = useState<PdfReader>()
  const reader = supplied ?? localReader
  const [problem, setProblem] = useState('')
  const [input, setInput] = useState(String(initialPage))
  const [batch, setBatch] = useState(false)
  const [range, setRange] = useState('')
  const [zoomed, setZoomed] = useState(false)
  const [preview, setPreview] = useState<{ page: number; size?: string; error?: string }>()
  const page = Number(input)
  const valid = Number.isInteger(page) && page >= 1 && page <= count
  const current = preview?.page === page ? preview : undefined
  let pages: number[] = []
  let warning = ''
  try {
    pages = parsePdfPages(batch ? range : input, count)
  } catch (error) {
    warning = message(error)
  }
  const ready = !!current?.size && valid && !warning && !problem
  const included = pages.includes(page)
  const canToggle = valid && (!warning || !range.trim()) && (included || pages.length < maxPdfSelection)

  useEffect(() => {
    setInput(String(initialPage))
    setBatch(false)
    setRange('')
    setProblem('')
    setReader(undefined)
    if (supplied) return
    const controller = new AbortController()
    const { signal } = controller
    openPdfDocument(file, signal).then(
      doc => { if (!signal.aborted) setReader(doc) },
      error => { if (!signal.aborted) setProblem(message(error)) },
    )
    return () => controller.abort()
  }, [file, initialPage, supplied])

  useEffect(() => {
    setZoomed(false)
    setPreview(undefined)
    if (!reader || !valid) return
    const controller = new AbortController()
    const { signal } = controller
    let canvas: HTMLCanvasElement | undefined
    function release() {
      if (!canvas) return
      canvas.remove()
      canvas.width = canvas.height = 0
    }
    async function show(doc: PdfReader) {
      const { width, height } = await doc.inspect(page)
      signal.throwIfAborted()
      canvas = await doc.render(page, 1200, signal)
      if (signal.aborted) return release()
      stage.current?.replaceChildren(canvas)
      setPreview({ page, size: mm(width) + ' × ' + mm(height) + ' mm' })
    }
    show(reader).catch(error => {
      if (!signal.aborted) setPreview({ page, error: message(error) })
    })
    return () => { controller.abort(); release() }
  }, [reader, page, valid])

  function toggleZoom(x = 0.5, y = 0.5) {
    const node = stage.current
    const canvas = node?.querySelector('canvas')
    if (!node || !canvas) return
    setZoomed(!zoomed)
    if (!zoomed) requestAnimationFrame(() => {
      node.scrollTo(x * canvas.clientWidth - node.clientWidth / 2, y * canvas.clientHeight - node.clientHeight / 2)
    })
  }

  return <Dialog title="选择 PDF 页面" close={close}>
    <form className="pdf-picker" onSubmit={event => {
      event.preventDefault()
      if (ready) choose(pages)
    }}>
      <div className="pdf-source">
        <strong title={file.name}>{file.name}</strong><span>{current?.size}</span>
      </div>
      <div className="pdf-stage">
        <div className={'pdf-preview' + (zoomed ? ' zoomed' : '')} ref={stage} role="img"
          aria-label={'PDF 第 ' + input + ' 页预览'} tabIndex={zoomed ? 0 : undefined}
          onClick={event => {
            if (!(event.target instanceof HTMLCanvasElement)) return
            const box = event.target.getBoundingClientRect()
            toggleZoom((event.clientX - box.x) / box.width, (event.clientY - box.y) / box.height)
          }}/>
        {current?.size && <IconButton label={zoomed ? '查看整页' : '放大预览'} className="pdf-zoom" onClick={() => toggleZoom()}>
          {zoomed ? <ZoomOut/> : <ZoomIn/>}
        </IconButton>}
        {!current?.size && <span role="status">{problem || current?.error ||
          (valid ? '正在预览第 ' + page + ' 页…' : '请输入 1 至 ' + count + ' 之间的页码')}</span>}
      </div>
      <div className="pdf-controls">
        <div className="pdf-navigation">
          <IconButton label="上一页" disabled={!valid || page <= 1} onClick={() => setInput(String(page - 1))}>
            <ChevronLeft/>
          </IconButton>
          <input aria-label="预览页码" aria-invalid={!valid} type="number" inputMode="numeric" min={1} max={count}
            value={input} onFocus={event => event.currentTarget.select()} onChange={event => setInput(event.currentTarget.value)}/>
          <span>共 {count} 页</span>
          <IconButton label="下一页" disabled={!valid || page >= count} onClick={() => setInput(String(page + 1))}>
            <ChevronRight/>
          </IconButton>
        </div>
        {multiple && <label>
          <input type="checkbox" checked={batch} onChange={event => {
            if (!range && valid) setRange(input)
            setBatch(event.currentTarget.checked)
          }}/>批量选页
        </label>}
      </div>
      {batch && <div className="pdf-range">
        <label>导入页码
          <input type="text" aria-invalid={!!warning} placeholder="例如 1，3–5" maxLength={1200} value={range}
            onChange={event => setRange(event.currentTarget.value)}/>
        </label>
        <button type="button" className="btn small" disabled={!canToggle} onClick={() =>
          setRange(formatPdfPages(included ? pages.filter(n => n !== page) : [...pages, page]))}>
          {included ? '移除本页' : '加入本页'}
        </button>
        {count <= maxPdfSelection && <button type="button" className="btn small"
          onClick={() => setRange('1–' + count)}>全选</button>}
      </div>}
      {batch && warning ? <div className="pdf-warning" role="alert">{warning}</div> :
        <div className="pdf-tip">{batch && '按填写顺序将每页导入为独立素材。'}不含交互批注和表单。</div>}
      <div className="dialog-foot flex justify-end gap-2.5">
        <button type="button" className="btn" onClick={close}>取消</button>
        <button type="submit" className="btn primary" disabled={!ready}>
          {batch ? '导入 ' + pages.length + ' 页' : valid ? '导入第 ' + page + ' 页' : '导入当前页'}
        </button>
      </div>
    </form>
  </Dialog>
}
