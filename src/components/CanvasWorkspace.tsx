import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Check, ImagePlus, Plus, ScanLine } from 'lucide-react'
import { equalizePair, resizePair } from '../engine/balanceColumns.ts'
import { changeTile, findTile, type Slot } from '../engine/document.ts'
import { members, modifyPair } from '../engine/panels.ts'
import { rowOrder } from '../engine/rows.ts'
import { groupRight } from '../engine/mosaic.ts'
import { labelMap } from '../engine/labels.ts'
import type { ColumnRect, Layout } from '../engine/layout.ts'
import { useGesture } from '../hooks/useGestures.ts'
import { useEditor } from '../state/editor.ts'
import type { Column, PhotoTile } from '../types/collage.ts'
import { CanvasTile } from './CanvasTile.tsx'
import { AnnotationLayer, DrawingGuide } from './AnnotationLayer.tsx'
import { Slider } from './Controls.tsx'

export function useSize(ref: RefObject<HTMLElement>) {
  const [size, set] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const update = () => set({ width: el.clientWidth, height: el.clientHeight })
    const obs = new ResizeObserver(update)
    obs.observe(el)
    update()
    return () => obs.disconnect()
  }, [ref])
  return size
}

interface ColumnProps {
  column: Column
  rect: ColumnRect
  height: number
  layout: Layout
  slot: Slot | null
  upload: (slot: Slot) => void
  labels: Record<string, string>
}
function PairHandle({ tile, layout, column }: { tile: PhotoTile; layout: Layout; column: ColumnRect }) {
  const start = useGesture()
  const { edit, select } = useEditor.getState()
  const [active, setActive] = useState(false)
  const a = layout.tiles[tile.id]
  const b = layout.tiles[tile.split!.second.id]
  const width = a.width + b.width
  const update = (share: number) => edit(d => modifyPair(d, tile.id, share))
  const ratio = tile.split!.share
  return <button aria-label="调整左右拆分比例" title="拖动调整左右比例，双击平分"
    className={'col-handle pair-handle' + (active ? ' moving' : '')}
    style={{ left: (a.x + a.width + b.x) / 2 - column.x, top: (a.slotY ?? a.y) - column.y,
      height: a.slotHeight, width: Math.max(10, b.x - a.x - a.width) }}
    onDoubleClick={() => update(0.5)}
    onPointerDown={e => {
      if (e.button !== 0) return
      select(tile.id)
      setActive(true)
      start(e, { move: dx => update(ratio + dx / width), finish: () => setActive(false) })
    }}
    onKeyDown={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        update(ratio + (e.key === 'ArrowLeft' ? -0.01 : 0.01))
      }
    }}>
    {active && <span className="col-tip">{Math.round(ratio * 100)}%</span>}
  </button>
}

function RowInsertion({ layout, slot, tiles }: { layout: Layout; slot: Slot; tiles: PhotoTile[] }) {
  const t = tiles[slot.index - (slot.after ? 1 : 0)]
  if (!t) return null
  const rect = layout.tiles[t.id]
  const left = slot.after ? groupRight(layout, t) : rect.x - (rect.x > layout.padding ? layout.gap / 2 : 0)
  return <div className="drop-line row-drop" style={{ left: left - layout.padding,
    top: rect.cellY! - layout.padding, height: rect.cellHeight }} data-insertion={slot.index}/>
}

function CanvasColumn({ column, rect, height, layout, slot, upload, labels }: ColumnProps) {
  const { selected, cropping, assets, doc } = useEditor()
  const rows = doc.settings.rowCounts
  const { setNodeRef } = useDroppable({ id: column.id, data: { type: 'column', columnId: column.id } })
  const active = slot?.columnId === column.id
  const { tiles } = column
  const before = active && tiles[slot.index] && layout.tiles[tiles[slot.index].id]
  const line = before ? (before.cellY ?? before.y) - rect.y - (slot.index ? layout.gap / 2 : 0) : rect.height
  const items = tiles.flatMap(members)
  return <div ref={setNodeRef} data-column={column.id}
    className={'paper-column ' + (active ? 'drop-target' : '')}
    style={{ left: rect.x, width: rect.width, top: rect.y, height }}>
    <SortableContext items={items.map(t => t.id)} strategy={verticalListSortingStrategy}>
      {items.map(t => <CanvasTile key={t.id} tile={t} rect={layout.tiles[t.id]} top={layout.tiles[t.id].y - rect.y}
        left={layout.tiles[t.id].x - rect.x} label={labels[t.id]} scale={layout.ratioScale}
        asset={assets[t.assetId]} selected={selected === t.id} cropping={cropping === t.id}/>)}
    </SortableContext>
    {!cropping && tiles.map(t => t.split?.direction === 'horizontal'
      ? <PairHandle key={t.id} tile={t} layout={layout} column={rect}/> : null)}
    {!tiles.length && <button type="button" className={'empty-column ' + (height < 105 || rect.width < 100 ? 'mini' : '')}
      aria-label={rows ? '导入到等高行' : '导入到第 ' + (rect.index + 1) + ' 栏'} onClick={() => upload({ columnId: column.id, index: 0 })}>
      <span className="empty-number">{rows ? '按行等高' : '第 ' + (rect.index + 1) + ' 栏'}</span>
      <span className="empty-target">
        {active ? <ImagePlus/> : <Plus/>}
      </span>
      <span className="empty-label">{active ? '松开放入' : '拖入图片'}</span>
    </button>}
    {active && slot.swapId && before && <div className="swap-target" style={{
      left: before.x - rect.x, top: (before.cellY ?? before.y) - rect.y, height: before.cellHeight,
      width: groupRight(layout, tiles[slot.index]) - before.x,
    }}><span>互换</span></div>}
    {active && !slot.swapId && tiles.length > 0 && (rows ? <RowInsertion layout={layout} slot={slot} tiles={tiles}/> :
      <div className="drop-line" style={{ top: line }} data-insertion={slot.index}/>)}
  </div>
}

function ColumnHandle({ index, layout, height }: { index: number; layout: Layout; height: number }) {
  const { doc, edit, select } = useEditor()
  const start = useGesture()
  const [moving, setMoving] = useState(false)
  const left = layout.columns[index]
  return <button className={'col-handle' + (moving ? ' moving' : '')} title="拖动调整栏宽，双击使两栏等宽"
    aria-label={'调整第 ' + (index + 1) + ' 和第 ' + (index + 2) + ' 栏栏宽'}
    style={{ left: left.x + left.width + layout.gap / 2, width: Math.max(10, layout.gap), top: layout.padding, height }}
    onPointerDown={e => {
      if (e.button !== 0) return
      select(null)
      setMoving(true)
      const base = doc.columns
      start(e, {
        move: dx => edit(d => ({ ...d, columns: resizePair(base, index, dx / layout.usableWidth) })),
        finish: () => setMoving(false),
      })
    }}
    onKeyDown={e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      edit(d => ({ ...d, columns: resizePair(d.columns, index, e.key === 'ArrowLeft' ? -0.01 : 0.01) }))
    }}
    onDoubleClick={() => edit(d => ({ ...d, columns: equalizePair(d.columns, index) }))}>
    {moving && <span className="col-tip">{Math.round(left.width / layout.usableWidth * 100)}%</span>}
  </button>
}

function CropBar() {
  const { doc, cropping, edit, select } = useEditor()
  const tile = findTile(doc, cropping)
  if (!tile) return null
  return <div className="cropbar flex items-center" data-cropbar="">
    <ScanLine/>
    <span className="crop-message">拖动构图，滚轮缩放</span>
    <Slider name="缩放" compact min={100} max={300} unit="%" value={Math.round(tile.crop.scale * 100)}
      onChange={v => edit(d => changeTile(d, tile.id, { crop: { ...tile.crop, scale: v / 100 } }))}/>
    <button className="btn primary small" onClick={() => select(tile.id)}><Check/>完成</button>
  </div>
}

interface WorkspaceProps {
  stageRef: RefObject<HTMLDivElement>
  canvasRef: RefObject<HTMLDivElement>
  upload: (slot: Slot) => void
  layout: Layout
  slot: Slot | null
  height: number
  dragging: boolean
  anchorY?: number
  zoomKey: number | null
  onExample: (paper: boolean) => void
  showInspector: () => void
  busy: boolean
}
export function CanvasWorkspace({ stageRef, canvasRef, layout, slot, height, anchorY, dragging, upload, zoomKey, onExample, busy, showInspector }: WorkspaceProps) {
  const { doc, select, cropping, selected } = useEditor()
  const lastZoom = useRef(zoomKey)
  const bottom = height - 2 * layout.padding
  const empty = !doc.columns.some(c => c.tiles.length)
  const labels = labelMap(doc)
  const columns = doc.settings.rowCounts ? [{ ...doc.columns[0], tiles: rowOrder(doc) }] : doc.columns
  useLayoutEffect(() => {
    const stage = stageRef.current!
    if (lastZoom.current !== zoomKey) {
      lastZoom.current = zoomKey
      stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2
      if (!zoomKey) stage.scrollTop = 0
      else if (selected) {
        const tile = layout.tiles[selected]
        if (tile) {
          stage.scrollLeft = tile.x + tile.width / 2 - stage.clientWidth / 2 + 34
          stage.scrollTop = tile.y + tile.height / 2 - stage.clientHeight / 2 + 34
        }
      }
    }
  }, [stageRef, layout, selected, zoomKey])
  return <main className={'workspace relative min-w-0 flex-1 ' + (dragging ? 'drag-active ' : '') + (cropping ? 'crop-active' : '')}>
    <div className="stage absolute inset-0 overflow-auto" ref={stageRef} onPointerDown={e => {
      if (!(e.target as HTMLElement).closest('[data-tile], .col-handle, [data-marks]')) select(null)
    }}>
      <div className="stage-frame flex">
        <div ref={canvasRef} className={'paper relative m-auto shrink-0 ' + (empty ? 'empty-paper' : '')}
          style={{ width: layout.totalWidth, height, marginTop: anchorY, backgroundColor: doc.settings.backgroundColor }}
          data-paper="">
          {columns.map((column, index) => <CanvasColumn column={column} key={column.id}
            rect={layout.columns[index]} height={bottom} layout={layout} slot={slot} upload={upload} labels={labels}/>)}
          {!doc.settings.grid && doc.columns.slice(1).map((col, index) =>
            <ColumnHandle key={col.id} index={index} layout={layout} height={bottom}/>)}
          {!empty && <AnnotationLayer layout={layout} showInspector={showInspector} locked={dragging || !!cropping}/>}
        </div>
      </div>
    </div>
    {empty && !doc.poolAssetIds.length && !dragging && <div className="examples">
      <button type="button" className="example-link" onClick={() => onExample(false)}
        disabled={busy}>自由分栏示例</button>
      <button type="button" className="example-link" onClick={() => onExample(true)}
        disabled={busy}>SVG 论文示例</button>
    </div>}
    {cropping && <CropBar/>}
    {!empty && <DrawingGuide/>}
  </main>
}
