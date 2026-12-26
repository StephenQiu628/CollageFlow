import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, CircleAlert, Download, Eye, LoaderCircle, Scan } from 'lucide-react'
import { useEditor } from '../state/editor.ts'
import { changeSettings } from '../engine/document.ts'
import { exportPlan, formats, MAX_EDGE, MAX_WEBP_EDGE } from '../engine/exportPlan.ts'
import { downloadBlob, renderCanvas, saveDownload } from '../engine/exportCanvas.ts'
import { renderSvg } from '../engine/exportSvg.ts'
import { renderPdf } from '../engine/exportPdf.ts'
import { pdfMime, renderPdfPage } from '../engine/pdfImport.ts'
import { toBlob } from '../storage/assetStore.ts'
import { DEFAULT_PRINT, MAX_PPI, tiffPpi, toPixels, withDensity } from '../engine/print.ts'
import { Slider } from './Controls.tsx'
import { useSvgReview } from '../hooks/useSvgReview.ts'
import { svgExceptions } from '../engine/typography.ts'
import { useJournalScore } from '../hooks/useJournal.ts'
import { journalById } from '../engine/journals.ts'
import { Dialog } from './Dialog.tsx'
import type { Settings } from '../types/collage.ts'
import './print.css'

const widths = [1200, 2400, 3600]
const mimeTypes = Object.keys(formats) as Settings['exportFormat'][]

function PrintField({ name, unit, value, min, max, presets, update }: {
  name: string; unit: string; value: string; min: number; max: number
  presets: number[]; update: (value: string) => void
}) {
  return <div className="print-row">
    <label>
      <span>{name}</span>
      <span className="print-input">
        <input type="number" aria-label={'导出' + name} value={value} min={min} max={max}
          step={unit === 'mm' ? 'any' : 1} inputMode={unit === 'mm' ? 'decimal' : 'numeric'}
          onChange={e => update(e.target.value)} onFocus={e => e.target.select()}/>
        {unit}
      </span>
    </label>
    <div className="print-presets">
      {presets.map(n => <button key={n} className="btn small" aria-pressed={n === Number(value)}
        aria-label={n + ' ' + unit} onClick={() => update(String(n))}>{n}</button>)}
    </div>
  </div>
}

function printSize(width: number, height: number, ppi: number) {
  const mm = (n: number) => (n * 25.4 / ppi).toFixed(1)
  return mm(width) + ' × ' + mm(height) + ' mm'
}

interface Props { close: () => void; notify: (text: string) => void; direct: boolean }
export function ExportDialog({ close, notify, direct }: Props) {
  const { doc, assets, edit } = useEditor()
  const print = doc.settings.print ?? DEFAULT_PRINT
  const [mode, setMode] = useState<'pixels' | 'print'>(doc.settings.exportMode ?? (doc.settings.print ? 'print' : 'pixels'))
  // Physical vector output leaves the project's last raster preset intact.
  const [vector, setVector] = useState<'SVG' | 'PDF' | null>(null)
  const printing = !!vector || mode === 'print'
  const [mm, setMm] = useState(String(print.widthMm))
  const [density, setDensity] = useState(String(print.ppi))
  const [width, setWidth] = useState(String(doc.settings.exportWidth))
  const [custom, setCustom] = useState(!widths.includes(doc.settings.exportWidth))
  const [format, setFormat] = useState(doc.settings.exportFormat)
  const [gray, setGray] = useState(doc.settings.journal?.kind === 'gray')
  const [uncompressed, setUncompressed] = useState(typeof CompressionStream !== 'function')
  const [quality, setQuality] = useState(Math.round(doc.settings.exportQuality * 100))
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [proof, setProof] = useState<{ url: string; blob: Blob }>()
  const [full, setFull] = useState(false)
  const region = useRef<HTMLDivElement>(null)
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number; dragged: boolean }>()
  useEffect(() => {
    if (proof) return () => URL.revokeObjectURL(proof.url)
  }, [proof])
  const pending = progress !== null
  const controller = useRef<AbortController | null>(null)
  const { plan, outputSettings, warning } = useMemo(() => {
    try {
      const widthMm = Number(mm)
      const ppi = vector ? print.ppi : Number(density)
      if (printing && (!Number.isFinite(widthMm) || widthMm < 10 || widthMm > 1000)) {
        throw new RangeError('请输入 10 至 1000 mm 之间的版面宽度')
      }
      const target = vector ? doc.settings.canvasWidth : printing ? toPixels(widthMm, ppi) : Number(width)
      if (printing && target > MAX_EDGE) {
        throw new RangeError('目标宽度为 ' + target + ' px，超过画布上限，请减小版面宽度或降低分辨率')
      }
      const settings: Settings = { ...doc.settings, exportWidth: target, exportFormat: format }
      if (printing || doc.settings.print || doc.settings.exportMode) settings.exportMode = mode
      if (printing && (settings.print?.widthMm !== widthMm || settings.print.ppi !== ppi)) {
        settings.print = { widthMm, ppi }
      }
      const plan = exportPlan({ ...doc, settings }, assets, target,
        vector === 'PDF' ? pdfMime : vector ? 'image/svg+xml' : format)
      return { plan, outputSettings: settings }
    } catch (e) {
      return { warning: e instanceof Error ? e.message : '无法计算导出尺寸' }
    }
  }, [doc, assets, width, format, mode, printing, mm, density, vector, print.ppi])

  const { labels, svgText } = doc.settings
  const review = useSvgReview(doc, assets, plan?.adjusted ? outputSettings : undefined)
  const report = useJournalScore(doc, assets, vector ? undefined : outputSettings, review)
  const journal = outputSettings?.journal && journalById(outputSettings.journal.id)
  const proofOnly = !vector && journal && ['pj','nature'].includes(journal.id) ? journal.manual : ''
  const score = !vector && outputSettings?.journal && journalById(outputSettings.journal.id).name +
    (report ? ' · 排版 ' + report.score + ' / 100' : ' · 正在检查文字…')
  const notes = [...new Set(plan?.annotations.filter(m => m.ink.text || m.ink.bar).map(m => m.mark.sizePt))]
  const fontSummary = [
    !!plan?.labelCount && labels?.enabled && '编号 ' + labels.sizePt + ' pt',
    !!plan?.adjusted && svgText?.enabled && 'SVG 文字 ' + svgText.sizePt + ' pt',
    !!notes.length && '标注 ' + (notes.length > 2 ? '多种字号' : notes.join('、') + ' pt'),
  ].filter(Boolean).join(' · ')
  const basis = outputSettings?.print?.widthMm ?? DEFAULT_PRINT.widthMm
  const pixelTiffPpi = !printing && format === 'image/tiff' && plan && outputSettings
    ? tiffPpi(plan.width, outputSettings) : undefined
  const dimensions = !plan ? '' : vector ? basis + ' × ' + (basis * plan.height / plan.width).toFixed(2) + ' mm'
    : printing ? basis + ' mm · ' + density + ' ppi'
    : pixelTiffPpi ? '按 ' + pixelTiffPpi + ' ppi 约 ' + printSize(plan.width, plan.height, pixelTiffPpi)
    : fontSummary ? '按 ' + basis + ' mm 插入时约 ' + Math.round(plan.width * 25.4 / basis) + ' ppi' : ''
  const insetCount = plan?.draws.reduce((n, row) => n + row.insets.length, 0) ?? 0
  const fittedNotes = plan?.annotations.filter(m => m.ink.fitted).length
  const draftNotes = plan?.annotations.filter(({ mark: m }) => m.kind === 'text' &&
    (!m.text.trim() || m.text.trim() === '文字')).length
  const invisible = plan?.annotations.filter(({ mark: m }) => (m.kind === 'text' || m.calibration) &&
    m.color.toLowerCase() === '#ffffff' && m.fill === 'white').length
  const exceptions = useMemo(() => svgExceptions(doc, assets), [doc, assets])
  const zoomed = exceptions.some(row => row.inset && !row.inset.assetId)
  const sources = plan?.draws.flatMap(item => [item.asset, ...item.insets.map(g => g.asset)]) ?? []
  const pdfIn = sources.some(a => a.pdf)
  const tiff16 = sources.some(a => a.tiff?.bits === 16)

  const checks = plan ? [
    pdfIn && (vector === 'SVG' ? 'SVG 中的 PDF 页面转为 600 ppi 位图。要保留原页矢量，请选 PDF。'
      : '请核对 PDF 原页的字号与内嵌位图，原文件的批注和交互表单不导入。'),
    tiff16 && '16 位 TIFF 按所选黑白点映射为 8 位显示，完整原件保留在工程内。',
    !!insetCount && journal?.id === 'apaccd' && 'ACS Polymers Au 建议避免嵌入小图，可改为并排子图。',
    !!draftNotes && draftNotes + ' 处标注可能仍是占位文字，请核对内容。',
    plan.annotations.some(m => m.overInset) ? '显微标尺与小图重叠。标尺只对应主图，请先拖回主图。'
      : plan.annotations.some(m => m.ink.bar) && '请核对显微标尺与原图标定。标尺只对应主图。',
    !!invisible && invisible + ' 处标注为白字白底，请更换字色或底色。',
    ...(!vector && report ? report.items.filter(row => row.points < row.weight).map(row => row.name + ' · ' + row.detail) : []),
    plan.repeated && '编号有重复，请检查手动设置的文字。',
    !!plan.fitted && plan.fitted + ' 个编号因空间不足已缩小，建议缩短编号或加宽图格。',
    !!plan.cropped && plan.cropped + ' 张图有裁切，请核对坐标轴、图例和标尺。',
    !!insetCount && '请检查 ' + insetCount + ' 张小图是否遮住数据、图例或标尺。',
    !!fittedNotes && fittedNotes + ' 处文字因空间不足已缩小，请缩短标注或移到整张画布。',
    !!plan.annotations.length && '共 ' + plan.annotations.length + ' 处手动标注，请复查位置与箭头指向。',
    !!zoomed && svgText?.enabled && '部分放大图的文字随图放大，字号与主图不同。',
    !vector && !!plan.upscaled && plan.upscaled + ' 张图将被放大，细节受原图分辨率限制。',
    !vector && !!plan.insetUpscaled && plan.insetUpscaled + ' 张小图将放大原始像素。',
    !vector && !!(plan.upscaled || plan.insetUpscaled) && !!plan.maxNativeWidth && '不放大原图时，整图最宽约 ' + plan.maxNativeWidth + ' px。',
    !!plan.outlined && plan.outlined + ' 张 SVG 未识别出可编辑文字。',
    !!plan.skipped && plan.skipped + ' 张 SVG 保留了原文件字号。',
    !!exceptions.length && '字号例外位于 ' + exceptions.slice(0, 3).map(row => row.location).join('、') +
      (exceptions.length > 3 ? '等 ' + exceptions.length + ' 处' : '') + '，可在「SVG 文字」统一。',
    !!plan.complex && '复杂 SVG 中的嵌入图或特殊变换需要手动核对。',
    !!plan.adjusted && '已统一 ' + plan.adjusted + ' 张 SVG 的可编辑文字，请放大校对重叠和截断。',
    !!review?.rows.length && '建议在「SVG 文字」复查 ' + review.rows.length + ' 张主图。' +
      review.rows.slice(0, 3).map(r => r.name + ' ' + r.summary).join('、'),
  ].filter(Boolean) : []

  async function output(preview: boolean) {
    if (!plan || !outputSettings || pending) return
    const settings = { ...outputSettings, exportQuality: quality / 100 }
    setError('')
    setProgress(0)
    const abort = new AbortController()
    controller.current = abort
    try {
      let previewImage: Blob | undefined
      let blob = proof?.blob
      if (!blob && vector) blob = await (vector === 'PDF' ? renderPdf : renderSvg)(plan, settings, abort.signal, setProgress)
      if (!blob) {
        const encoded = await renderCanvas(plan, settings, abort.signal, setProgress,
          preview ? png => { previewImage = png } : undefined, { gray, uncompressed })
        blob = printing && settings.print ? await withDensity(encoded, settings.print.ppi) : encoded
      }
      abort.signal.throwIfAborted()
      if (preview) {
        if (vector === 'PDF') {
          // Proof the actual bytes that will be saved. Do not substitute an
          // editor capture if a font, clip or vector conversion is incorrect.
          const canvas = await renderPdfPage(blob, 1, 3200, abort.signal)
          try { previewImage = await toBlob(canvas, 'image/png') }
          finally { canvas.width = canvas.height = 0 }
        }
        abort.signal.throwIfAborted()
        setFull(false)
        setProof({ url: URL.createObjectURL(previewImage ?? blob), blob })
        return
      }
      if (vector) {
        const name = 'CollageFlow-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '.' + vector.toLowerCase()
        if (!await downloadBlob(blob, name, abort.signal)) return
        if (basis !== print.widthMm) edit(d => changeSettings(d, { print: { ...print, widthMm: basis } }))
        close()
        notify('已生成 ' + dimensions + ' 的 ' + vector + ' 组图')
        return
      }
      if (!await saveDownload(blob, plan, format, abort.signal)) return
      edit(d => changeSettings(d, settings))
      close()
      notify('已生成 ' + plan.width + ' × ' + plan.height + ' px 的 ' + formats[format].label + ' 图片')
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : '导出失败，请降低宽度重试')
    } finally {
      controller.current = null
      setProgress(null)
    }
  }

  // Start a direct proof only on entry. Returning to settings must not start another render.
  const opened = useRef(false)
  useEffect(() => {
    if (!direct || opened.current) return
    opened.current = true
    void output(true)
  }, [direct])

  if (proof && plan) {
    const back = () => setProof(undefined)
    return <Dialog title="校对成图" close={direct ? close : back} busy={pending}>
      <div className="proof-top flex items-center justify-between gap-2">
        <span>{vector ? vector + ' · ' + dimensions : [plan.width + ' × ' + plan.height + ' px', formats[format].label, dimensions,
          format === 'image/tiff' && gray && '8 位灰度',
          format === 'image/tiff' && '同画布无损预览'].filter(Boolean).join(' · ')}</span>
        <div className="flex gap-1">
          <button className="btn small" aria-pressed={!full} onClick={() => setFull(false)}>整图</button>
          <button className="btn small" aria-pressed={full} onClick={() => setFull(true)}>{vector === 'PDF' ? '放大' : '100%'}</button>
        </div>
      </div>
      <div className={'proof-stage ' + (full ? 'actual' : '')} ref={region} tabIndex={0}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return
          pan.current = undefined
          if (!full) return
          const host = e.currentTarget
          host.setPointerCapture(e.pointerId)
          pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY,
            left: host.scrollLeft, top: host.scrollTop, dragged: false }
        }}
        onPointerMove={e => {
          const start = pan.current
          if (start?.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const dx = e.clientX - start.x
          const dy = e.clientY - start.y
          if (!start.dragged && Math.hypot(dx, dy) < 4) return
          start.dragged = true
          e.currentTarget.scrollTo(start.left - dx, start.top - dy)
        }}
        onPointerCancel={() => { pan.current = undefined }}
        onClick={e => {
          if (pan.current?.dragged) { pan.current = undefined; return }
          const image = e.currentTarget.querySelector('img')!.getBoundingClientRect()
          const x = (e.clientX - image.left) / image.width
          const y = (e.clientY - image.top) / image.height
          setFull(!full)
          if (!full) requestAnimationFrame(() => {
            const host = region.current
            const img = host?.querySelector('img')
            if (host && img) host.scrollTo(x * img.width - host.clientWidth / 2, y * img.height - host.clientHeight / 2)
          })
        }}>
        <img src={proof.url} alt="导出图片预览" draggable={false} style={vector === 'SVG' && full ? { width: plan.width } : undefined}/>
      </div>
      <div className="proof-info">{full ? '拖动或滚动查看细节，点击返回整图。' : vector ? '点击放大检查矢量文字和线条。' : '点击要核对的位置，按原像素查看。'}
        {score && <span>{score}</span>}
        {fontSummary && <span>{fontSummary}</span>}</div>
      {checks.length > 0 && <details className="proof-checks">
        <summary>校对提示（{checks.length}）</summary>
        {checks.map(line => <div key={String(line)}>{line}</div>)}
      </details>}
      {proofOnly && <p className="proof-limit">{proofOnly}</p>}
      {error && <p role="alert" className="export-error">{error}</p>}
      <div className="dialog-foot flex items-center justify-between gap-2">
        <button className="btn" onClick={back} disabled={pending}><ArrowLeft/>返回设置</button>
        <button className="btn primary" onClick={() => output(false)} disabled={pending}>
          {pending ? <><LoaderCircle className="spin"/>正在保存…</> : <><Download/>下载图片</>}
        </button>
      </div>
    </Dialog>
  }

  return <Dialog title="导出高清大图" close={close} busy={pending}>
    <div className="export-summary flex items-center gap-3" aria-live="polite">
      <Scan/>
      <div>
        <strong>{plan ? vector ? vector + ' · ' + dimensions : plan.width + ' × ' + plan.height + ' px' : '请调整导出尺寸'}</strong>
        {plan && !vector && <div>宽高比 {(plan.width / plan.height).toFixed(2)}:1 · {!printing && dimensions ? dimensions :
          '按 ' + (printing ? density : 300) + ' ppi 约 ' + printSize(plan.width, plan.height, printing ? Number(density) : 300)}</div>}
        {plan && fontSummary && <div>{fontSummary}{printing ? ' · 版宽 ' + basis + ' mm' : ''}</div>}
        {score && <div data-journal-score="">{score}</div>}
      </div>
    </div>
    {!vector && <fieldset className="export-mode" aria-label="尺寸方式" disabled={pending}>
      <button aria-pressed={!printing} onClick={() => { setMode('pixels'); setError('') }}>按像素</button>
      <button aria-pressed={printing} onClick={() => { setMode('print'); setError('') }}>按版面</button>
    </fieldset>}
    {printing ? <fieldset className="print-options" aria-label="版面尺寸" disabled={pending}>
      <PrintField name="版面宽度" unit="mm" value={mm} min={10} max={1000} presets={[85, 90, 180]}
        update={v => { setMm(v); setError('') }}/>
      {!vector && <PrintField name="分辨率" unit="ppi" value={density} min={1} max={MAX_PPI} presets={[300, 600]}
        update={v => { setDensity(v); setError('') }}/>}
      <small>{vector ? '按毫米设置图幅，矢量图形不受位图分辨率限制。' : '常用值可修改，请以目标期刊要求为准。'}</small>
    </fieldset> : <fieldset className="export-options" disabled={pending}>
      <legend>导出宽度 <span className="subtle">(px)</span></legend>
      <div className="grid grid-cols-4 gap-2">
        {widths.map(n => <button key={n} className="btn small" aria-pressed={!custom && Number(width) === n}
          onClick={() => { setWidth(String(n)); setCustom(false); setError('') }}>{n}</button>)}
        <button className="btn small" aria-pressed={custom} onClick={() => setCustom(true)}>自定义</button>
      </div>
      {custom && <label className="width-field flex items-center gap-2">
        <input type="number" min={1} max={format === 'image/webp' ? MAX_WEBP_EDGE : MAX_EDGE}
          step={1} value={width} aria-label="自定义宽度"
          onChange={e => { setWidth(e.target.value); setError('') }} onFocus={e => e.target.select()}/>
        px
      </label>}
    </fieldset>}
    <fieldset className="export-options" disabled={pending}>
      <legend>文件格式</legend>
      <div className="grid grid-cols-6 gap-1 format-grid">
        {mimeTypes.map(mime => <button className="btn small" key={mime} aria-pressed={!vector && mime === format}
          onClick={() => { setVector(null); setFormat(mime); setError('') }}>{formats[mime].label}</button>)}
        {(['SVG', 'PDF'] as const).map(type => <button key={type} className="btn small" aria-pressed={vector === type}
          onClick={() => { setVector(type); setError('') }}>{type}</button>)}
      </div>
    </fieldset>
    {vector === 'PDF' ? <p className="format-hint">保留 PDF 原页和支持的 SVG 矢量内容，照片以原像素嵌入。编号和标注使用内置字体。可能保留裁切区外内容及共享资源，分享前请检查隐私。</p>
      : vector ? <p className="format-hint">保留支持的 SVG 图形、文字、编号和标注。位图可能包含裁切区外内容及元数据。分享前请核对隐私、字体及期刊格式要求。</p>
      : format === 'image/tiff' ? <fieldset className="tiff-settings" disabled={pending}>
        <select aria-label="TIFF 色彩模式" className="paper-field" value={gray ? 'gray' : 'rgb'} onChange={e => setGray(e.target.value === 'gray')}>
          <option value="rgb">RGB 彩色</option><option value="gray">8 位灰度</option>
        </select>
        <select aria-label="TIFF 压缩" className="paper-field" value={uncompressed ? 'none' : 'deflate'} onChange={e => setUncompressed(e.target.value === 'none')}>
          <option value="deflate" disabled={typeof CompressionStream !== 'function'}>Deflate 无损</option><option value="none">无压缩</option>
        </select>
        <p className="format-hint">{gray ? '整图将转为单通道灰度，请校对彩色曲线能否区分。' : 'TIFF 使用 8 位 RGB，校对与下载使用同一画布。'}</p>
      </fieldset>
      : format === 'image/png' ? <p className="format-hint">PNG 无损编码，适合含文字、曲线或坐标轴的图片。</p>
      : <Slider name="导出质量" min={10} max={100} value={quality} unit="%" disabled={pending} onChange={setQuality}/>}
    {printing && !vector && <p className="print-note">{format === 'image/webp'
      ? 'WebP 仅按目标分辨率计算像素，不写入分辨率信息。需要此信息时请选择 PNG 或 JPG。'
      : '导出时将分辨率写入 ' + formats[format].label + ' 文件。'}</p>}
    {checks.length > 0 && <div className="preflight flex items-start gap-2">
      <CircleAlert/>
      <div>{checks.map(line => <div key={String(line)}>{line}</div>)}</div>
    </div>}
    {(warning || error) && <p role="alert" className="export-error">{warning || error}</p>}
    {proofOnly && <p className="proof-limit">{proofOnly}</p>}
    <div className="dialog-foot flex justify-end gap-2.5">
      {!pending && <button className="btn proof-open mr-auto" onClick={() => output(true)}
        disabled={!plan}><Eye/>校对成图</button>}
      <button className="btn" onClick={() => pending ? controller.current?.abort() : close()}>
        {pending ? '停止导出' : '取消'}
      </button>
      <button className="btn primary" onClick={() => output(false)} disabled={pending || !plan}>
        {pending ? <><LoaderCircle className="spin"/>{progress === plan?.draws.length ? '正在编码' :
          progress + ' / ' + plan?.draws.length}</> : <><Download/>下载图片</>}
      </button>
    </div>
  </Dialog>
}
