import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { PictureInPicture2, ScanSearch, Trash2 } from 'lucide-react'
import {
  insetGeometry, insetSizeRange, insetStroke, moveInset, moveSource, newInset, resizeInset,
  type InsetBox, type InsetGeometry,
} from '../engine/insets.ts'
import type { DrawRect } from '../engine/cropMath.ts'
import { changeTile, findTile } from '../engine/document.ts'
import { findInsetSpace } from '../engine/insetProof.ts'
import { effectiveRatio, type TileRect } from '../engine/layout.ts'
import { usePhotoPreview } from '../hooks/useDetailPreview.ts'
import { useGesture } from '../hooks/useGestures.ts'
import type { AddToTile, ReviseSource } from '../hooks/useImport.ts'
import { useEditor } from '../state/editor.ts'
import { assetName, type CollageDocument, type Inset, type PhotoTile } from '../types/collage.ts'
import { IconButton, Slider } from './Controls.tsx'
import { PhotoPicker } from './ReplacePhoto.tsx'
import './insets.css'

function update(tileId: string, id: string, patch: Partial<Inset> | null) {
  useEditor.getState().edit(doc => {
    const items = findTile(doc, tileId)?.insets
    const current = items?.find(i => i.id === id)
    if (!items || !current) return doc
    if (patch && Object.entries(patch).every(([k, v]) => current[k as keyof Inset] === v)) return doc
    const insets = patch ? items.map(i => i === current ? { ...i, ...patch } : i) : items.filter(i => i !== current)
    return changeTile(doc, tileId, { insets: insets.length ? insets : undefined })
  })
}

function append(doc: CollageDocument, tileId: string, id: string, assetId?: string) {
  const tile = findTile(doc, tileId)
  if (!tile) return doc
  const items = tile.insets ?? []
  return changeTile(doc, tileId, { insets: [...items, newInset(items.length, id, assetId, items)] })
}

const placement = (r: InsetBox) => ({ left: r.x, top: r.y, width: r.width, height: r.height })

interface LayerProps {
  tile: PhotoTile
  rect: TileRect
  draw: DrawRect
  scale: number
  selected: boolean
  cropping: boolean
}

export function InsetLayers({ tile, rect, draw, scale, selected, cropping }: LayerProps) {
  const assets = useEditor(s => s.assets)
  const current = useEditor(s => s.activeInset)
  if (!tile.insets?.length) return null
  const layers = insetGeometry(tile, rect, draw, assets, scale)
  return <div className="inset-layers" style={{ borderRadius: rect.radius }}>
    {layers.map((g, i) => <InsetLayer key={g.inset.id} tile={tile} rect={rect} g={g} index={i + 1}
      active={selected && !cropping && current === g.inset.id} cropping={cropping}/>)}
  </div>
}

type Motion = typeof moveInset | typeof moveSource | typeof resizeInset
function InsetLayer({ tile, rect, g, index, active, cropping }: {
  tile: PhotoTile; rect: TileRect; g: InsetGeometry; index: number; active: boolean; cropping: boolean
}) {
  const { inset, asset, box, draw, source, line, weight, guideWeight } = g
  const preview = usePhotoPreview(asset, active, g.displayWidth, tile, inset)
  const gesture = useGesture()
  const select = () => useEditor.getState().selectInset(tile.id, inset.id)
  const move = (fn: Motion, dx: number, dy: number) => update(tile.id, inset.id, fn(g, rect, dx, dy))
  function start(event: PointerEvent<HTMLButtonElement>, fn: Motion) {
    if (cropping || event.button !== 0 || !event.isPrimary) return
    event.currentTarget.focus({ preventScroll: true })
    select()
    gesture(event, { move: (dx, dy) => move(fn, dx, dy) })
  }
  function step(event: KeyboardEvent, fn: Motion) {
    if (event.altKey || !event.key.startsWith('Arrow')) return
    event.preventDefault()
    select()
    const n = event.shiftKey ? 10 : 1
    move(fn, event.key === 'ArrowLeft' ? -n : event.key === 'ArrowRight' ? n : 0,
      event.key === 'ArrowUp' ? -n : event.key === 'ArrowDown' ? n : 0)
  }
  return <>
    {source && guideWeight > 0 && <svg className="inset-lines" aria-hidden="true" fill="none"
      stroke={inset.stroke} strokeWidth={guideWeight}>
      <rect {...insetStroke(source, guideWeight)}/>
      {line && <line {...line}/>}
    </svg>}
    {source && !cropping && (active || guideWeight > 0) && <button type="button" style={placement(source)}
      className={'inset-source' + (active ? ' active' : '')} title="拖动取景框，选择放大位置"
      aria-label={'移动取景框 ' + index} onClick={select}
      onPointerDown={e => start(e, moveSource)} onKeyDown={e => step(e, moveSource)}/>}
    <button type="button" className="inset-photo" data-inset={inset.id} style={placement(box)}
      title="拖动小图，调整位置" aria-label={'移动小图 ' + index} aria-pressed={active}
      disabled={cropping} onClick={select} onPointerDown={e => start(e, moveInset)} onKeyDown={e => step(e, moveInset)}>
      <img alt="" draggable={false} src={preview} style={{
        width: draw.imageWidth, height: draw.imageHeight,
        left: draw.centerX - box.x - draw.imageWidth / 2, top: draw.centerY - box.y - draw.imageHeight / 2,
        transform: 'rotate(' + g.rotation + 'deg)',
      }}/>
    </button>
    {weight > 0 && <svg className="inset-lines" aria-hidden="true" fill="none"
      stroke={inset.stroke} strokeWidth={weight}>
      <rect {...insetStroke(box, weight)}/>
    </svg>}
    {active && <button type="button" className="inset-resize" title="拖动调整小图大小" aria-label="调整小图大小"
      style={{ left: box.x + box.width, top: box.y + box.height }}
      onPointerDown={e => start(e, resizeInset)} onKeyDown={e => step(e, resizeInset)}/>}
  </>
}

export function InsetSettings({ tile, addToTile, busy, reviseSource }: {
  tile: PhotoTile; addToTile: AddToTile; busy: boolean; reviseSource: ReviseSource
}) {
  const { activeInset, assets, edit, selectInset, doc } = useEditor()
  const [picker, setPicker] = useState<'insert' | 'replace'>()
  const [searching, setSearching] = useState(false)
  const [hint, setHint] = useState<{ target: Inset; text: string; offerShrink?: boolean }>()
  const items = tile.insets ?? []
  const item = items.find(i => i.id === activeInset)
  const source = item?.assetId && assets[item.assetId]
  const aspect = effectiveRatio(tile, assets[tile.assetId])
  const range = insetSizeRange(aspect, source ? source.naturalWidth / source.naturalHeight : aspect)
  const maxPercent = Math.floor(range.maximum * 100 + 1e-8)
  const change = (patch: Partial<Inset>) => { if (item) update(tile.id, item.id, patch) }
  function addRegion() {
    const id = crypto.randomUUID()
    edit(doc => append(doc, tile.id, id))
    selectInset(tile.id, id)
  }
  async function addPhoto(source: File | string) {
    if (picker === 'replace' && item?.assetId) {
      const ok = await addToTile(tile, source, (doc, tileId, asset) => {
        const list = findTile(doc, tileId)?.insets
        if (!list?.some(i => i.id === item.id) || asset.id === item.assetId) return doc
        return changeTile(doc, tileId, { insets: list.map(i => i.id !== item.id ? i :
          { ...i, assetId: asset.id, keepSvgText: undefined }) })
      })
      if (ok) selectInset(tile.id, item.id)
      return ok
    }
    const id = crypto.randomUUID()
    const ok = await addToTile(tile, source, (doc, tileId, asset) => append(doc, tileId, id, asset.id))
    if (ok) selectInset(tile.id, id)
    return ok
  }
  async function avoidContent(shrink = false) {
    if (!item || searching) return
    setSearching(true)
    try {
      const { x, y, size, clear } = await findInsetSpace(doc, assets, tile, item, shrink)
      const state = useEditor.getState()
      if (state.doc !== doc || state.activeInset !== item.id || state.initial) return
      change({ x, y, size })
      const target = findTile(useEditor.getState().doc, tile.id)?.insets?.find(i => i.id === item.id)
      if (target) setHint({ target, offerShrink: !clear && !shrink && size > 0.1,
        text: clear ? '已找到较空的位置，请核对图例和标尺。'
          : shrink ? '缩到最小仍会遮挡，已保留原尺寸和位置。' : '空白不足，已尽量避开内容。' })
    } catch {
      setHint({ target: item, text: '无法分析这张图，请手动拖动小图。' })
    } finally { setSearching(false) }
  }
  return <div className="inset-panel" role="group" aria-label="图内小图">
    <div className="grid grid-cols-2 gap-1.5">
      <button className="btn small" onClick={addRegion} disabled={busy} title="放大这张图的局部区域">
        <ScanSearch/>局部放大
      </button>
      <button className="btn small" onClick={() => setPicker('insert')} disabled={busy} aria-haspopup="dialog">
        <PictureInPicture2/>插入小图
      </button>
    </div>
    {picker && <PhotoPicker title={picker === 'insert' ? '插入小图' : '替换小图'}
      excludeId={picker === 'replace' ? item?.assetId : undefined}
      onClose={() => setPicker(undefined)} onPick={addPhoto}>
      {picker === 'replace' && <p className="replace-explanation">保留位置、倍率和边框。新图按原比例显示，请核对取景和遮挡。</p>}
    </PhotoPicker>}
    {items.length > 0 && <div className="inset-select">
      <select aria-label="选择小图" value={item?.id ?? ''}
        onChange={e => selectInset(tile.id, e.target.value || null)}>
        <option value="">选择小图（{items.length}）</option>
        {items.map((entry, index) => <option key={entry.id} value={entry.id}>
          {index + 1} · {entry.assetId ? assetName(assets[entry.assetId]) : '局部放大'}
        </option>)}
      </select>
      {item && <IconButton label="删除小图" onClick={() => update(tile.id, item.id, null)}><Trash2/></IconButton>}
    </div>}
    {item && <div key={item.id} className="inset-edit">
      {source && (source.tiff || (source.pdf && source.pdf.count > 1)) &&
        <button className="btn small w-full" disabled={busy || searching} onClick={() => reviseSource(tile, item)}>
          {source.tiff ? '调整小图 TIFF 显示' : '更换小图 PDF 页面'}
        </button>}
      <div className="inset-actions">
        <button className="btn small" onClick={() => avoidContent()} disabled={busy || searching}
          title="保留尺寸，尽量避开文字、数据线、取景框和其他小图">{searching ? '正在查找…' : '寻找空白'}</button>
        {item.assetId && <button className="btn small" onClick={() => setPicker('replace')}
          disabled={busy} aria-haspopup="dialog">替换小图</button>}
      </div>
      {hint?.target === item && <p role="status" className="subtle">{hint.text}
        {hint.offerShrink && <button className="text-action" onClick={() => avoidContent(true)}
          disabled={busy || searching}>缩小再找</button>}
      </p>}
      <Slider name={range.axis === 'height' ? '小图高度' : '小图宽度'} min={10} max={maxPercent} unit="%"
        value={Math.min(maxPercent, Math.round(item.size * 100))}
        onChange={v => change({ size: v / 100 })}/>
      <Slider name="放大倍率" min={1} max={12} step={0.1} unit="×" value={Number(item.zoom.toFixed(1))}
        onChange={v => change({ zoom: Number(v.toFixed(1)) })}/>
      {doc.settings.svgText?.enabled && !!assets[item.assetId ?? tile.assetId]?.svg?.texts &&
        (item.assetId || !tile.keepSvgText) && <label className="inset-text-option">
          <input type="checkbox" checked={!!item.keepSvgText} onChange={e => change({ keepSvgText: e.target.checked })}/>
          {item.assetId ? '小图保留原字号和字体' : '文字随图放大'}
        </label>}
      <Slider name="小图横向" min={0} max={100} unit="%" value={Math.round(item.x * 100)}
        onChange={v => change({ x: v / 100 })}/>
      <Slider name="小图纵向" min={0} max={100} unit="%" value={Math.round(item.y * 100)}
        onChange={v => change({ y: v / 100 })}/>
      {(!item.assetId || item.zoom > 1) && <>
        <Slider name="取景横向" min={0} max={100} unit="%" value={Math.round(item.focusX * 100)}
          onChange={v => change({ focusX: v / 100 })}/>
        <Slider name="取景纵向" min={0} max={100} unit="%" value={Math.round(item.focusY * 100)}
          onChange={v => change({ focusY: v / 100 })}/>
      </>}
      <Slider name="边框粗细" min={0} max={8} step={0.25} value={item.weight}
        onChange={v => change({ weight: v })}/>
      <div className="inset-decoration">
        <label>边框颜色<input type="color" aria-label="小图边框颜色" value={item.stroke}
          onChange={e => change({ stroke: e.target.value })}/></label>
        {!item.assetId && <label><input type="checkbox" checked={item.guide}
          onChange={e => change({ guide: e.target.checked })}/>取景框和引线</label>}
      </div>
      <p className="subtle">{item.assetId
        ? '原比例显示，放大后可调整取景位置。'
        : '拖动虚线框取景，拖动小图避开坐标轴。右下角手柄可调整大小。'}</p>
    </div>}
  </div>
}
