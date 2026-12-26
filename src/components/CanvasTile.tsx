import { memo, useEffect, useRef, useState, type PointerEvent } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { Crop, Proportions, RotateCw, X } from 'lucide-react'
import { clamp, computeImageDrawRect, panCrop, resizeFrameHeight, rotateCrop } from '../engine/cropMath.ts'
import { aspectLabel, changeTile, originalAspect, removeTile } from '../engine/document.ts'
import { usePhotoPreview } from '../hooks/useDetailPreview.ts'
import { PanelNumber } from './PanelNumber.tsx'
import { InsetLayers } from './Insets.tsx'
import { isCropped, type TileRect } from '../engine/layout.ts'
import type { PhotoAsset, PhotoTile } from '../types/collage.ts'
import { useGesture, useWheelGesture } from '../hooks/useGestures.ts'
import { useEditor } from '../state/editor.ts'
import { IconButton } from './Controls.tsx'

interface Props {
  tile: PhotoTile
  asset: PhotoAsset
  rect: TileRect
  selected: boolean
  cropping: boolean
  top: number
  left: number
  scale: number
  label?: string
}
export const CanvasTile = memo(function CanvasTile({ tile, asset, rect, top, left, scale, label, selected, cropping }: Props) {
  const { edit, select } = useEditor.getState()
  const { id, crop } = tile
  const { setNodeRef, attributes, listeners, isDragging } = useSortable({
    id, disabled: cropping, data: { type: 'tile', tileId: id, assetId: tile.assetId },
  })
  const surface = useRef<HTMLDivElement>(null)
  const [sizing, setSizing] = useState(false)
  const gesture = useGesture()
  const wheel = useWheelGesture()
  const draw = computeImageDrawRect(rect.width, rect.height, asset.naturalWidth, asset.naturalHeight, crop)
  const set = (patch: Partial<PhotoTile>) => edit(d => changeTile(d, id, patch))
  const zoom = useRef(crop.scale)
  zoom.current = crop.scale
  const wheelStart = useRef(wheel.start)
  wheelStart.current = wheel.start

  useEffect(() => {
    if (!cropping) { wheel.finish(); return }
    const target = surface.current!
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const dy = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 200 : 1)
      const scale = clamp(Math.round((zoom.current - dy * 0.0015) * 100) / 100, 1, 3)
      if (scale === zoom.current) return
      wheelStart.current()
      zoom.current = scale
      edit(d => changeTile(d, id, { crop: { ...crop, scale } }))
    }
    target.addEventListener('wheel', onWheel, { passive: false })
    return () => target.removeEventListener('wheel', onWheel)
  }, [cropping, crop, edit, id])

  function adjustHeight(delta: number) {
    const height = resizeFrameHeight(rect.width, rect.height, delta)
    set(height === rect.height
      ? { aspectMode: tile.aspectMode, customAspectRatio: tile.customAspectRatio }
      : { aspectMode: 'custom', customAspectRatio: rect.width / height })
  }

  function resize(e: PointerEvent) {
    if (e.button !== 0) return
    select(id)
    setSizing(true)
    gesture(e, {
      move: (_, delta) => adjustHeight(delta),
      finish: () => setSizing(false),
    })
  }

  function startPan(e: PointerEvent) {
    wheel.finish()
    gesture(e, { move: (dx, dy) => set({ crop: panCrop(crop, draw, dx, dy) }) })
  }

  const badge = isCropped(tile, asset)
  const detail = selected && (cropping || Math.max(draw.drawW, draw.drawH) * window.devicePixelRatio > 1200)
  const preview = usePhotoPreview(asset, detail, draw.imageWidth / scale, tile)
  const tight = rect.width < 156 || rect.height < 92
  return <div className={'tile ' + (selected ? 'selected ' : '') + (cropping ? 'cropping ' : '') +
    (isDragging ? 'dragging ' : '') + (sizing ? 'sizing ' : '') + (tight ? 'tight' : '')}
    ref={setNodeRef} data-tile={id} style={{ top, left, width: rect.width, height: rect.height }}>
    <div className="tile-surface" style={{ borderRadius: rect.radius }} {...attributes}
      {...listeners} ref={surface} aria-label={asset.name + '，双击编辑构图'} aria-roledescription="可排序图片"
      onPointerDown={e => cropping ? startPan(e) : listeners?.onPointerDown?.(e)}
      onClick={e => { e.stopPropagation(); if (!cropping) select(id) }}
      onDoubleClick={e => { e.stopPropagation(); select(id, true) }}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); select(id, !cropping) }
      }}
      onKeyUp={e => {
        if (e.key === ' ') { e.preventDefault(); select(id, !cropping) }
      }}>
      <img draggable={false} alt={asset.name} src={preview} style={{
        position: 'absolute', width: draw.imageWidth, height: draw.imageHeight,
        left: draw.centerX - draw.imageWidth / 2, top: draw.centerY - draw.imageHeight / 2,
        transform: 'rotate(' + crop.rotation + 'deg)',
      }}/>
      {cropping && <div className="thirds" aria-hidden="true"><i/><i/><i/><i/></div>}
    </div>
    {!!tile.insets?.length && <InsetLayers tile={tile} rect={rect} draw={draw} scale={scale}
      selected={selected} cropping={cropping}/>}
    {label && <PanelNumber tile={tile} rect={rect} scale={scale} text={label} cropping={cropping}/>}
    {!cropping && <>
      <div className="tile-actions" onDoubleClick={e => e.stopPropagation()}>
        <IconButton label="顺时针旋转 90°" onClick={() => set({ crop: rotateCrop(crop) })}><RotateCw/></IconButton>
        <IconButton label="恢复原图比例" onClick={() => set(originalAspect)}><Proportions/></IconButton>
        <IconButton label="裁切构图" onClick={() => select(id, true)}><Crop/></IconButton>
        <IconButton label="移除图块" onClick={() => edit(d => removeTile(d, id))}><X/></IconButton>
      </div>
      <button className="height-handle" aria-label="调整图片高度" title="拖动调整图框高度，双击恢复原图比例"
        onPointerDown={resize} onDoubleClick={e => { e.stopPropagation(); set(originalAspect) }}
        onKeyDown={e => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          adjustHeight(e.key === 'ArrowUp' ? -4 : 4)
        }}><span/></button>
      {sizing ? <span className="aspect-tag">{aspectLabel(rect.width / rect.height)}</span>
        : badge && <span className="cropped-marker" title="已裁切，导出前请核对图例" aria-label="已裁切"><Crop/></span>}
    </>}
  </div>
})
