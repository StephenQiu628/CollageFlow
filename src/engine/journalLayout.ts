import type { AssetsMap, CollageDocument, JournalTarget, Settings } from '../types/collage.ts'
import { newTile } from '../types/collage.ts'
import { appendGrid, arrangeGrid } from './grid.ts'
import { defaultLabels } from './labels.ts'
import { figureHeight, isWileyTitle, journalById, requiresLetters } from './journals.ts'
import { journalScore, type PaperReport, type TextCheck } from './journalScore.ts'
import { panels } from './panels.ts'
import { toPixels } from './print.ts'
import { defaultSvgText } from './svgText.ts'
import { typesetNotes } from './annotations.ts'

export type JournalFlow = 'auto' | 'keep' | number
export interface JournalOptions {
  flow: JournalFlow
  number: boolean
  unify: boolean
}
export interface Candidate {
  doc: CollageDocument
  report: PaperReport
  preserve: boolean
  loss: number
}

/** Only an empty canvas draws on the complete pool. A filled canvas is the
 * source of truth, even if an unused revision is present in the library. */
export function journalBase(doc: CollageDocument) {
  if (!doc.poolAssetIds.length || doc.columns.some(c => c.tiles.length)) return doc
  const grid = doc.settings.rowCounts ? doc : arrangeGrid(doc, Math.min(doc.columns.length, doc.poolAssetIds.length))
  return appendGrid(grid, doc.poolAssetIds.map(id => newTile(id)))
}

function styleFor(base: CollageDocument, target: JournalTarget, options: JournalOptions): Settings {
  const spec = journalById(target.id)
  const width = toPixels(target.widthMm, target.ppi)
  const tiff = spec.publisher === 'ACS' || isWileyTitle(spec) || spec.id === 'pj'
  const settings: Settings = {
    ...base.settings, journal: { ...target }, print: { widthMm: target.widthMm, ppi: target.ppi },
    exportMode: 'print', exportWidth: width > 32767 ? base.settings.exportWidth : width,
    exportFormat: tiff ? 'image/tiff' : 'image/png', borderRadius: 0, backgroundColor: '#ffffff',
  }
  if (options.unify) {
    settings.svgText = { ...(settings.svgText ?? defaultSvgText),
      enabled: true, sizePt: target.textPt, font: 'Arial' }
  }
  if (options.number && (panels(base).length > 1 || settings.labels?.enabled)) {
    const l = settings.labels ?? defaultLabels
    settings.labels = { ...l, enabled: true, sizePt: target.labelPt, outside: true,
      corner: 'tl', color: '#000000', backing: 'none', font: 'Arial',
      ...(requiresLetters(spec) && { series: 'lower', wrapper: 'none', bold: true, italic: false, start: 1 }),
    }
  }
  return settings
}

/** Soft preferences only break close calls. Never crop a panel, split a group
 * or discard unused material to improve a score. */
function layoutLoss(doc: CollageDocument, preserve: boolean, original: CollageDocument,
  report: PaperReport, target: JournalTarget) {
  const n = doc.columns.length
  const cells = doc.columns.reduce((sum, c) => sum + c.tiles.length, 0)
  const excess = target.maxHeightMm ? Math.max(0, report.height - figureHeight(target)) : 0
  // A very narrow chart has little space for tick labels. This is an
  // editor preference for choosing a layout, not a publisher requirement.
  const cramped = Math.max(0, 12 - report.minEm) * 1.7
  const tall = Math.max(0, report.height / report.width - 1.65) * 3
  const changes = preserve ? 0 : 1.5 + Math.abs(n - original.columns.length) * 0.8 +
    (original.annotations?.length ? 6 : 0)
  const holes = preserve && (!doc.settings.grid || doc.settings.rowCounts) ? 0 : (Math.ceil(cells / n) * n - cells) * 0.75
  return 100 - report.score + (report.error ? 10_000 : 0) + (excess ? 500 + excess : 0) +
    report.conflicts * 5 + changes + holes + cramped + tall
}

export function compareLayouts(base: CollageDocument, assets: AssetsMap, target: JournalTarget, options: JournalOptions,
  check?: TextCheck) {
  const settings = styleFor(base, target, options)
  const kept = { ...(options.unify ? typesetNotes(base, target.textPt, 'Arial') : base), settings }
  const variants: Candidate[] = []
  function include(doc: CollageDocument, preserve: boolean) {
    const report = journalScore(doc, assets, target, check)
    variants.push({ doc, report, preserve, loss: layoutLoss(doc, preserve, base, report, target) })
  }
  const total = base.columns.reduce((sum, c) => sum + c.tiles.length, 0)
  if (typeof options.flow !== 'number' || !total) include(kept, true)
  if (options.flow !== 'keep') {
    for (let n = 1; n <= Math.min(6, total); n++) {
      if (typeof options.flow === 'number' && n !== options.flow) continue
      const next = arrangeGrid(kept, n)
      if (next !== kept || !variants.length) include(next, false)
    }
  }
  if (!variants.length) include(kept, true)
  const best = variants.reduce((a, b) => b.loss < a.loss ? b : a)
  return { best, variants, before: journalScore(base, assets, target, check) }
}
