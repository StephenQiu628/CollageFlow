import type { Annotation, CollageDocument, CropState, PhotoTile, Settings } from '../types/collage.ts'
import { journalById } from '../engine/journals.ts'
import { validRowCounts } from '../engine/rows.ts'

const validNumber = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max
const fraction = (v: number) => validNumber(v, 0, 1)
const validId = (id: string) => typeof id === 'string' && id.length > 0 && !Object.hasOwn(Object.prototype, id)
const validColor = (v: string) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const optionalFlag = (v: unknown) => v === undefined || typeof v === 'boolean'
const validFont = (v: string) => ['Arial', 'Times New Roman', 'Helvetica'].includes(v)
const validCrop = (c: CropState) => c && [0, 90, 180, 270].includes(c.rotation)
  && validNumber(c.scale, 1, 3) && validNumber(c.panX, -1, 1) && validNumber(c.panY, -1, 1)

export function validSettings(s: Settings) {
  if (!s || !optionalFlag(s.grid)) return false
  if (s.rowCounts !== undefined && (!s.grid || !validRowCounts(s.rowCounts))) return false
  const { print, exportMode, labels: l, svgText: v } = s
  const j = s.journal
  if (j !== undefined && (!j || typeof j.id !== 'string' || !/^[a-z0-9-]{1,48}$/.test(j.id)
    || !['photo','mixed','line','color','gray'].includes(j.kind)
    || (journalById(j.id).id === j.id && !journalById(j.id).kinds[j.kind])
    || !validNumber(j.widthMm, 10, 1000) || !validNumber(j.maxHeightMm, 0, 2000)
    || !Number.isInteger(j.captionLines) || !validNumber(j.captionLines, 0, 40)
    || !Number.isInteger(j.ppi) || !validNumber(j.ppi, 1, 65535)
    || !validNumber(j.textPt, 3, 36) || !validNumber(j.labelPt, 3, 36))) return false
  if (exportMode !== undefined && !['pixels', 'print'].includes(exportMode)) return false
  if (print !== undefined && (!print || !validNumber(print.widthMm, 10, 1000) ||
    !Number.isInteger(print.ppi) || !validNumber(print.ppi, 1, 65535))) return false
  if (l !== undefined && (!l || !['lower', 'upper', 'number', 'roman', 'roman-upper'].includes(l.series)
    || !['none', 'round', 'square', 'dot', 'right'].includes(l.wrapper) || !['row', 'column'].includes(l.order)
    || !Number.isInteger(l.start) || !validNumber(l.start, 1, 3999) || !validNumber(l.sizePt, 3, 36)
    || !validFont(l.font) || ![l.enabled, l.bold, l.italic, l.outside].every(v => typeof v === 'boolean')
    || !['tl', 'tr', 'bl', 'br'].includes(l.corner) || !validNumber(l.inset, 0, 64)
    || !validColor(l.color) || !['none', 'white', 'black'].includes(l.backing))) return false
  if (v !== undefined && (!v || !optionalFlag(v.spacing) || typeof v.enabled !== 'boolean' || !validNumber(v.sizePt, 3, 36)
    || (v.mode !== undefined && !['uniform', 'relative', 'flat'].includes(v.mode))
    || (v.font !== 'original' && !validFont(v.font)))) return false
  return s.canvasWidth === 1200 && validNumber(s.gap, 0, 64) && validNumber(s.padding, 0, 100)
    && validNumber(s.borderRadius, 0, 48) && validColor(s.backgroundColor)
    && ['image/png', 'image/jpeg', 'image/webp', 'image/tiff'].includes(s.exportFormat)
    && validNumber(s.exportQuality, 0.1, 1) && Number.isInteger(s.exportWidth)
    && validNumber(s.exportWidth, 1, 32767)
}

function validAnnotations(marks: Annotation[] | undefined, ids: Set<string>, local = false) {
  if (marks === undefined) return true
  if (!Array.isArray(marks)) return false
  for (const m of marks) {
    if (!m || !validId(m.id) || ids.has(m.id) ||
      !['line','arrow','double','ellipse','rect','text'].includes(m.kind) ||
      !optionalFlag(m.circle) || (m.circle && m.kind !== 'ellipse') ||
      ![m.x1,m.y1,m.x2,m.y2].every(fraction) || !validColor(m.color) ||
      !validNumber(m.weightPt, 0.25, 12) || !['solid','dash','dot','dash-dot'].includes(m.dash) ||
      !['none','white','tint'].includes(m.fill) || typeof m.text !== 'string' || m.text.length > 400 ||
      !validNumber(m.sizePt, 3, 72) || !validFont(m.font) || typeof m.bold !== 'boolean' || typeof m.italic !== 'boolean') return false
    const bar = m.calibration
    if (bar !== undefined && (!local || !bar || m.kind !== 'line' || m.dash !== 'solid' ||
      !validNumber(bar.pixels, 1, 1e9) || !validNumber(bar.distance, 1e-8, 1e8) ||
      !validNumber(bar.length, 1e-8, 1e8) || !['nm', 'μm', 'mm', 'cm'].includes(bar.unit))) return false
    ids.add(m.id)
  }
  return true
}

function validTile(t: PhotoTile, pool: Set<string>, ids: Set<string>, child = false): boolean {
  if (!t || !validId(t.id) || ids.has(t.id) || !pool.has(t.assetId) || !validCrop(t.crop)
    || !optionalFlag(t.keepSvgText)) return false
  ids.add(t.id)
  if (!validAnnotations(t.annotations, ids, true)) return false
  const adjust = t.svgAdjust
  if (adjust !== undefined) {
    if (!adjust || !validNumber(adjust.margin, 0, 30) || !adjust.offsets ||
      typeof adjust.offsets !== 'object' || Array.isArray(adjust.offsets)) return false
    for (const [key, delta] of Object.entries(adjust.offsets)) {
      if (!/^(0|[1-9]\d{0,7})$/.test(key) || !delta || !validNumber(delta.x, -1, 1) ||
        !validNumber(delta.y, -1, 1)) return false
    }
  }
  const { label: l, split, insets } = t
  if (l !== undefined && (!l || typeof l !== 'object' || Array.isArray(l) || !optionalFlag(l.hidden)
    || (l.text !== undefined && (typeof l.text !== 'string' || l.text.length > 24 || /[\r\n]/.test(l.text)))
    || (l.position !== undefined && (!l.position || !fraction(l.position.x) || !fraction(l.position.y))))) return false
  if (split !== undefined && (child || !split || !['horizontal', 'vertical'].includes(split.direction)
    || !validNumber(split.share, 0.15, 0.85) || !validTile(split.second, pool, ids, true))) return false
  if (insets !== undefined) {
    if (!Array.isArray(insets)) return false
    for (const i of insets) {
      if (!i || !validId(i.id) || ids.has(i.id) || (i.assetId !== undefined && !pool.has(i.assetId))
        || ![i.x, i.y, i.focusX, i.focusY].every(fraction) || !validNumber(i.size, 0.1, 0.9)
        || !validNumber(i.zoom, 1, 12) || !validNumber(i.weight, 0, 8) || !validColor(i.stroke)
        || typeof i.guide !== 'boolean' || !optionalFlag(i.keepSvgText)) return false
      ids.add(i.id)
    }
  }
  return t.aspectMode === 'original' || (t.aspectMode === 'custom'
    && Number.isFinite(t.customAspectRatio) && t.customAspectRatio! > 0)
}

/** Reject broken or future versions before allowing any autosave or collection.
 * All paper-specific fields are optional so existing v1 projects open unchanged. */
export function parseDocument(json: string): CollageDocument {
  const d: CollageDocument = JSON.parse(json)
  const invalid = new Error('无法完整读取本地工程，已停止自动保存')
  if (d?.version !== 1 || !Array.isArray(d.columns) || !validNumber(d.columns.length, 1, 6)
    || !validSettings(d.settings) || !Array.isArray(d.poolAssetIds) || !d.poolAssetIds.every(validId)) throw invalid
  const pool = new Set(d.poolAssetIds)
  if (pool.size !== d.poolAssetIds.length) throw invalid
  const ids = new Set<string>()
  if (!validAnnotations(d.annotations, ids)) throw invalid
  for (const c of d.columns) {
    if (!c || !validId(c.id) || ids.has(c.id) || !validNumber(c.widthWeight, 0.0001, 1000)
      || !Array.isArray(c.tiles)) throw invalid
    ids.add(c.id)
    for (const t of c.tiles) if (!validTile(t, pool, ids)) throw invalid
  }
  return d
}
