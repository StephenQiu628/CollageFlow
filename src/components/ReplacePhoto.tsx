import { useRef, useState, type ReactNode } from 'react'
import { ImageUp, Replace, Search } from 'lucide-react'
import type { ReplaceImage } from '../hooks/useImport.ts'
import { useEditor } from '../state/editor.ts'
import { assetCaption, assetDimensions, assetName, type PhotoTile } from '../types/collage.ts'
import { acceptedSources } from '../storage/dropFiles.ts'
import { Dialog } from './Dialog.tsx'
import './replace.css'

interface PickerProps {
  title: string
  onClose: () => void
  onPick: (source: File | string) => Promise<boolean>
  excludeId?: string
  children?: ReactNode
}

export function PhotoPicker({ title, onClose, onPick, excludeId, children }: PickerProps) {
  const ids = useEditor(s => s.doc.poolAssetIds)
  const assets = useEditor(s => s.assets)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const choices = ids.filter(id => id !== excludeId && assets[id])
  const search = query.trim().toLowerCase()
  const results = choices.filter(id => assets[id].name.toLowerCase().includes(search))

  async function choose(source: File | string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (await onPick(source)) onClose()
      else setError(typeof source === 'string' ? '无法使用这张素材，请重新选择图块。'
        : '无法使用这张图片，请检查文件格式或本地存储空间。')
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setError(error instanceof Error && error.name === 'Error' ? error.message : '图片读取失败，请重新选择。')
    } finally {
      setBusy(false)
    }
  }

  return <Dialog title={title} close={onClose} busy={busy}>
    <fieldset className="photo-picker" disabled={busy}>
      {children}
      <input hidden type="file" accept={acceptedSources} ref={input} aria-label="选择本地图片"
        onChange={e => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (file) void choose(file)
        }}/>
      <button type="button" className="btn primary w-full" title="支持 PDF、TIFF、PNG、JPEG、WebP、SVG 等" onClick={() => input.current?.click()}>
        <ImageUp/>{busy ? '正在读取图片…' : '从电脑选择图片'}
      </button>
      {error && <p className="picker-error" role="alert">{error}</p>}
      <div className="picker-heading flex items-center justify-between">
        <h3>从素材池选择</h3>
        <span className="subtle">{results.length} 张</span>
      </div>
      {choices.length > 9 && <label className="picker-search flex items-center gap-2">
        <Search/><input type="search" className="flex-1" value={query} aria-label="搜索素材文件名"
          placeholder="搜索文件名" onChange={e => setQuery(e.currentTarget.value)}/>
      </label>}
      {results.length ? <div className="picker-grid">
        {results.map(id => {
          const asset = assets[id]
          return <button key={id} type="button" title={[asset.name, assetCaption(asset), assetDimensions(asset)].filter(Boolean).join(' · ')}
            aria-label={'选择素材 ' + assetName(asset)} onClick={() => void choose(id)}>
            <img src={asset.thumbUrl} alt="" draggable={false} loading="lazy" decoding="async"/>
            <span className="block truncate">{assetName(asset)}</span>
          </button>
        })}
      </div> : <p>{search ? '没有匹配的文件' : '素材池暂无其他图片'}</p>}
    </fieldset>
  </Dialog>
}

export function ReplacePhoto({ tile, replacePhoto, busy }: {
  tile: PhotoTile; replacePhoto: ReplaceImage; busy: boolean
}) {
  const [open, setOpen] = useState(false)
  const [full, setFull] = useState(false)
  const title = tile.insets?.length ? '替换主图' : '替换图片'
  return <>
    <button className="btn small w-full replace-photo" aria-haspopup="dialog"
      disabled={busy} onClick={() => { setFull(false); setOpen(true) }}>
      <Replace/>{title}
    </button>
    {open && <PhotoPicker title={title} onClose={() => setOpen(false)} excludeId={tile.assetId}
      onPick={source => replacePhoto(tile, source, full)}>
      <div role="group" aria-label="替换方式" className="grid grid-cols-2 gap-2">
        <button className="btn small" aria-pressed={!full} onClick={() => setFull(false)}>保留原排版</button>
        <button className="btn small" aria-pressed={full} onClick={() => setFull(true)}>完整显示新图</button>
      </div>
      <p className="replace-explanation">{full
        ? '保留旋转，重置缩放和平移。图框高度会随新图比例调整。'
        : '保留图框、缩放、平移和旋转。新图可能被裁切，请核对图例和坐标轴。'}
        {!!tile.insets?.length && '小图会保留，请重新核对取景。'}
        {tile.annotations?.some(m => m.calibration) && '将移除旧标尺，换图后请重新标定。'}
        {tile.annotations?.some(m => !m.calibration) && '将保留 ' +
          tile.annotations.filter(m => !m.calibration).length + ' 处标注，换图后请复查指向。'}
        {tile.svgAdjust && '原图的 SVG 文字微调会重置。'}</p>
    </PhotoPicker>}
  </>
}
