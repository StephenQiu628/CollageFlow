import { useMemo, useState } from 'react'
import { Bold, CaseSensitive, Check, CircleAlert, Italic, RotateCcw, Ruler, Type } from 'lucide-react'
import type { PanelLabels, PhotoTile, SvgText, Typeface } from '../types/collage.ts'
import { useEditor } from '../state/editor.ts'
import { changeSettings, changeTile } from '../engine/document.ts'
import { defaultLabels, formatLabel, labelMap, sequence } from '../engine/labels.ts'
import { defaultSvgText } from '../engine/svgText.ts'
import { marks, placeMarks, typesetNotes } from '../engine/annotations.ts'
import { computeLayout } from '../engine/layout.ts'
import { resetSvgExceptions, svgExceptions } from '../engine/typography.ts'
import { DEFAULT_PRINT } from '../engine/print.ts'
import { IconButton, Slider } from './Controls.tsx'
import { SvgAdjustDialog } from './SvgAdjustDialog.tsx'
import { useSvgReview } from '../hooks/useSvgReview.ts'

const fontNames: Typeface[] = ['Arial', 'Times New Roman', 'Helvetica']
const seriesOptions = ['lower', 'upper', 'number', 'roman', 'roman-upper'] as const
const wrappers = ['none', 'round', 'square', 'dot', 'right'] as const
const corners = [['tl', '左上'], ['tr', '右上'], ['bl', '左下'], ['br', '右下']] as const

function Toggle({ value, set, label }: { value: boolean; set: (v: boolean) => void; label: string }) {
  return <button type="button" className="switch" aria-label={label} title={label} aria-pressed={value}
    onClick={() => set(!value)}><span/></button>
}

function Field({ name, value, commit, placeholder, maxLength = 16, decimal }: {
  name: string; value: string; commit: (value: string) => void; placeholder?: string
  maxLength?: number; decimal?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return <input className="paper-field" aria-label={name} placeholder={placeholder}
    inputMode={decimal ? 'decimal' : 'text'} value={draft ?? value} maxLength={maxLength}
    onFocus={e => e.target.select()} onChange={e => setDraft(e.currentTarget.value)}
    onBlur={() => { if (draft !== null) commit(draft.trim()); setDraft(null) }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Enter') e.currentTarget.blur()
      if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) }
    }}/>
}

export function WidthControl() {
  const { doc: { settings }, edit } = useEditor()
  const print = settings.print ?? DEFAULT_PRINT
  const [invalid, setInvalid] = useState(false)
  const update = (value: string) => {
    const widthMm = Number(value)
    if (!Number.isFinite(widthMm) || widthMm < 10 || widthMm > 1000) { setInvalid(true); return }
    setInvalid(false)
    if (widthMm === settings.print?.widthMm && settings.exportMode !== 'pixels') return
    edit(d => changeSettings(d, { print: { ...print, widthMm }, exportMode: 'print' }))
  }
  return <div className="print-basis">
    <div className="flex items-center justify-between">
      <span className="inline-flex gap-1.5 items-center"><Ruler/>成图版宽</span>
      <label className="basis-field"><Field decimal name="成图版宽" value={String(print.widthMm)} commit={update}/>mm</label>
    </div>
    <div className="basis-presets grid grid-cols-3 gap-1.5">
      {[85, 90, 180].map(v => <button key={v} type="button" aria-label={'设为 ' + v + ' mm'}
        className="btn small" aria-pressed={v === print.widthMm} onClick={() => update(String(v))}>{v} mm</button>)}
    </div>
    {invalid && <p className="setting-hint warn" role="alert">请填写 10 到 1000 mm 之间的版宽。</p>}
  </div>
}

function fontSelect(value: Typeface | 'original', name: string, update: (v: string) => void, allowOriginal = false) {
  return <select className="paper-field" value={value} aria-label={name} onChange={e => update(e.target.value)}>
    {allowOriginal && <option value="original">保留原字体</option>}
    {fontNames.map(f => <option key={f} value={f}>{f}</option>)}
  </select>
}

function SingleNumber({ tile, number }: { tile: PhotoTile; number?: string }) {
  const { edit } = useEditor()
  const label = tile.label
  const update = (patch: NonNullable<PhotoTile['label']>) =>
    edit(d => changeTile(d, tile.id, { label: { ...label, ...patch } }))
  return <div className="individual-number">
    <div className="flex justify-between items-center gap-2">
      <span>当前图</span>
      {!label?.hidden && <Field name="本图编号" value={label?.text ?? ''} placeholder={number} maxLength={24}
        commit={text => { if (text !== (label?.text ?? '')) update({ text: text || undefined }) }}/>}
      <button className="link-btn" onClick={() => update({ hidden: !label?.hidden })}>
        {label?.hidden ? '显示本图编号' : '跳过此图'}</button>
    </div>
    {!label?.hidden && <div className="flex justify-between items-center gap-2">
      <span className="subtle">{label?.text ? '自定文字' : '留空自动编号'}</span>
      {(label?.position || label?.text) && <button className="link-btn"
        onClick={() => edit(d => changeTile(d, tile.id, { label: undefined }))}><RotateCcw/>恢复自动</button>}
    </div>}
  </div>
}

export function NumberSettings({ tile }: { tile?: PhotoTile }) {
  const { doc, edit } = useEditor()
  const settings = doc.settings
  const l = settings.labels ?? defaultLabels
  const labels = labelMap(doc)
  const [startError, setStartError] = useState(false)
  const duplicate = new Set(Object.values(labels)).size < Object.keys(labels).length
  const set = (patch: Partial<PanelLabels>) => edit(d => changeSettings(d, {
    labels: { ...l, enabled: true, ...patch },
    print: settings.print ?? { ...DEFAULT_PRINT },
  }))
  const example = (idx: number) => formatLabel(l.start + idx, l.series, l.wrapper)
  const updateStart = (v: string) => {
    const alpha = ['lower', 'upper'].includes(l.series) && /^[a-z]{1,3}$/i.test(v)
    const n = alpha ? Array.from(v.toLowerCase()).reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 96, 0)
      : l.series.startsWith('roman') && /^[ivxlcdm]+$/i.test(v)
        ? Array.from({ length: 3999 }, (_, i) => i + 1).find(i => sequence(i, 'roman') === v.toLowerCase()) : Number(v)
    if (n && Number.isInteger(n) && n <= 3999 && n > 0) {
      setStartError(false)
      if (n !== l.start || !l.enabled) set({ start: n })
    } else setStartError(true)
  }
  return <>
    <section className="number-options">
      <div className="side-heading flex items-center justify-between">
        <h2 className="flex items-center gap-2"><CaseSensitive/>自动编号</h2>
        <Toggle label="自动编号" value={l.enabled} set={enabled => set({ enabled })}/>
      </div>
      <div className="inspector-body">
        <button className="sample-numbers" aria-label="应用当前编号样式" title="应用当前编号样式"
          style={{ fontFamily: l.font, fontWeight: l.bold ? 700 : 400, fontStyle: l.italic ? 'italic' : 'normal',
            color: l.color, backgroundColor: l.backing === 'none' ? settings.backgroundColor : l.backing }}
          onClick={() => { if (!l.enabled) set({}) }}>
          {[0, 1, 2, 3].map(i => <span key={i}>{example(i)}</span>)}
        </button>
        {!l.enabled && <p className="setting-hint">点击上方示例或选择样式，即可给全图编号。</p>}
        {l.enabled && tile && <SingleNumber key={tile.id} tile={tile} number={labels[tile.id]}/>}
        {duplicate && <p className="setting-hint warn">有重复编号，请核对手动设置的文字。</p>}
        <div className="paper-options grid grid-cols-5 gap-1.5" role="group" aria-label="编号类型" style={{ fontFamily: l.font }}>
          {seriesOptions.map(s => <button className="btn small" key={s} aria-pressed={l.series === s}
            onClick={() => { setStartError(false); set({ series: s }) }}>{[1, 2].map(n => sequence(n, s)).join(' ')}</button>)}
        </div>
        <div className="paper-options grid grid-cols-5 gap-1.5" role="group" aria-label="编号格式" style={{ fontFamily: l.font }}>
          {wrappers.map(w => <button className="btn small" key={w} aria-pressed={l.wrapper === w}
            onClick={() => set({ wrapper: w })}>{formatLabel(1, l.series, w)}</button>)}
        </div>
        <div className="sequence-controls flex items-center gap-2">
          <select className="paper-field" value={l.order} aria-label="编号顺序"
            onChange={e => set({ order: e.target.value as PanelLabels['order'] })}>
            <option value="row">按行编号</option>
            <option value="column">按栏编号</option>
          </select>
          <span>从</span>
          <Field name="起始编号" value={sequence(l.start, l.series)} commit={updateStart}/>
          <span>开始</span>
        </div>
        {startError && <p className="setting-hint warn" role="alert">请按当前类型填写起始编号，或输入 1 到 3999 的整数。</p>}
        <div className="font-controls flex items-center gap-1.5">
          {fontSelect(l.font, '编号字体', v => set({ font: v as Typeface }))}
          <IconButton label="编号加粗" aria-pressed={l.bold} onClick={() => set({ bold: !l.bold })}><Bold/></IconButton>
          <IconButton label="编号斜体" aria-pressed={l.italic} onClick={() => set({ italic: !l.italic })}><Italic/></IconButton>
        </div>
        <Slider name="编号字号" unit="pt" min={3} max={36} step={0.1} value={l.sizePt} onChange={sizePt => set({ sizePt })}/>
        <div className="number-color flex items-center justify-between">
          <label>字色<input aria-label="编号字色" type="color" value={l.color} onChange={e => set({ color: e.target.value })}/></label>
          <select aria-label="编号底色" className="paper-field" value={l.backing} onChange={e => {
            const backing = e.target.value as PanelLabels['backing']
            set({ backing, color: backing === 'black' ? '#ffffff' : '#000000' })
          }}>
            <option value="none">透明底</option><option value="white">白底黑字</option><option value="black">黑底白字</option>
          </select>
        </div>
        <div className="paper-options grid grid-cols-2 gap-1.5">
          <button className="btn small" aria-pressed={l.outside} onClick={() => set({ outside: true })}>图外留白</button>
          <button className="btn small" aria-pressed={!l.outside} onClick={() => set({ outside: false })}>放在图内</button>
        </div>
        <div className={'paper-options grid gap-1.5 ' + (l.outside ? 'grid-cols-2' : 'grid-cols-4')}>
          {corners.slice(0, l.outside ? 2 : 4).map(([corner, title]) => <button key={corner}
            className="btn small" aria-pressed={l.outside ? corner[1] === l.corner[1] : corner === l.corner}
            onClick={() => set({ corner })}>{title}</button>)}
        </div>
        <Slider name="编号边距" min={0} max={64} value={l.inset} onChange={inset => set({ inset })}/>
        <p className="setting-hint">{l.outside ? '每张图上方留出一行，编号可左右拖动。' : '拖动编号可避开图例。'}双击可恢复位置。</p>
        <button className="link-btn reset-style" onClick={() => { setStartError(false); set({ ...defaultLabels, enabled: l.enabled }) }}>
          <RotateCcw/>重置整组样式</button>
      </div>
    </section>
    <section><div className="inspector-body paper-width-footer"><WidthControl/></div></section>
  </>
}

export function SvgSettings({ tile }: { tile?: PhotoTile }) {
  const { doc, assets, edit, select, selectInset, selectMark, setTab } = useEditor()
  const [adjust, setAdjust] = useState<{ initial?: string }>()
  const settings = doc.settings
  const review = useSvgReview(doc, assets, settings)
  const s = settings.svgText ?? defaultSvgText
  const svgs = doc.poolAssetIds.map(id => assets[id]).filter(a => a.svg)
  const editable = svgs.filter(a => a.svg!.texts)
  const notes = marks(doc).filter(m => m.mark.kind === 'text' || m.mark.calibration)
  const changes = notes.filter(({ mark: m }) => m.sizePt !== s.sizePt || (s.font !== 'original' && m.font !== s.font))
  const current = tile && assets[tile.assetId]
  const exceptions = useMemo(() => svgExceptions(doc, assets), [doc, assets])
  const shrunk = useMemo(() => !notes.length || !s.enabled ? [] :
    placeMarks(doc, computeLayout(doc, assets), assets).filter(m => m.ink.fitted),
  [doc, assets, notes.length, s.enabled])
  const locate = (field: string, id: string) => requestAnimationFrame(() => {
    document.querySelector('[data-' + field + '="' + CSS.escape(id) + '"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
  const set = (patch: Partial<SvgText>) => edit(d => changeSettings(d, {
    svgText: { ...s, enabled: true, ...patch },
    print: settings.print ?? { ...DEFAULT_PRINT },
  }))
  return <>
    <section>
      <div className="side-heading flex items-center justify-between">
        <h2 className="flex gap-2 items-center"><Type/>统一 SVG 文字</h2>
        <Toggle label="统一 SVG 文字" value={s.enabled} set={enabled => set({ enabled })}/>
      </div>
      <div className="inspector-body">
        <p className="setting-hint">{s.enabled ? '按图在最终版面里的大小换算字号。调整栏宽或缩放图像时自动重算。'
          : settings.svgText ? '已保留 SVG 原字号。开启后统一图内可编辑文字。' : '导入含可编辑文字的 SVG 时，将自动开启。'}</p>
        <WidthControl/>
        <Slider name="SVG 字号" min={3} max={36} step={0.1} unit="pt" value={s.sizePt} onChange={sizePt => set({ sizePt })}/>
        <label className="flex items-center gap-3 svg-font"><span>层级</span>
          <select className="paper-field" value={s.mode ?? 'uniform'} aria-label="SVG 字号层级"
            onChange={e => set({ mode: e.target.value as SvgText['mode'] })}>
            <option value="uniform">统一正文，保留上下标</option>
            <option value="relative">等比保留字号层级</option>
            <option value="flat">全部强制同字号</option>
          </select>
        </label>
        {s.enabled && s.mode === 'relative' && <p className="setting-hint mt-1">
          将每张图最常用的字号调至 {s.sizePt} pt，其他文字等比缩放。请复查小字。
        </p>}
        {s.enabled && s.mode === 'flat' && <p className="setting-hint warn mt-1">上下标也会与正文一样大。</p>}
        <label className="flex items-center gap-3 svg-font"><span>字体</span>
          {fontSelect(s.font, 'SVG 字体', v => set({ font: v as SvgText['font'] }), true)}
        </label>
        {settings.labels?.enabled && <button className="link-btn reset-style"
          onClick={() => set({ sizePt: settings.labels!.sizePt })}>与编号同字号 · {settings.labels.sizePt} pt</button>}
        {!!notes.length && s.enabled && <div className="setting-hint mt-2">
          {changes.length ? <button className="text-action" onClick={() => edit(d => typesetNotes(d, s.sizePt, s.font))}>
            将字号和字体同步到 {changes.length} 处标注
          </button> : !shrunk.length && '已与 ' + notes.length + ' 处标注文字同字号'}
        </div>}
        {!!shrunk.length && <div className="text-findings mark-sizing">
          <p className="setting-hint warn">以下标注因空间不足而缩小。点击后可换行或调整归属。</p>
          {shrunk.map(({ mark }) => <button key={mark.id} onClick={() => {
            setTab('annotations')
            selectMark(mark.id)
            locate('annotation', mark.id)
          }}><span className="truncate">{mark.text}</span></button>)}
        </div>}
        {svgs.some(a => a.svg?.plot) && <>
          <label className="paper-checkbox">
            <input type="checkbox" checked={s.spacing !== false} disabled={!s.enabled}
              onChange={e => set({ spacing: e.target.checked })}/>
            自动调整图表留白
          </label>
          <p className="setting-hint mt-1">适用于能识别坐标轴和图例的 Matplotlib 图。</p>
        </>}
        {tile && current?.svg?.texts ? <label className="paper-checkbox">
          <input type="checkbox" checked={!!tile.keepSvgText} disabled={!s.enabled}
            onChange={e => edit(d => changeTile(d, tile.id, { keepSvgText: e.currentTarget.checked }))}/>
          此图保留原字号和字体
        </label> : null}
        {tile && current?.svg?.texts && s.enabled && !tile.keepSvgText ? <>
          <button className="btn small w-full mt-3" aria-haspopup="dialog"
            onClick={() => setAdjust({})}>微调 SVG 文字</button>
          {adjust && <SvgAdjustDialog key={tile.id} tile={tile} initial={adjust.initial} close={() => setAdjust(undefined)}/>}
        </> : null}
        {!tile && editable.length > 0 && s.enabled && <p className="setting-hint mt-3">选中画布上的 SVG，可单独移动文字、增加留白或保留原字号。</p>}
        {!!exceptions.length && <div className="svg-exceptions">
          <p className="setting-hint warn">{exceptions.length} 处字号例外，点击可定位。</p>
          <div className="text-findings">
            {exceptions.map(({ tile: owner, inset, location, reason, filename }) =>
              <button key={owner.id + '/' + (inset?.id ?? '')} title={filename} onClick={() => {
                if (inset) selectInset(owner.id, inset.id)
                else select(owner.id)
                locate(inset ? 'inset' : 'tile', inset?.id ?? owner.id)
              }}>
                <span className="truncate">{location} · {filename}</span>
                <span className="warn">{reason}</span>
              </button>)}
          </div>
          <button className="btn small w-full mt-2" onClick={() => edit(d => resetSvgExceptions(d, assets))}>
            统一这 {exceptions.length} 处为 {s.sizePt} pt
          </button>
        </div>}
        {review && review.count > 0 && <div className="text-findings text-review" aria-live="polite">
          <p className="setting-hint">{review.rows.length
            ? '以下主图建议复查。点击图名微调文字。'
            : '已检查 ' + review.count + ' 张主图，未发现明显的文字重叠或越界。'}</p>
          {review.rows.map(row => <button key={row.tileId} aria-haspopup="dialog"
            title={row.name} onClick={() => { select(row.tileId); setAdjust({ initial: row.target }) }}>
            <span className="truncate">{row.name}</span><span className="warn">{row.summary}</span>
          </button>)}
        </div>}
        <p className="setting-hint mt-3">检查按文字范围估算。请放大校对图例、轴标和小图，原文件保持不变。</p>
      </div>
    </section>
    <section>
      <div className="side-heading flex items-center justify-between"><h2>文字识别</h2>
        <span className="subtle">{editable.length} / {svgs.length} 张可调整</span>
      </div>
      <div className="inspector-body">
        <p className="setting-hint">仅处理 SVG 文本。转曲文字、嵌入的位图和普通图片无法直接改字号。</p>
        <ul className="svg-list">
          {svgs.map(a => <li key={a.id} className={current?.id === a.id ? 'current' : ''}>
            <span className="truncate" title={a.name}>{a.name}</span>
            <span className={a.svg!.texts ? '' : 'warn'}>
              {a.svg!.texts ? <><Check/>{a.svg!.texts} 处</> : <><CircleAlert/>无文本</>}
            </span>
          </li>)}
        </ul>
        {svgs.some(a => a.svg?.embedded || a.svg?.complex) &&
          <p className="setting-hint warn">部分 SVG 含嵌入图片或复杂变换，请在导出时校对。</p>}
      </div>
    </section>
  </>
}
