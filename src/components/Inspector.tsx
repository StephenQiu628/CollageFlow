import {
  BookOpenCheck, Check, Columns3, Crop, Grid2X2, Image, LayoutTemplate, Pipette, RotateCcw,
  RotateCw, Rows3, SlidersHorizontal, Trash2, X,
} from 'lucide-react'
import { changeSettings, changeTile, findTile, originalAspect, removeTile, resetCrop } from '../engine/document.ts'
import { isCropped } from '../engine/layout.ts'
import { rotateCrop } from '../engine/cropMath.ts'
import { useEditor } from '../state/editor.ts'
import { assetCaption, assetDimensions, defaultSettings, type PhotoTile, type Settings } from '../types/collage.ts'
import { IconButton, Slider } from './Controls.tsx'
import { useLayoutEffect, useRef } from 'react'
import { arrangeGrid } from '../engine/grid.ts'
import { arrangeRows } from '../engine/rows.ts'
import { RowSettings } from './RowSettings.tsx'
import { paperPreset } from '../engine/paperPreset.ts'
import { journalById } from '../engine/journals.ts'
import { marks } from '../engine/annotations.ts'
import { AnnotationSettings } from './AnnotationSettings.tsx'
import { NumberSettings, SvgSettings, WidthControl } from './PaperSettings.tsx'
import { ReplacePhoto } from './ReplacePhoto.tsx'
import { InsetSettings } from './Insets.tsx'
import { SplitSettings } from './SplitSettings.tsx'
import type { AddToTile, ReplaceImage, ReviseSource } from '../hooks/useImport.ts'
import './paper.css'

const backgrounds = [
  ['纯白', '#ffffff'], ['米白', '#faf7ef'], ['浅灰', '#edf0f4'], ['纯黑', '#000000'],
]
const presets = [['原图', 0], ['1:1', 1], ['3:4', 3/4], ['4:3', 4/3], ['4:5', 4/5], ['16:9', 16/9]] as const

interface PhotoTools {
  busy: boolean; replacePhoto: ReplaceImage; addToTile: AddToTile; reviseSource: ReviseSource
}

function TileSettings({ tile, replacePhoto, addToTile, busy, reviseSource }: { tile: PhotoTile } & PhotoTools) {
  const { edit, select, assets, cropping } = useEditor()
  const asset = assets[tile.assetId]
  const set = (patch: Partial<PhotoTile>) => edit(doc => changeTile(doc, tile.id, patch))
  return <section className="tile-settings">
    <div className="side-heading flex items-center justify-between">
      <h2 className="flex items-center gap-2"><Image/>图块设置</h2>
      <IconButton label="取消选择" onClick={() => select(null)}><X/></IconButton>
    </div>
    <div className="inspector-body">
      <div className="asset-info flex items-center gap-2.5">
        <img src={asset.thumbUrl} alt="" draggable={false}/>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium" title={asset.name}>{asset.name}</p>
          <p className="subtle text-xs">{assetDimensions(asset)}</p>
          {(asset.pdf || asset.tiff) && <p className="subtle text-xs">{assetCaption(asset)}
            {asset.tiff && ' · ' + asset.tiff.black + '–' + asset.tiff.white}</p>}
        </div>
      </div>
      {(asset.tiff || (asset.pdf && asset.pdf.count > 1)) &&
        <button className="btn small w-full mb-2" disabled={busy} onClick={() => reviseSource(tile)}>
          <SlidersHorizontal/>{asset.tiff ? '调整 TIFF 显示' : '更换 PDF 页面'}
        </button>}
      <ReplacePhoto tile={tile} replacePhoto={replacePhoto} busy={busy}/>
      {!!tile.annotations?.length && <p className="setting-hint mt-2">
        {tile.annotations.length} 处标注随图框移动。旋转或裁切后请复查指向。
        {tile.annotations.some(m => m.calibration) && '换图后需重新标定。'}
      </p>}
      <SplitSettings tile={tile} addToTile={addToTile} busy={busy}/>
      <InsetSettings tile={tile} addToTile={addToTile} busy={busy} reviseSource={reviseSource}/>
      <div className="flex items-center justify-between">
        <span>图框比例</span>
        {isCropped(tile, asset) && <span className="crop-note">已裁切</span>}
      </div>
      <div className="ratio-options grid grid-cols-3 gap-1.5">
        {presets.map(([text, ratio]) => <button key={text} className="btn small"
          aria-pressed={ratio === 0 ? tile.aspectMode === 'original'
            : tile.aspectMode === 'custom' && Math.abs(tile.customAspectRatio! - ratio) < 1e-7}
          onClick={() => set(ratio ? { aspectMode: 'custom', customAspectRatio: ratio } : originalAspect)}>
          {text}
        </button>)}
      </div>
      <Slider name="图像缩放" min={100} max={300} value={Math.round(tile.crop.scale * 100)} unit="%"
        onChange={v => set({ crop: { ...tile.crop, scale: v / 100 } })}/>
      <div className="tile-buttons grid grid-cols-2 gap-1.5">
        <button className="btn small" onClick={() => set({ crop: rotateCrop(tile.crop) })}><RotateCw/>旋转 90°</button>
        <button className="btn small" aria-pressed={!!cropping} onClick={() => select(tile.id, !cropping)}>
          <Crop/>{cropping ? '完成构图' : '裁切构图'}
        </button>
        <button className="btn small" onClick={() => set(resetCrop)}><RotateCcw/>重置裁切</button>
        <button className="btn small danger-text" onClick={() => edit(doc => removeTile(doc, tile.id))}>
          <Trash2/>删除图块
        </button>
      </div>
    </div>
  </section>
}

function CanvasSettings({ busy, onJournal }: { busy: boolean; onJournal: () => void }) {
  const { doc, edit } = useEditor()
  const { gap, padding, borderRadius, backgroundColor } = doc.settings
  const set = (patch: Partial<Settings>) => edit(d => changeSettings(d, patch))
  const grid = !!doc.settings.grid
  const rows = doc.settings.rowCounts
  const empty = !doc.columns.some(c => c.tiles.length)
  return <>
    <section>
      <div className="side-heading flex items-center justify-between">
        <h2 className="flex items-center gap-2"><SlidersHorizontal/>画布设置</h2>
        <div className="flex items-center">
          <IconButton label="重置画布设置" onClick={() => set({
            gap: defaultSettings.gap, padding: defaultSettings.padding, borderRadius: defaultSettings.borderRadius,
            backgroundColor: defaultSettings.backgroundColor,
          })}><RotateCcw/></IconButton>
        </div>
      </div>
      <div className="inspector-body canvas-settings">
        <div className="layout-choice grid grid-cols-2 gap-1.5">
          <button className="btn small" aria-pressed={!grid} onClick={() => { if (grid) set({ grid: false, rowCounts: undefined }) }}>
            <Columns3/>自由分栏</button>
          <button className="btn small" aria-pressed={grid && !rows} title="等宽排成多行，保留原图比例"
            onClick={() => edit(d => arrangeGrid(d))}><Grid2X2/>网格对齐</button>
          <button className="btn small row-choice" aria-pressed={!!rows} title="自定每行图数，按比例铺满版宽"
            onClick={() => edit(d => arrangeRows(d, rows ?? [d.columns.length]))}><Rows3/>按行等高</button>
        </div>
        {rows && <RowSettings key={rows.join()} />}
        {grid && !rows && <div className="grid-hint setting-hint">保留各图比例，按行对齐。
          <button className="text-action" onClick={() => edit(d => arrangeGrid(d))}>补齐空位</button>
        </div>}
        <Slider name="间距" min={0} max={64} value={gap} onChange={gap => set({ gap })}/>
        <Slider name="外边距" min={0} max={100} value={padding} onChange={padding => set({ padding })}/>
        <Slider name="圆角" min={0} max={48} value={borderRadius} onChange={borderRadius => set({ borderRadius })}/>
        <div className="flex items-center justify-between"><span>背景色</span>
          <span className="color-code">{backgroundColor.toUpperCase()}</span>
        </div>
        <div className="swatches flex items-center justify-between">
          {backgrounds.map(([name, color]) => <button key={name} className="swatch" aria-label={name} title={name}
            style={{ background: color }} aria-pressed={color === backgroundColor}
            onClick={() => set({ backgroundColor: color })}>
            {color === backgroundColor && <Check color={color === '#000000' ? 'white' : 'var(--blue)'}/>}
          </button>)}
          <label className="custom-color" title="自定义背景色">
            <Pipette/><input type="color" aria-label="自定义背景色" value={backgroundColor}
              onChange={e => set({ backgroundColor: e.target.value })} />
          </label>
        </div>
      </div>
    </section>
    <section>
      <div className="side-heading flex items-center justify-between">
        <h2>论文排版</h2>
        <button className="link-btn" onClick={() => set({ backgroundColor: '#ffffff', borderRadius: 0 })}>
          白底直角
        </button>
      </div>
      <div className="inspector-body">
        <WidthControl/>
        <button className="btn small w-full journal-entry" disabled={busy || !doc.poolAssetIds.length}
          aria-haspopup="dialog" onClick={onJournal}><BookOpenCheck/>期刊排版与评分</button>
        {doc.settings.journal && <p className="setting-hint mt-1 truncate" title={journalById(doc.settings.journal.id).name}>
          目标 · {journalById(doc.settings.journal.id).name}
        </p>}
        <button className="btn small w-full mt-2 paper-preset" disabled={busy || !doc.poolAssetIds.length}
          onClick={() => edit(paperPreset)}><LayoutTemplate/>一键论文排版</button>
        <p className="setting-hint mt-2">{rows ? '保留每行图数' : empty ? '导入后按素材顺序排成网格' : '将画布上的图片对齐为网格'}，应用白底直角和图外编号。</p>
        <p className="setting-hint mt-2">选中图片可拆分图格、插入小图或替换原图。按住 Option / Alt 再拖动可互换图块，拆分图整组移动。</p>
      </div>
    </section>
  </>
}

export function Inspector({ drawer, dismiss, onJournal, ...tools }: {
  drawer: boolean; dismiss: () => void; onJournal: () => void
} & PhotoTools) {
  const { doc, selected, tab, setTab } = useEditor()
  const tile = findTile(doc, selected)
  const container = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (container.current) container.current.scrollTop = 0
  }, [tab, selected])
  return <aside ref={container} className={'inspector side overflow-y-auto ' + (drawer ? 'open' : '')}
    aria-label="属性面板" data-inspector="">
    <div className="inspector-tabs" role="group" aria-label="属性分类">
      {([['layout', '排版', false], ['labels', '子图编号', doc.settings.labels?.enabled],
        ['svg', 'SVG 文字', doc.settings.svgText?.enabled],
        ['annotations', '标注', !!marks(doc).length]] as const).map(([id, text, enabled]) =>
        <button key={id} aria-pressed={tab === id} className={enabled ? 'enabled' : ''}
          onClick={() => setTab(id)}>{text}</button>)}
      <IconButton label="关闭属性面板" className="mobile-toggle right-toggle" onClick={dismiss}><X/></IconButton>
    </div>
    {tab === 'annotations' ? <AnnotationSettings dismiss={dismiss}/> :
      tab === 'labels' ? <NumberSettings tile={tile}/> : tab === 'svg' ? <SvgSettings tile={tile}/> : <>
      {tile && <TileSettings key={tile.id} tile={tile} {...tools}/>}
      <CanvasSettings busy={tools.busy} onJournal={onJournal}/>
    </>}
  </aside>
}
