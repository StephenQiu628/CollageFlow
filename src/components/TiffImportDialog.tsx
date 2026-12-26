import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  autoTiffWindow, fullTiffWindow, isTiffWindow, openTiff, tiffFramePng, tiffPreview,
  type TiffFrame, type TiffWindow,
} from '../engine/tiffImport.ts'
import { useSession } from '../storage/projectStore.ts'
import { IconButton } from './Controls.tsx'
import { Dialog } from './Dialog.tsx'
import './tiffImportDialog.css'

interface TiffImportProps {
  file: Blob
  name?: string
  initialWindow?: TiffWindow
  apply: (range: TiffWindow, png: Blob, info: Pick<TiffFrame, 'bits' | 'pages'>) => void
  close: () => void
}

// Keep only the confirmed endpoints for this window's lifetime. The source
// page belongs to the new file and must never follow a previous selection.
const lastLevels = new Map<string, Pick<TiffWindow, 'black' | 'white'>>()

// 12-bit sensor data is often packed in a 16-bit container. Give low-contrast
// frames a useful slider span, keeping numeric entry over the entire bit depth.
function sliderLimits(frame: TiffFrame, range?: TiffWindow, preset = range) {
  const full = fullTiffWindow(frame)
  if (!range || !preset || frame.bits === 8 || frame.min === frame.max) return full
  // Fit both this image and the chosen comparison levels. Keep the axis
  // stationary during a drag, even if an endpoint lies outside the samples.
  const low = Math.min(frame.min, preset.black), high = Math.max(frame.max, preset.white)
  const pad = Math.ceil((high - low) / 10)
  const black = Math.max(0, low - pad), white = Math.min(full.white, high + pad)
  return range.black < black || range.white > white ? full : { page: frame.page, black, white }
}

function Histogram({ frame, range, axis }: { frame: TiffFrame; range?: TiffWindow; axis: TiffWindow }) {
  const { histogram } = frame
  const { black: min, white: max } = axis
  const { path, total } = useMemo(() => {
    const bins = new Uint32Array(160)
    let total = 0
    for (let i = min; i <= max; i++) {
      bins[Math.floor((i - min) * bins.length / (max - min + 1))] += histogram[i]
      total += histogram[i]
    }
    const height = Math.max(1, Math.log1p(Math.max(...bins)))
    const path = Array.from(bins, (n, i) => n ? 'M' + (i + 0.5) + ' 50v-' + (Math.log1p(n) / height * 49).toFixed(2) : '').join('')
    return { path, total }
  }, [histogram, min, max])
  const x = (v: number) => Math.max(0, Math.min(160, (v - min) * 160 / (max - min + 1)))
  let clipped = 0
  if (range) {
    for (let i = min; i < range.black; i++) clipped += histogram[i]
    for (let i = range.white + 1; i <= max; i++) clipped += histogram[i]
  }
  return <div className="tiff-hist">
    <div className="flex justify-between gap-2"><span>采样范围</span><strong>{total ? frame.min + ' – ' + frame.max : '全透明'}</strong></div>
    <svg aria-label="采样直方图（对数频数）" role="img" viewBox="0 0 160 50" preserveAspectRatio="none">
      <path d={path} stroke="currentColor"/>
      {range && clipped > 0 && <g fill="#b4450a" opacity=".35">
        <rect x={x(frame.min)} width={Math.max(0, x(Math.min(range.black, frame.max + 1)) - x(frame.min))} height="50"/>
        <rect x={x(Math.max(range.white + 1, frame.min))} width={Math.max(0, x(frame.max + 1) - x(Math.max(range.white + 1, frame.min)))} height="50"/>
      </g>}
    </svg>
    <div className="tiff-limits"><span>{min}</span><span>滑块范围</span><span>{max}</span></div>
    {clipped > 0 && <div className="tiff-warning" role="status">
      {clipped * 100 / total < 0.01 ? '少于 0.01' : (clipped * 100 / total).toFixed(2)}% 的采样值超出显示范围，
      {frame.channels > 2 ? '相应通道将按 0 或 255 显示。' : '将截为黑或白。'}
    </div>}
  </div>
}

function Preview({ frame, range }: { frame: TiffFrame; range?: TiffWindow }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!canvas.current || !range) return
    const { width, height, data } = tiffPreview(frame, range)
    canvas.current.width = width
    canvas.current.height = height
    canvas.current.getContext('2d')?.putImageData(new ImageData(data, width), 0, 0)
  }, [frame, range])
  const format = frame.channels < 3 ? '灰度' : 'RGB'
  return <div className="tiff-preview">
    <div className="tiff-stage"><canvas ref={canvas} aria-label="TIFF 显示预览"/></div>
    <div className="flex justify-between gap-2 flex-wrap">
      <span>{frame.width} × {frame.height} px</span>
      <strong>{frame.bits} 位 {format}{frame.channels % 2 === 0 && ' + 透明通道'}</strong>
    </div>
    {frame.whiteIsZero && <p>白零灰度已按文件标记反相，黑白点使用反相后的数值。</p>}
    {frame.notices.map(text => <p key={text}>{text}</p>)}
  </div>
}

const explain = (e: unknown) => e instanceof Error ? e.message : '无法读取 TIFF 文件'

export function TiffImportDialog({ file, name, initialWindow, apply, close }: TiffImportProps) {
  const [source, setSource] = useState<Awaited<ReturnType<typeof openTiff>>>()
  const [page, setPage] = useState(initialWindow?.page ?? 1)
  const [frame, setFrame] = useState<TiffFrame>()
  const [preset, setPreset] = useState<TiffWindow>()
  const [black, setBlack] = useState(''), [white, setWhite] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const rendering = useRef<AbortController>()
  const drafts = useRef(new Map<number, TiffWindow>())
  // Temporary windows can load multiple backups under a single library ID.
  const project = useSession(s => s.status === 'memory' || s.status === 'conflict' ? null : s.library.current.id)
  const key = project && frame ? [project, frame.bits, frame.channels > 2 ? 'rgb' : 'gray', frame.whiteIsZero].join(':') : null
  const last = key ? lastLevels.get(key) : undefined
  const initialPage = initialWindow?.page, initialBlack = initialWindow?.black, initialWhite = initialWindow?.white
  const filename = name ?? (file instanceof File ? file.name : 'TIFF')
  const range = useMemo(() => {
    const value = { page, black: Number(black), white: Number(white) }
    if (frame?.page === page && black && white && isTiffWindow(value) && value.white < frame.histogram.length) return value
  }, [black, white, page, frame])
  function adjust(value: TiffWindow) {
    setPreset(value)
    setBlack(String(value.black))
    setWhite(String(value.white))
  }
  useEffect(() => {
    const abort = new AbortController()
    drafts.current.clear()
    setError('')
    setFrame(undefined)
    setSource(undefined)
    setPage(initialPage ?? 1)
    setBusy(false)
    openTiff(file, abort.signal).then(doc => {
      if (!abort.signal.aborted) setSource(doc)
    }).catch(e => { if (!abort.signal.aborted) setError(explain(e)) })
    return () => { abort.abort(); rendering.current?.abort() }
  }, [file, initialPage])
  useEffect(() => {
    if (range) drafts.current.set(page, range)
  }, [range, page])
  useEffect(() => {
    if (!source) return
    const abort = new AbortController()
    setFrame(undefined)
    setError('')
    source.read(page, abort.signal).then(next => {
      if (abort.signal.aborted) return
      const previous = { page: initialPage, black: initialBlack, white: initialWhite }
      adjust(drafts.current.get(page) ?? (isTiffWindow(previous) && previous.page === page ? previous : autoTiffWindow(next)))
      setFrame(next)
    }).catch(e => { if (!abort.signal.aborted) setError(explain(e)) })
    return () => abort.abort()
  }, [source, page, initialPage, initialBlack, initialWhite])
  async function submit() {
    if (!frame || !range || busy || frame.page !== range.page) return
    const abort = rendering.current = new AbortController()
    setBusy(true)
    setError('')
    try {
      const png = await tiffFramePng(frame, range, abort.signal)
      if (abort.signal.aborted) return
      await apply(range, png, { bits: frame.bits, pages: frame.pages })
      if (key) lastLevels.set(key, { black: range.black, white: range.white })
    } catch (e) {
      if (!abort.signal.aborted) setError(explain(e))
    } finally {
      if (!abort.signal.aborted) setBusy(false)
    }
  }
  const pages = source?.pages ?? 1
  const full = frame ? fullTiffWindow(frame) : undefined
  const axis = frame ? sliderLimits(frame, range, preset) : undefined
  const pageOptions = useMemo(() => pages > 1 && Array.from({ length: pages }, (_, i) =>
    <option key={i} value={i + 1}>第 {i + 1} / {pages} 页</option>), [pages])
  return <Dialog title={initialWindow ? '调整 TIFF 显示' : '导入 TIFF'} close={close} busy={busy}>
    <form className="tiff-import" onSubmit={e => { e.preventDefault(); void submit() }}>
      <div className="tiff-source">
        <span title={filename}>{filename}</span>
        {pages > 1 && <div className="flex items-center">
          <IconButton label="上一页" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft/></IconButton>
          <select aria-label="TIFF 页码" value={page} disabled={busy} onChange={e => setPage(Number(e.target.value))}>
            {pageOptions}
          </select>
          <IconButton label="下一页" disabled={busy || page >= pages} onClick={() => setPage(page + 1)}><ChevronRight/></IconButton>
        </div>}
      </div>
      {pages > 1 && <p className="tiff-notice">共 {pages} 页，本次仅导入第 {page} 页。其他页可再次导入。</p>}
      {frame && full && axis && frame.page === page ? <div className="tiff-workspace">
        <Preview frame={frame} range={range}/>
        <fieldset disabled={busy}>
          <Histogram frame={frame} range={range} axis={axis}/>
          <div className="tiff-presets">
            <button type="button" className="btn small" disabled={frame.min === frame.max}
              onClick={() => adjust({ page, black: frame.min, white: frame.max })}>自动拉伸</button>
            <button type="button" className="btn small" onClick={() => adjust(full)}>完整范围</button>
            {last && <button type="button" className="btn small tiff-reuse"
              title="套用本工程最近一次确认的同类 TIFF 黑白点，保留当前页码"
              aria-label={'沿用上次 ' + last.black + '–' + last.white}
              onClick={() => adjust({ page, ...last })}>
              沿用上次<span>{last.black}–{last.white}</span>
            </button>}
          </div>
          {(['黑点', '白点'] as const).map((label, i) => {
            const value = i ? white : black, set = i ? setWhite : setBlack
            return <div key={label} className="tiff-level">
              <span>{label}</span>
              <input type="range" aria-label={label + '滑块'} min={axis.black} max={axis.white} step={1}
                value={value || '0'} onChange={e => {
                  const point = e.target.valueAsNumber
                  set(String(!range ? point : i ? Math.max(range.black + 1, point) : Math.min(range.white - 1, point)))
                }}/>
              <input type="number" inputMode="numeric" aria-label={label} aria-invalid={!range} required
                min={0} max={full.white} step={1} value={value} onChange={e => set(e.target.value)}
                onBlur={() => { if (range) setPreset(range) }}/>
            </div>
          })}
          {range ? <p className="tiff-mapping">显示映射　{range.black} – {range.white} → 0 – 255</p>
            : <p role="alert" className="tiff-warning">请输入 0 至 {full.white} 的整数，黑点须小于白点。</p>}
          <p>按以上范围线性映射为 8 位组图，原始 TIFF 保留在工程中。比较多张显微图时，请使用相同的黑白点。</p>
        </fieldset>
      </div> : !error && <p role="status">正在读取 TIFF…</p>}
      {error && <p className="tiff-warning" role="alert">{error}</p>}
      <div className="dialog-foot flex items-center justify-end gap-2">
        <button type="button" className="btn" onClick={() => { rendering.current?.abort(); close() }}>取消</button>
        <button className="btn primary" type="submit" disabled={busy || !range || frame?.page !== page}>
          {busy ? '正在处理…' : initialWindow ? '应用调整' : '导入此页'}
        </button>
      </div>
    </form>
  </Dialog>
}
