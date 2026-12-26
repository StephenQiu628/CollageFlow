import {
  closestCorners, DndContext, DragOverlay, MeasuringStrategy, pointerWithin, PointerSensor,
  useSensor, useSensors, type CollisionDetection, type DragEndEvent, type Modifier,
} from '@dnd-kit/core'
import { getEventCoordinates } from '@dnd-kit/utilities'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { insertTiles, moveTile, type Slot } from '../engine/document.ts'
import { newTile } from '../types/collage.ts'
import { useEditor } from '../state/editor.ts'

export type Point = { x: number; y: number; swapFrom?: string }
interface DragItem { type: 'asset' | 'tile'; assetId: string; tileId?: string }

const center: Modifier = ({ activatorEvent, activeNodeRect, transform }) => {
  const p = activatorEvent && getEventCoordinates(activatorEvent)
  if (!p || !activeNodeRect) return transform
  return { ...transform, x: transform.x + p.x - activeNodeRect.left - 48,
    y: transform.y + p.y - activeNodeRect.top - 36 }
}
const measuring = { droppable: { strategy: MeasuringStrategy.WhileDragging } }

interface DragProps {
  children: ReactNode
  locate: (point: Point) => Slot | null
  mark: (slot: Slot | null) => void
  toggle: (dragging: boolean) => void
}
export function DragLayer({ children, locate, mark, toggle }: DragProps) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [drag, setDrag] = useState<DragItem | null>(null)
  const { assets, edit, select } = useEditor()
  const pointer = useRef<Point | null>(null)
  const swapFrom = useRef<string>()
  const detect = useCallback<CollisionDetection>(args => {
    pointer.current = args.pointerCoordinates
    const hits = pointerWithin(args)
    return hits.length ? hits : closestCorners(args)
  }, [])
  function target() {
    return pointer.current ? locate({ ...pointer.current, swapFrom: swapFrom.current }) : null
  }
  function reset() {
    setDrag(null)
    mark(null)
    toggle(false)
    pointer.current = null
    swapFrom.current = undefined
  }
  function drop(event: DragEndEvent) {
    const slot = target()
    reset()
    if (!drag || !slot || !event.over) return
    if (drag.type === 'asset') {
      const tile = newTile(drag.assetId)
      edit(d => insertTiles(d, [tile], slot))
      select(tile.id)
    } else if (drag.tileId) {
      const id = drag.tileId
      edit(d => moveTile(d, id, slot))
      select(id)
    }
  }
  return <DndContext sensors={sensors} collisionDetection={detect} measuring={measuring}
    onDragStart={e => {
      const item = e.active.data.current as DragItem
      swapFrom.current = 'altKey' in e.activatorEvent && e.activatorEvent.altKey ? item.tileId : undefined
      setDrag(item)
      select(null)
      toggle(true)
    }}
    onDragMove={() => mark(target())} onDragOver={() => mark(target())}
    onDragCancel={reset} onDragEnd={drop}
    accessibility={{ screenReaderInstructions: {
      draggable: '按回车选择图片，按住 Alt 并按方向键移动已选图块。素材池图片按回车添加到画布。',
    } }}>
    {children}
    <DragOverlay modifiers={[center]} dropAnimation={null} style={{ pointerEvents: 'none' }}>
      {drag && <div className="drag-preview">
        <img alt="" src={assets[drag.assetId].thumbUrl}/>
      </div>}
    </DragOverlay>
  </DndContext>
}
