import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, BookOpen, Check, ExternalLink, LoaderCircle, LocateFixed, ZoomIn } from 'lucide-react'
import { useEditor } from '../state/editor.ts'
import { Dialog } from './Dialog.tsx'
import { compareLayouts, journalBase, type JournalFlow } from '../engine/journalLayout.ts'
import type { PaperReport } from '../engine/journalScore.ts'
import { requiredPixels, type ImageQuality } from '../engine/imageQuality.ts'
import { artworkNames, figureHeight, journalById, journals, publishers, targetFor, type Kind } from '../engine/journals.ts'
import { formats } from '../engine/exportPlan.ts'
import { marks } from '../engine/annotations.ts'
import { labelMap } from '../engine/labels.ts'
import { panels } from '../engine/panels.ts'
import { useTextCheck, usePaperPreview } from '../hooks/useJournal.ts'
import type { CollageDocument, JournalTarget } from '../types/collage.ts'
import './journal.css'

const format = (n: number) => String(Number(n.toFixed(2)))
const pp = (n: number) => Number(n.toFixed(1))

function Numeric({ label, min, max, value, change, unit, integer }: {
  label: string; min: number; max: number; value: number; change: (v: number) => void; unit: string; integer?: boolean
}) {
  return <label className="journal-number">
    <span>{label}</span>
    <span className="journal-control"><input type="number" aria-label={label} min={min} max={max}
      inputMode={integer ? 'numeric' : 'decimal'} step={integer ? 1 : 'any'}
      value={Number.isFinite(value) ? value : ''} onFocus={e => e.target.select()}
      onChange={e => change(e.target.valueAsNumber)}/>{unit}</span>
  </label>
}

function validate(target: JournalTarget) {
  const between = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
  if (!between(target.widthMm, 10, 1000)) return '版宽应为 10–1000 mm'
  if (!between(target.ppi, 1, 65535) || !Number.isInteger(target.ppi)) return '分辨率应为 1–65535 的整数'
  if (!between(target.captionLines, 0, 40) || !Number.isInteger(target.captionLines)) return '图注行数应为 0–40 的整数'
  if (!between(target.textPt, 3, 36) || !between(target.labelPt, 3, 36)) return '字号应为 3–36 pt'
  if (!between(target.maxHeightMm, 0, 2000)) return '图高限制应为 0–2000 mm'
}

function panelNames(doc: CollageDocument) {
  const labels = labelMap(doc)
  return new Map(panels(doc, 'row').map((t, i) => [t.id, labels[t.id] || '子图 ' + (i + 1)]))
}
function weakMessage(value: PaperReport, names: Map<string, string>) {
  const q = value.weak[0]
  if (!q) return ''
  return value.weak.length + ' 处原图不足 · ' + names.get(q.tileId) + (q.insetId ? ' 小图 ' : ' 主图 ') +
    pp(q.ppi!) + ' / ' + value.sourcePpi + ' ppi'
}
function Report({ value, names, locate }: {
  value: PaperReport; names: Map<string, string>; locate: (q: ImageQuality) => void
}) {
  return <>
    <div className="journal-checklist">
      {value.items.map(row => <div className="journal-check" key={row.name}>
        <span>{row.name}</span>
        <strong className={row.points === row.weight ? '' : 'deduct'}>{row.points} / {row.weight}</strong>
        <span>{row.detail}</span>
      </div>)}
    </div>
    {!!value.weak.length && <details className="journal-weak" open>
      <summary>{value.weak.length} 处原图分辨率不足 · 点击图名定位</summary>
      <ul>{value.weak.map(q => <li key={q.tileId + '-' + q.insetId}>
        <button type="button" title={q.name} aria-haspopup="dialog" onClick={() => locate(q)}
          aria-label={'定位 ' + names.get(q.tileId) + (q.insetId ? ' 小图 ' : ' 主图 ') + q.name}>
          <LocateFixed/><span className="truncate"><b>{names.get(q.tileId)}</b> · <span data-photo-name="">{q.name}</span></span>
        </button>
        <span>{q.insetId ? '小图' : '主图'} · {pp(q.widthMm)} mm · {pp(q.ppi!)} ppi</span>
      </li>)}</ul>
    </details>}
    <details className="journal-manual">
      <summary>计分依据与人工核对项</summary>
      <p>按适用项加权折算。所得 {value.points} 分 ÷ 适用项满分 {value.total} × 100。
        仅评估可检查的排版参数，不判断实验质量或录用概率。</p>
      <ul>{value.manual.map(line => <li key={line}>{line}</li>)}</ul>
    </details>
  </>
}

function Proof({ doc, report, names }: {
  doc: CollageDocument; report: PaperReport; names: Map<string, string>
}) {
  const assets = useEditor(s => s.assets)
  const { url, pending } = usePaperPreview(doc, assets, report)
  const [enlarged, setEnlarged] = useState<ImageQuality | 'all'>()
  const focus = enlarged === 'all' ? undefined : enlarged
  const required = focus && requiredPixels(focus, assets, report.sourcePpi)
  const original = focus && assets[focus.assetId]
  const windowRef = useRef<HTMLDivElement>(null)
  const targetRef = useRef<HTMLSpanElement>(null)
  const center = () => {
    const viewport = windowRef.current, target = targetRef.current
    if (!viewport || !target) return
    const box = target.getBoundingClientRect(), frame = viewport.getBoundingClientRect()
    viewport.scrollBy(box.left + box.width / 2 - frame.left - frame.width / 2,
      box.top + box.height / 2 - frame.top - frame.height / 2)
  }
  useEffect(() => {
    if (!focus || !url || pending) return
    const next = requestAnimationFrame(center)
    return () => cancelAnimationFrame(next)
  }, [focus, url, pending])
  const close = () => setEnlarged(undefined)
  return <>
    <button type="button" className="journal-preview" aria-label="放大期刊排版预览" aria-busy={pending}
      disabled={!url || pending} onClick={() => setEnlarged('all')}>
      {url ? <><img src={url} alt="期刊排版预览" draggable={false}/><ZoomIn/></> :
        pending ? <LoaderCircle className="spin"/> : <span>无法生成缩略图，请检查素材和尺寸。</span>}
    </button>
    <div className="journal-dimensions">
      <span>{doc.settings.rowCounts ? '按行等高' :
        doc.columns.length + ' 栏 · ' + (doc.settings.grid ? '等宽网格' : '自由分栏')} · {format(report.width)} × {format(report.height)} mm</span>
      <span>{report.pixelWidth} × {report.pixelHeight} px</span>
    </div>
    <Report value={report} names={names} locate={setEnlarged}/>
    {enlarged && <Dialog title={focus ? '定位低清图像' : '期刊排版放大预览'} close={close}>
      <div className={'journal-expanded' + (focus ? ' locating' : '')} ref={windowRef} tabIndex={0}>
        {pending ? <p role="status">正在生成预览…</p> : !url ? <p role="alert">无法预览，请检查素材和尺寸。</p> :
          <div className="journal-sheet">
            <img src={url} alt="放大的期刊排版图" onLoad={center}/>
            {focus && <span ref={targetRef} aria-hidden="true" className="journal-location" style={{
              left: focus.leftMm / report.width * 100 + '%', top: focus.topMm / report.height * 100 + '%',
              width: focus.widthMm / report.width * 100 + '%', height: focus.heightMm / report.height * 100 + '%',
            }}/>}
          </div>}
      </div>
      <div className="journal-dimensions">
        {focus && original && required ? <div className="journal-advice" aria-live="polite">
          <strong>{names.get(focus.tileId)} {focus.insetId ? '小图' : '主图'} · {focus.name}</strong>
          <p>有效 {pp(focus.ppi!)} ppi，目标 {report.sourcePpi} ppi。原图 {original.naturalWidth} × {original.naturalHeight} px。</p>
          <p>保留当前取景，建议换用至少 {required.width} × {required.height} px 的同构图原件。也可缩小占幅或降低倍率。</p>
        </div> : <span>滚动核对文字与指向。最终像素请用「校对成图」查看。</span>}
        {focus && report.weak.length > 1 && <button type="button" className="btn small" onClick={() =>
          setEnlarged(report.weak[(report.weak.indexOf(focus) + 1) % report.weak.length])}>
          下一处</button>}
        <button type="button" className="btn small" onClick={close}>返回比较</button>
      </div>
    </Dialog>}
  </>
}

export function JournalDialog({ close, done }: { close: () => void; done: (text: string) => void }) {
  const { doc, assets, edit, select, setTab } = useEditor()
  const base = useMemo(() => journalBase(doc), [doc])
  const saved = doc.settings.journal
  const [target, setTarget] = useState<JournalTarget>(() => saved ?? targetFor(journals[0], base, assets))
  const spec = journalById(target.id)
  const free = !spec.widths.length
  const group = journals.filter(j => j.publisher === spec.publisher)
  const [flow, setFlow] = useState<JournalFlow>('auto')
  const [number, setNumber] = useState(true)
  const [unify, setUnify] = useState(true)
  const [original, setOriginal] = useState(false)
  const check = useTextCheck(base, assets)
  const total = base.columns.reduce((n,c) => n + c.tiles.length, 0)
  const hasNoteText = marks(base).some(({ mark }) => mark.kind === 'text' || mark.calibration)
  const problem = validate(target)
  const comparison = useMemo(() => check && !problem
    ? compareLayouts(base, assets, target, { flow, number, unify }, check) : undefined,
  [base, assets, target, flow, number, unify, check, problem])
  const result = comparison?.best
  const report = original ? comparison?.before : result?.report
  const preview = original ? base : result?.doc
  const names = useMemo(() => preview && panelNames(preview), [preview])
  const resultPane = useRef<HTMLDivElement>(null)
  function revealWeak() {
    const detail = resultPane.current?.querySelector<HTMLDetailsElement>('.journal-weak')
    if (!detail) return
    detail.open = true
    detail.scrollIntoView({ block: 'center' })
    detail.querySelector('summary')?.focus({ preventScroll: true })
  }
  function update(patch: Partial<JournalTarget>) {
    setOriginal(false)
    setTarget(t => ({ ...t, ...patch }))
  }
  function changeSpec(id: string) {
    const next = journalById(id)
    if (id === 'custom') {
      const kind = target.kind === 'color' || target.kind === 'gray' ? 'photo' : target.kind
      update({ id, kind, captionLines: 0, maxHeightMm: Math.max(0, Number(figureHeight(target).toFixed(2))) })
      return
    }
    const defaults = targetFor(next, base, assets)
    // Match the chosen physical column across publishers whenever possible.
    if (next.widths.length && spec.widths.length) {
      const selected = spec.widths.indexOf(target.widthMm)
      if (selected === 0) defaults.widthMm = next.widths[0]
      if (selected === spec.widths.length - 1) defaults.widthMm = next.widths.at(-1)!
    }
    setOriginal(false)
    setTarget(defaults)
  }
  function apply() {
    if (!result || result.report.error || problem) return
    if (JSON.stringify(doc) !== JSON.stringify(result.doc)) edit(() => result.doc)
    select(null)
    setTab('layout')
    done('已应用 ' + spec.name + ' · ' + target.widthMm + ' mm · ' + target.ppi + ' ppi')
  }
  return <Dialog title="期刊排版与评分" close={close}>
    <div className="journal-body">
      <div className="journal-controls">
        <div role="group" aria-label="出版商" className="publisher-options">
          {publishers.map(p => <button key={p} aria-pressed={spec.publisher === p}
            onClick={() => { if (spec.publisher !== p) changeSpec(journals.find(j => j.publisher === p)!.id) }}>{p}</button>)}
        </div>
        <select className="journal-select" aria-label="目标期刊" value={spec.id}
          onChange={e => changeSpec(e.target.value)}>
          {group.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
        </select>
        {spec.id !== target.id && <p className="journal-warn">未识别保存的期刊，按自定义目标检查。</p>}
        {free ? <div className="journal-pair">
          <Numeric label="目标版宽" min={10} max={1000} unit="mm" value={target.widthMm} change={widthMm => update({ widthMm })}/>
          <Numeric label="最大图高" min={0} max={2000} unit="mm" value={target.maxHeightMm} change={maxHeightMm => update({ maxHeightMm })}/>
        </div> : <div className="journal-width">
          <span>目标版宽</span>
          <div className="flex gap-1.5">{spec.widths.map((m, i) => <button key={m}
            className="btn small" aria-pressed={target.widthMm === m} onClick={() => update({ widthMm: m })}>
            {spec.id !== 'wiley' && (i === 0 ? '单栏 ' : i === spec.widths.length - 1 ? '双栏 ' : '1.5 栏 ')}{m} mm
          </button>)}</div>
        </div>}
        <div className="journal-pair">
          <label>图像类型
            <select className="journal-select" aria-label="图像类型" value={target.kind}
              onChange={e => {
                const kind = e.target.value as Kind
                update({ kind, ppi: spec.kinds[kind]! })
              }}>
              {Object.keys(spec.kinds).map(k => <option key={k} value={k}>
                {k === 'line' && spec.publisher === 'ACS' ? '黑白线稿' : artworkNames[k as Kind]}</option>)}
            </select>
          </label>
          {free ? <Numeric label="目标分辨率" min={1} max={65535} integer value={target.ppi}
            unit="ppi" change={ppi => update({ ppi })}/> :
            <div>导出设置<div className="journal-value">{target.ppi} ppi · {result ? formats[result.doc.settings.exportFormat].label : '…'}</div></div>}
        </div>
        <p className="journal-caption">请确认图像类型。PNG 和 JPEG 也可能包含线稿。</p>
        {spec.publisher === 'ACS' && <div className="journal-pair">
          <Numeric label="预留图注" min={0} max={40} integer unit="行" value={target.captionLines}
            change={captionLines => update({ captionLines })}/>
          <div>可用图高<div className="journal-value">{problem ? '—' : format(figureHeight(target)) + ' mm'}</div></div>
        </div>}
        {free && <div className="journal-pair">
          <Numeric label="图中文字" min={3} max={36} unit="pt" value={target.textPt} change={textPt => update({ textPt })}/>
          <Numeric label="编号字号" min={3} max={36} unit="pt" value={target.labelPt} change={labelPt => update({ labelPt })}/>
        </div>}
        <label className="journal-flow">子图布局
          <select className="journal-select" aria-label="子图布局" value={flow}
            onChange={e => { const v = e.target.value; setOriginal(false); setFlow(v === 'auto' || v === 'keep' ? v : Number(v)) }}>
            <option value="auto">自动比较当前排版和 1–{Math.min(total, 6)} 栏</option>
            <option value="keep">{base.settings.rowCounts ? '保留等高行和分组' : '保留现有栏宽和分组'}</option>
            {Array.from({ length: Math.min(total, 6) }, (_, i) => <option key={i} value={i + 1}>等宽网格 · {i + 1} 栏</option>)}
          </select>
        </label>
        <div className="journal-switches">
          <label><input type="checkbox" checked={unify} onChange={e => { setUnify(e.target.checked); setOriginal(false) }}/>
            {hasNoteText ? 'SVG 与标注文字' : 'SVG 文字'} {target.textPt || '—'} pt</label>
          <label><input type="checkbox" checked={number} onChange={e => { setNumber(e.target.checked); setOriginal(false) }}/>
            图外编号 {target.labelPt || '—'} pt</label>
        </div>
        <p className="journal-caption">保留裁切、拆分、小图及单图例外。未勾选时保留相应样式。</p>
        {!!base.annotations?.length && <p className="journal-warn">整图标注按画布比例定位，换栏后请复查指向。</p>}
        <div className="journal-rules">
          <h3><BookOpen/>参数依据</h3>
          <p>{spec.note}</p>
          <p>{spec.manual}</p>
          {!!spec.sources.length && <div>{spec.sources.map(([title, url]) => <a href={url} key={url}
            target="_blank" rel="noreferrer noopener">{title}<ExternalLink/></a>)}</div>}
        </div>
      </div>
      <div className="journal-results" ref={resultPane}>
        {problem ? <p role="alert" className="export-error">{problem}</p> :
          report && preview && result && comparison && names ? <>
            <div className="journal-heading">
              <div className="journal-score" aria-label="排版评分" aria-live="polite">
                <span>{base === doc ? '当前' : '初排'}</span><strong>{comparison.before.score}</strong><ArrowRight/>
                <span>方案</span><strong>{result.report.score}</strong><span>/ 100</span>
              </div>
              <div className="flex gap-1.5">
                <button className="btn small" aria-pressed={original} onClick={() => setOriginal(true)}>{base === doc ? '当前排版' : '初排'}</button>
                <button className="btn small" aria-pressed={!original} onClick={() => setOriginal(false)}>适配方案</button>
              </div>
            </div>
            {!!report.weak.length && <button className="journal-alert" onClick={revealWeak}>
              {weakMessage(report, names)}<span>查看明细</span></button>}
            <Proof doc={preview} report={report} names={names}/>
            {result.report.error && <p className="export-error" role="alert">{result.report.error}</p>}
          </> : <p className="flex items-center gap-2"><LoaderCircle className="spin"/>正在检查图格和文字…</p>}
      </div>
    </div>
    <div className="dialog-foot journal-footer flex items-center gap-2">
      <span className="subtle mr-auto">{base === doc ? '只整理当前画布' : '将按素材池顺序排图'} · 应用后可一步撤销</span>
      {result && <button className="journal-jump" onClick={() => {
        setOriginal(false)
        requestAnimationFrame(() => resultPane.current?.scrollIntoView({ block: 'start' }))
      }}>查看方案 {result.report.score} 分{result.report.weak.length ? ' · ' + result.report.weak.length + ' 处原图不足' : ''}</button>}
      <button className="btn" onClick={close}>取消</button>
      <button className="btn primary" disabled={!!problem || !result || !!result.report.error}
        onClick={apply}><Check/>应用适配方案</button>
    </div>
  </Dialog>
}
