import { useState } from 'react'
import { ArrowLeftRight, Columns2, Rows2, Ungroup } from 'lucide-react'
import { modifyPair, ownerOf, splitCell, type SplitDirection } from '../engine/panels.ts'
import { useEditor } from '../state/editor.ts'
import type { PhotoTile } from '../types/collage.ts'
import type { AddToTile } from '../hooks/useImport.ts'
import { PhotoPicker } from './ReplacePhoto.tsx'
import { Slider } from './Controls.tsx'

export function SplitSettings({ tile, addToTile, busy }: {
  tile: PhotoTile; addToTile: AddToTile; busy: boolean
}) {
  const { doc, edit } = useEditor()
  const [choice, setChoice] = useState<SplitDirection>()
  const split = ownerOf(doc, tile.id)?.split
  const change = (value: Parameters<typeof modifyPair>[2]) => edit(d => modifyPair(d, tile.id, value))
  return <div className="split-settings">
    <div role="group" aria-label="拆分图格" className="grid grid-cols-2 gap-1.5">
      {(['vertical', 'horizontal'] as const).map(direction => <button className="btn small" key={direction}
        aria-pressed={split?.direction === direction} disabled={busy}
        onClick={() => split ? change(direction) : setChoice(direction)}>
        {direction === 'vertical' ? <><Rows2/>上下拆分</> : <><Columns2/>左右拆分</>}
      </button>)}
      {split && <>
        <button className="btn small" onClick={() => change('swap')}><ArrowLeftRight/>交换两图</button>
        <button className="btn small" onClick={() => change('separate')}><Ungroup/>解除拆分</button>
      </>}
    </div>
    {split && <div className="pair-controls">
      {split.direction === 'horizontal' &&
        <Slider name="左图占比" value={Math.round(split.share * 100)} min={15} max={85} unit="%" onChange={n => change(n / 100)}/>}
      <p className="setting-hint">{split.direction === 'vertical' ? '可分别拖动两张图的底边调高。' : '拖动两图间的分隔线调整占比。'}拖动任一图可整组移动。</p>
    </div>}
    {choice && <PhotoPicker title={choice === 'horizontal' ? '选择右侧图片' : '选择下方图片'}
      onClose={() => setChoice(undefined)} onPick={file => addToTile(tile, file, (d, id, a) => splitCell(d, id, a.id, choice))}>
      <p className="replace-explanation">两张图片各自保留比例，在同一格中{choice === 'horizontal' ? '左右并排' : '上下排列'}。可分别选中、编号和换图。</p>
    </PhotoPicker>}
  </div>
}
