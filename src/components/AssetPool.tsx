import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import {
  Check, CirclePlus, FolderOpen, FolderInput, ImagePlus, Images, PanelLeftClose, PanelLeftOpen,
  Plus, Save, Trash2, UploadCloud, X, Folders, ChevronDown,
} from 'lucide-react'
import type { PhotoAsset } from '../types/collage.ts'
import { assetCaption, assetDimensions, assetName, newTile } from '../types/collage.ts'
import { distribute, usage } from '../engine/document.ts'
import { useEditor } from '../state/editor.ts'
import { useSession } from '../storage/projectStore.ts'
import { IconButton } from './Controls.tsx'

function Asset({ asset, count, close }: { asset: PhotoAsset; count: number; close: () => void }) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: 'asset-' + asset.id, data: { type: 'asset', assetId: asset.id },
  })
  const { edit, select } = useEditor.getState()
  const rows = useEditor(s => !!s.doc.settings.rowCounts)
  function add() {
    const tile = newTile(asset.id)
    edit(doc => distribute(doc, useEditor.getState().assets, [tile]))
    select(tile.id)
    close()
  }
  const title = [asset.name, assetCaption(asset), assetDimensions(asset)].filter(Boolean).join(' · ')
  const name = assetName(asset)
  return <li className={'asset-entry' + (isDragging ? ' dragging' : '')}>
    <div className="asset-frame">
      <button className="asset-drag" ref={setNodeRef} {...attributes} {...listeners}
        aria-label={name + '，拖动或双击添加'} title={title}
        onDoubleClick={add} onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); add() }
        }}>
        <img src={asset.thumbUrl} alt={asset.name} draggable={false} loading="lazy" decoding="async"/>
      </button>
      {count > 0 && <span className="used-count" aria-label={'已使用 ' + count + ' 次'}>
        <Check size={11} strokeWidth={3}/>{count}
      </span>}
      {!count && <IconButton className="forget-asset" label={'移除素材 ' + name}
        onClick={() => edit(doc => ({ ...doc, poolAssetIds: doc.poolAssetIds.filter(id => id !== asset.id) }))}>
        <X/>
      </IconButton>}
      <IconButton className="quick-add" label={(rows ? '追加到行末 · ' : '追加到最短栏 · ') + name} onClick={add}><Plus/></IconButton>
    </div>
    <div className="asset-name" title={title}>{name}</div>
  </li>
}

interface Props {
  collapsed: boolean
  drawer: boolean
  toggle: () => void
  dismiss: () => void
  upload: () => void
  folder: () => void
  busy: boolean
  fileOver: boolean
  clear: () => void
  saveCopy: () => void
  openFile: () => void
  library: () => void
}
export function AssetPool({ collapsed, drawer, toggle, dismiss, upload, folder, busy, fileOver, clear, saveCopy, openFile, library }: Props) {
  const [unused, setUnused] = useState(false)
  const name = useSession(s => s.status === 'memory' || s.status === 'conflict' ? '临时工程' : s.library.current.name)
  const { doc, assets } = useEditor()
  const counts = usage(doc)
  const ids = doc.poolAssetIds.filter(id => !unused || !counts[id])
  return <aside className={'asset-pool side flex flex-col ' + (collapsed ? 'folded ' : '') + (drawer ? 'open' : '')}
    aria-label="素材池" data-pool="">
    <div className="fold-tools">
      <IconButton label="展开素材池" onClick={toggle}><PanelLeftOpen/></IconButton>
      <IconButton label="本机工程" onClick={library} disabled={busy}><Folders/></IconButton>
      <IconButton label="导入图片" onClick={upload} disabled={busy}><ImagePlus/></IconButton>
      <IconButton label="打开工程" onClick={openFile} disabled={busy}><FolderInput/></IconButton>
      <IconButton label="保存副本" onClick={saveCopy} disabled={busy}><Save/></IconButton>
    </div>
    <div className="pool-content flex min-h-0 flex-1 flex-col">
      <div className="side-heading flex items-center justify-between">
        <h2 className="flex items-center gap-2"><Images/>素材池<span className="asset-count">{doc.poolAssetIds.length}</span></h2>
        <IconButton label="收起素材池" onClick={toggle}><PanelLeftClose/></IconButton>
      </div>
      <button className="library-launch" disabled={busy} onClick={library} aria-label="本机工程"
        aria-haspopup="dialog" title={name + ' · 管理本机工程与样式模板'}>
        <Folders/><strong className="truncate">{name}</strong><span>本机工程</span><ChevronDown/>
      </button>
      <div className="pool-import">
        <button className={'upload-area ' + (fileOver ? 'file-over' : '')} disabled={busy} onClick={upload}>
          <UploadCloud className="upload-icon" strokeWidth={1.7}/>
          <span className="import-name">{busy ? '正在导入…' : '导入图片'}</span>
          <span className="subtle">PDF · SVG · TIFF · PNG · JPG</span>
          <span className="subtle">拖入图片或文件夹</span>
        </button>
        <div className="pool-extras flex items-center justify-between gap-1">
          <button className="link-btn" disabled={busy} onClick={folder}><FolderOpen/>选择文件夹</button>
          <span className="paste-tip">⌘ / Ctrl + V</span>
        </div>
      </div>
      <div className="pool-filter flex items-center justify-between">
        <span>仅看未使用</span>
        <button type="button" className="switch" role="switch" aria-checked={unused} aria-label="仅看未使用"
          onClick={() => setUnused(!unused)}><span/></button>
      </div>
      <div className="pool-scroll min-h-0 flex-1 overflow-y-auto">
        {ids.length ? <ul className="asset-grid grid grid-cols-2">
          {ids.map(id => <Asset key={id} asset={assets[id]} count={counts[id] || 0} close={dismiss}/>)}
        </ul> : <div className="pool-empty">
          {doc.poolAssetIds.length ? <>
            <Check/><span>所有素材均已使用</span>
            <button className="text-action" onClick={() => setUnused(false)}>查看全部素材</button>
          </> : <>
            <CirclePlus/><span>导入后，拖入画布</span>
            <span>{doc.settings.rowCounts ? '点击 + 追加到行末' : '点击 + 添加至最短栏'}</span>
          </>}
        </div>}
      </div>
      {doc.poolAssetIds.length > 0 && <div className="pool-bottom flex items-center justify-between">
        <span>{Object.keys(counts).length} / {doc.poolAssetIds.length} 已使用</span>
        <button className="link-btn" onClick={clear} disabled={busy}><Trash2/>清空工程</button>
      </div>}
      <div className="project-actions grid grid-cols-2 gap-2">
        <button className="btn small" onClick={openFile} disabled={busy} title="打开 .collageflow 文件"><FolderInput/>打开工程</button>
        <button className="btn small" onClick={saveCopy} disabled={busy} title="保存包含原图的工程文件"><Save/>保存副本</button>
      </div>
    </div>
  </aside>
}
