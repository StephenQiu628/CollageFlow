import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Hand, Minus, Plus, Scan, Undo2 } from 'lucide-react'
import { clamp } from '../engine/cropMath.ts'
import { displayBlob } from '../storage/assetStore.ts'
import { useImageUrl } from '../hooks/useDetailPreview.ts'
import type { PhotoAsset } from '../types/collage.ts'
import { IconButton } from './Controls.tsx'

type Point = { x: number; y: number }
type Segment = [Point, Point]
interface Drag {
  pointer: number
  end: 0 | 1
  line: Segment
  pan?: Point
}
interface Props {
  asset: PhotoAsset
  value: string
  change: (pixels: string) => void
}

const distance = ([a,b]: Segment) => Math.hypot(b.x-a.x, b.y-a.y)
const pretty = (n: number) => String(+n.toFixed(3))

/** Work in native, uncropped image coordinates. Zoom and scrolling only
 * change the conversion between pointer positions and source pixels. */
export function ScaleMeasure({ asset, value, change }: Props) {
  const { naturalWidth: w, naturalHeight: h } = asset
  const [original, setOriginal] = useState<Blob>()
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const src = useImageUrl(original)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag>()
  const [zoom, setZoom] = useState(1)
  const [panning, setPanning] = useState(false)
  const [fit, setFit] = useState(0)
  const [preview, setPreview] = useState<Segment>()
  const [line, setLine] = useState<Segment>()
  const [history, setHistory] = useState<{ line?: Segment; value: string }[]>([])
  const visible = preview ?? line
  const center = useRef<Point>()
  const factor = fit * zoom
  const pixels = (segment: Segment) => String(Math.min(Math.hypot(w,h), Number(pretty(distance(segment)))))

  useEffect(() => {
    const abort = new AbortController()
    displayBlob(asset, undefined, abort.signal)
      .then(file => { if (!abort.signal.aborted) setOriginal(file) })
      .catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [asset])
  useLayoutEffect(() => {
    const view = stage.current!
    const update = () => setFit(Math.min(view.clientWidth / w, view.clientHeight / h))
    const observer = new ResizeObserver(update)
    observer.observe(view)
    update()
    return () => observer.disconnect()
  }, [w,h])
  useLayoutEffect(() => {
    const mid = center.current
    const view = stage.current!
    if (mid) {
      view.scrollLeft = mid.x * factor - view.clientWidth / 2
      view.scrollTop = mid.y * factor - view.clientHeight / 2
      center.current = undefined
    }
  }, [factor])
  // A manual edit takes precedence over any earlier line on the image.
  useEffect(() => {
    if (line && pixels(line) !== value) { setLine(undefined); setHistory([]) }
  }, [value, line])

  function changeZoom(next: number) {
    const view = stage.current!
    center.current = line
      ? { x: (line[0].x + line[1].x)/2, y: (line[0].y + line[1].y)/2 }
      : { x: (view.scrollLeft + Math.min(view.clientWidth, w * factor) / 2) / factor,
        y: (view.scrollTop + Math.min(view.clientHeight, h * factor) / 2) / factor }
    if (next === 1) setPanning(false)
    setZoom(next)
  }
  function point(e: PointerEvent): Point {
    const rect = image.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - rect.left) / rect.width, 0, 1) * w,
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1) * h }
  }
  function commit(next: Segment) {
    if (distance(next) < 1) return
    setHistory(old => [...old.slice(-19), { value, line }])
    setLine(next)
    change(pixels(next))
  }
  function undo() {
    const last = history.at(-1)
    if (!last) return
    setHistory(history.slice(0,-1))
    setLine(last.line)
    change(last.value)
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (!loaded || e.button || !e.isPrimary || drag.current) return
    const view = stage.current!
    const hit = (e.target as HTMLElement).dataset.end
    const at = point(e)
    const current: Segment = line && hit ? line : [at, at]
    const pan = panning && !hit ? { x: e.clientX + view.scrollLeft, y: e.clientY + view.scrollTop } : undefined
    drag.current = { pointer: e.pointerId, line: current, end: hit === '0' ? 0 : 1, pan }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (!pan) setPreview(current)
  }
  function move(e: PointerEvent<HTMLDivElement>, finish = false) {
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    if (d.pan) {
      stage.current!.scrollLeft = d.pan.x - e.clientX
      stage.current!.scrollTop = d.pan.y - e.clientY
    } else {
      const next: Segment = [...d.line]
      const at = point(e)
      if (e.shiftKey) {
        const fixed = next[1 - d.end]
        if (Math.abs(at.x-fixed.x) >= Math.abs(at.y-fixed.y)) at.y = fixed.y
        else at.x = fixed.x
      }
      next[d.end] = at
      if (finish) commit(next)
      else setPreview(next)
    }
    if (finish) cancel()
  }
  function cancel() {
    drag.current = undefined
    setPreview(undefined)
  }
  return <div className="scale-measure">
    <div className="scale-tools flex items-center gap-1">
      <strong className="mr-auto">原图拉线标定</strong>
      <IconButton label="缩小标定图" disabled={!loaded || zoom === 1} onClick={() => changeZoom(zoom / 2)}><Minus/></IconButton>
      <span>{zoom}×</span>
      <IconButton label="放大标定图" disabled={!loaded || zoom === 16} onClick={() => changeZoom(zoom * 2)}><Plus/></IconButton>
      <IconButton label="标定图适应窗口" disabled={zoom === 1} onClick={() => changeZoom(1)}><Scan/></IconButton>
      <IconButton label="平移标定图" aria-pressed={panning} disabled={zoom === 1} onClick={() => setPanning(!panning)}><Hand/></IconButton>
    </div>
    <div className="measure-stage" ref={stage}>
      {(!loaded || failed) && <span role="status">{failed ? '原图载入失败，可手动输入像素数。' : '正在读取原图…'}</span>}
      {src && !failed && <div ref={image} className={'measure-image' + (panning ? ' pan' : '')}
        style={{ width: w * factor, height: h * factor }}
        onPointerDown={start} onPointerMove={e => move(e)} onPointerUp={e => move(e,true)}
        onLostPointerCapture={e => { if (drag.current?.pointer === e.pointerId) cancel() }}>
        <img src={src} alt="标定原图" draggable={false} onLoad={() => setLoaded(true)} onError={() => setFailed(true)}/>
        {visible && <>
          <svg viewBox={'0 0 ' + w + ' ' + h} preserveAspectRatio="none" aria-hidden="true">
            {['#162137','#ffda38'].map((stroke,i) => <line key={stroke} x1={visible[0].x} y1={visible[0].y}
              x2={visible[1].x} y2={visible[1].y} stroke={stroke} strokeWidth={i ? 2 : 4} vectorEffect="non-scaling-stroke"/>)}
          </svg>
          {visible.map(({x,y}, i) => <button type="button" key={i} data-end={i}
            aria-label={i ? '标定终点' : '标定起点'} title="拖动端点或按方向键微调 1 px"
            style={{ left: x/w * 100 + '%', top: y/h * 100 + '%' }}
            onKeyDown={e => {
              if (!line || !e.key.startsWith('Arrow')) return
              e.preventDefault()
              const step = e.shiftKey ? 10 : 1
              const next: Segment = [...line]
              next[i] = { x: clamp(x+(e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0),0,w),
                y: clamp(y+(e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0),0,h) }
              commit(next)
            }}/>)}
        </>}
      </div>}
    </div>
    <div className="measure-feedback flex gap-2 items-center justify-between">
      <span>{visible ? <><strong>{pretty(distance(visible))} px</strong>{preview ? '' : ' · 已填入标定像素数'}</> : '沿原有标尺拖出线段'}</span>
      <button type="button" className="btn small" disabled={!history.length} onClick={undo}><Undo2/>撤销测量</button>
    </div>
    <p className="scale-note">按住 Shift 可拉水平或竖直线。拖动端点或用方向键微调。放大后可切换到手形平移。</p>
  </div>
}
