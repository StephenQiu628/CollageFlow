import type { AssetsMap, CollageDocument, JournalTarget, PhotoTile } from '../types/collage.ts'
import { computeLayout } from './layout.ts'
import { computeImageDrawRect } from './cropMath.ts'
import { figureHeight, isWileyTitle, journalById, requiresLetters } from './journals.ts'
import { imageQuality, type ImageQuality } from './imageQuality.ts'
import { panels } from './panels.ts'
import { labelMap, placeLabel } from './labels.ts'
import { exportPlan } from './exportPlan.ts'
import { DEFAULT_PRINT, toPixels } from './print.ts'
import { svgStyle } from './svgText.ts'
import { placeMarks } from './annotations.ts'

export type TextCheck = (doc: CollageDocument, tile: PhotoTile, displayWidth: number) => string
export interface ScoreItem { name: string; points: number; weight: number; detail: string }
export interface PaperReport {
  score: number
  total: number
  points: number
  items: ScoreItem[]
  manual: string[]
  width: number
  height: number
  pixelWidth: number
  pixelHeight: number
  ppi: number
  quality: ImageQuality[]
  weak: ImageQuality[]
  sourcePpi: number
  minEm: number
  conflicts: number
  error?: string
}

const limit = (n: number) => Math.min(1, Math.max(0, n))
const fmt = (n: number) => Number(n.toFixed(2))
const meets = (value: number, minimum: number) => value + 1e-6 >= minimum
const relative = (value: number, required: number) => meets(value, required) ? 1 : limit(value / required)

/** Editorial acceptance is never scored. Omit inapplicable categories instead
 * of giving free points for, e.g., SVG text in a photographic figure. */
export function journalScore(doc: CollageDocument, assets: AssetsMap, target: JournalTarget, check?: TextCheck): PaperReport {
  const spec = journalById(target.id)
  const minPt = spec.id === 'apaccd' ? 8 : 4.5
  const tiles = panels(doc, 'row')
  const { settings } = doc
  const { widthMm: width, ppi: requested } = settings.print ?? DEFAULT_PRINT
  const print = settings.exportMode ? settings.exportMode === 'print' : !!settings.print
  const pixelWidth = print ? toPixels(width, requested) : settings.exportWidth
  const ppi = print ? requested : pixelWidth * 25.4 / width
  const layout = computeLayout(doc, assets, width)
  const height = layout.totalHeight
  let pixelHeight = Math.max(1, Math.round(height / width * pixelWidth + 1e-8))
  const items: ScoreItem[] = []
  const manual: string[] = []
  const add = (name: string, weight: number, fraction: number, detail: string) => {
    // A failed threshold always costs at least one point.
    const points = fraction >= 1 - 1e-8 ? weight : Math.min(weight - 1, Math.round(limit(fraction) * weight))
    items.push({ name, points, weight, detail })
  }
  let error: string | undefined
  if (tiles.length) {
    try { pixelHeight = exportPlan(doc, assets, pixelWidth, settings.exportFormat).height }
    catch (e) { error = e instanceof Error ? e.message : '无法按当前参数导出' }
  }
  const capped = spec.maxHeight ? { ...target, maxHeightMm: Math.min(target.maxHeightMm || spec.maxHeight, spec.maxHeight) } : target
  const max = figureHeight(capped)
  const acsSingle = ['mamobx','bomaf6'].includes(spec.id) ? spec.widths[0] : 240 * 25.4 / 72
  const within = spec.publisher === 'ACS' ? (width <= acsSingle || (width >= 300 * 25.4 / 72 && width <= 177.8)) :
    isWileyTitle(spec) ? width <= 178 : spec.id === 'nature' ? width <= 183 : true
  const atWidth = within && Math.abs(width - target.widthMm) < 0.01
  const heightOk = !capped.maxHeightMm || height <= max + 1e-6
  const sizeDetail = [
    fmt(width) + ' × ' + fmt(height) + ' mm',
    !atWidth && '目标宽 ' + target.widthMm + ' mm',
    !within && '超出期刊宽度范围',
    !!capped.maxHeightMm && '图高上限 ' + fmt(max) + ' mm',
    !heightOk && '请增栏或分图',
  ].filter(Boolean).join(' · ')
  add('成图尺寸', 20, (atWidth ? 0.6 : 0) + (heightOk ? 0.4 : 0), sizeDetail)
  const goal = !spec.widths.length ? target.ppi : Math.max(target.ppi, spec.kinds[target.kind] ?? 0)
  const enough = meets(ppi, goal)
  const tiff = settings.exportFormat === 'image/tiff'
  const mismatch = !tiff && isWileyTitle(spec) && target.kind === 'line'
  add('文件与分辨率', 15, error ? 0 : relative(ppi, goal) * (mismatch ? .6 : 1), error ??
    fmt(ppi) + ' ppi · 目标 ' + goal + ' ppi' + (enough ? '' : '，请提高导出分辨率') +
    (mismatch ? '，线稿请用 TIFF' : ''))
  const quality = imageQuality(doc, assets, width)
  const raster = quality.filter(q => q.ppi !== null)
  const sourcePpi = target.kind === 'mixed' ? Math.min(300, goal) : goal
  const weak = raster.filter(q => !meets(q.ppi!, sourcePpi)).sort((a, b) => a.ppi! - b.ppi!)
  if (raster.length) {
    const lowest = Math.min(...raster.map(q => q.ppi!))
    const avg = raster.reduce((sum, q) => sum + relative(q.ppi!, sourcePpi), 0) / raster.length
    add('原图清晰度', 20, (relative(lowest, sourcePpi) + avg) / 2,
      (weak.length ? weak.length + ' 处不足，' : '') + '最低 ' + fmt(lowest) + ' ppi · 目标 ' + sourcePpi +
        ' ppi' + (weak.length ? '。缩小占幅、降低倍率或换原图' : ''))
  }
  const labels = labelMap(doc)
  const names = Object.values(labels)
  const label = settings.labels
  const hasLabel = !!label?.enabled && !!names.length
  let fitted = 0, overridden = 0, checked = 0, editable = 0, uncompensated = 0
  let minEm = Infinity
  const collisions: string[] = []
  for (const tile of tiles) {
    const asset = assets[tile.assetId]
    const rect = layout.tiles[tile.id]
    if (labels[tile.id] && placeLabel(settings, tile, rect, width, labels[tile.id]).fitted) fitted++
    if (asset.svg?.texts) {
      const draw = computeImageDrawRect(rect.width, rect.height, asset.naturalWidth, asset.naturalHeight, tile.crop)
      const style = svgStyle(asset, tile, draw.imageWidth / width * settings.canvasWidth, settings)
      editable++
      minEm = Math.min(minEm, rect.width / (target.textPt * 25.4 / 72))
      if (!style) overridden++
      else if (check) {
        checked++
        const message = check(doc, tile, draw.imageWidth / width * settings.canvasWidth)
        if (message) collisions.push((labels[tile.id] ?? asset.name) + ' ' + message)
      }
    }
    for (const inset of tile.insets ?? []) {
      if (inset.assetId && assets[inset.assetId].svg?.texts) {
        editable++
        if (inset.keepSvgText || !settings.svgText?.enabled) overridden++
      } else if (!inset.assetId && inset.zoom > 1 && inset.keepSvgText && asset.svg?.texts && !tile.keepSvgText) uncompensated++
    }
  }
  if (editable) {
    const style = settings.svgText
    const on = !!style?.enabled
    const matches = on && Math.abs(style.sizePt - target.textPt) < 0.01
    const correct = on && (spec.publisher === 'ACS' ? style.sizePt >= minPt :
      isWileyTitle(spec) ? style.sizePt >= 10 && style.sizePt <= 12 :
      spec.id === 'nature' ? style.sizePt >= 5 && style.sizePt <= 7 : matches)
    const consistency = (editable - overridden) / (editable + uncompensated)
    const detail = [
      on ? (style.sizePt + ' pt · ' + (style.font === 'original' ? '保留字体' : style.font)) : '未统一文字',
      on && style.mode === 'relative' && '仅核对主字号，请复查其他字号',
      !correct && '建议 ' + target.textPt + ' pt',
      !!overridden && overridden + ' 处保留原字号',
      !!uncompensated && uncompensated + ' 处文字随图放大',
    ].filter(Boolean).join(' · ')
    const sans = style?.font === 'Arial' || style?.font === 'Helvetica'
    add('SVG 字号', 15, consistency * (correct ? 0.8 : 0.25) + (on && (!requiresLetters(spec) || sans) ? 0.2 * consistency : 0),
      detail + (on && requiresLetters(spec) && !sans ? '，建议统一为无衬线字体' : ''))
  }
  if (tiles.length > 1 || hasLabel) {
    const problems: string[] = []
    if (!hasLabel) problems.push('缺少子图编号')
    else {
      if (names.length < tiles.length) problems.push('部分图片跳过编号')
      if (new Set(names).size !== names.length) problems.push('编号重复')
      if (fitted) problems.push(fitted + ' 处编号被缩小')
      if (spec.publisher === 'ACS' && label.sizePt < minPt) problems.push('编号建议至少 ' + minPt + ' pt')
      if (!spec.widths.length && Math.abs(label.sizePt - target.labelPt) > 0.01) problems.push('目标 ' + target.labelPt + ' pt')
      if (requiresLetters(spec)) {
        if (names.some(n => !/^[a-z]+$/.test(n))) problems.push('建议用小写 a、b、c')
        if (label.font === 'Times New Roman') problems.push('建议无衬线字体')
        const same = spec.id === 'ncomms' && editable > 0 && settings.svgText?.enabled
        if (label.sizePt !== (same ? settings.svgText!.sizePt : spec.label)) {
          problems.push(spec.id === 'ncomms' ? '建议与正文图字同字号' : '建议 ' + spec.label + ' pt')
        }
        if (spec.publisher === 'Nature' && (!label.bold || label.italic)) problems.push('请用正体粗体')
      }
      if (label.outside && label.backing === 'none' && label.color.toLowerCase() === settings.backgroundColor.toLowerCase()) {
        problems.push('编号与背景同色')
      }
    }
    add('子图编号', 15, !hasLabel ? 0 : 1 - problems.length / 3,
      problems.join('，') || names.length + ' 个 · ' + label!.sizePt + ' pt · 无重复')
  }
  const notes = placeMarks(doc, layout, assets)
  if (notes.length) {
    const text = notes.filter(n => n.ink.text || n.ink.bar)
    const shapes = notes.filter(n => !n.ink.text)
    const small = text.filter(n => n.ink.fitted).length
    const draft = text.filter(n => !n.ink.bar && (!n.mark.text.trim() || n.mark.text.trim() === '文字')).length
    const bars = notes.filter(n => n.ink.bar)
    const badBars = bars.filter(n => n.ink.bar?.error).length
    const misplaced = bars.filter(n => n.overInset).length
    const mismatch = text.filter(n => Math.abs(n.mark.sizePt - target.textPt) > .01).length
    const thin = shapes.filter(n => spec.publisher === 'ACS' && n.mark.weightPt < .5).length
    const fine = shapes.filter(n => n.mark.weightPt * ppi / 72 < 1).length
    const flat = shapes.filter(({ ink: g, mark: m }) => {
      const w = Math.abs(g.x2 - g.x1), h = Math.abs(g.y2 - g.y1)
      return (m.kind === 'ellipse' || m.kind === 'rect' ? Math.min(w, h) : Math.hypot(w, h)) < .01
    }).length
    const same = text.filter(n => n.mark.fill === 'white' && n.mark.color.toLowerCase() === '#ffffff').length
    const issues = [
      !!draft && draft + ' 处文字可能未填写',
      !!badBars && badBars + ' 处标尺需要调整',
      !!misplaced && misplaced + ' 处标尺与小图重叠',
      !!mismatch && mismatch + ' 处字号与目标 ' + target.textPt + ' pt 不同',
      !!small && small + ' 处文字放不下，已缩小',
      !!same && same + ' 处白字白底',
      !!thin && thin + ' 处细于 0.5 pt',
      !!fine && fine + ' 处线宽不足 1 像素',
      !!flat && flat + ' 处图形太小',
    ].filter(Boolean)
    add('手动标注', 10, 1 - issues.length / 3, issues.join(' · ') ||
      [text.length && text.length + ' 处文字 ' + target.textPt + ' pt', shapes.length && shapes.length + ' 个图形'].filter(Boolean).join(' · '))
    if (doc.annotations?.length) manual.push('整图标注保留在画布的相对位置。更换排版后请复查指向。')
    if (bars.length) manual.push('请核对显微标尺的原始标定与单位。标尺仅对应主图。')
    manual.push('请确认标注与底图对比清晰，未遮挡标尺和实验细节。')
  }
  const empty = doc.settings.rowCounts ? 0 : doc.columns.filter(c => !c.tiles.length).length
  const layoutNotes: string[] = []
  if (empty) layoutNotes.push('有 ' + empty + ' 个空栏')
  if (collisions.length) layoutNotes.push(collisions.length + ' 张可能重叠或越界，' + collisions.slice(0, 2).join('、'))
  add('图格与文字', 15, (empty ? 0 : 1) * (checked ? 1 - collisions.length / checked : 1),
    layoutNotes.join(' · ') || (checked ? '已估算 ' + checked + ' 张主图的文字范围' : '无空栏，文字需目视校对'))
  if (spec.manual) manual.push(spec.manual)
  if (raster.length) manual.push('照片和已栅格化的标注需人工核字号与标尺。' +
    (target.kind === 'mixed' ? '混合图中的位图按照片估算，位图线稿需单独核对。' : ''))
  if (quality.some(q => q.type === 'embedded')) manual.push('SVG 内嵌位图的原生分辨率无法自动确认。')
  if (quality.some(q => q.type === 'pdf')) manual.push('请核对 PDF 原页的字体、字号和内嵌位图清晰度，它们不参与自动检查。')
  if (quality.some(q => q.type === 'svg' && !assets[q.assetId].svg?.texts)) manual.push('无文本的 SVG 可能已转曲，请目视检查。')
  if (quality.some(q => q.insetId)) manual.push('请核对小图取景、引线和遮挡。')
  if (tiles.some(t => t.crop.scale > 1 || t.aspectMode === 'custom')) manual.push('存在构图调整，请复查数据和坐标轴是否被裁掉。')
  if (spec.publisher === 'ACS' && settings.exportFormat !== 'image/tiff') manual.push('单独交图请优先核对 TIFF / PDF 要求。')
  if (isWileyTitle(spec) && target.kind === 'line' && settings.exportFormat !== 'image/tiff') manual.push('位图线稿请选 TIFF。')
  const total = items.reduce((a, row) => a + row.weight, 0)
  const points = items.reduce((a, row) => a + row.points, 0)
  return { score: tiles.length ? Math.round(100 * points / total) : 0, total, points, items, width, height, pixelWidth,
    pixelHeight, ppi, quality, weak, sourcePpi, minEm, manual, conflicts: collisions.length, error }
}
