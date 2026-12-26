import { useEffect, useMemo, useState } from 'react'
import type { AssetsMap, CollageDocument, Settings } from '../types/collage.ts'
import { journalScore, type PaperReport, type TextCheck } from '../engine/journalScore.ts'
import type { useSvgReview } from './useSvgReview.ts'
import { panels } from '../engine/panels.ts'
import { exportPlan } from '../engine/exportPlan.ts'
import { renderCanvas } from '../engine/exportCanvas.ts'
import { buildSvg, svgStyle } from '../engine/svgText.ts'
import { reviewText } from '../engine/textReview.ts'
import { originalBlob } from '../storage/assetStore.ts'
import { useImageUrl } from './useDetailPreview.ts'

/** Reuse the current preflight rather than parsing every chart again. Never
 * show a provisional perfect score while text bounds are still unknown. */
export function useJournalScore(doc: CollageDocument, assets: AssetsMap, settings: Settings | undefined,
  review: ReturnType<typeof useSvgReview>) {
  return useMemo(() => {
    if (!settings?.journal || !doc.columns.some(c => c.tiles.length)) return
    if (settings.svgText?.enabled && !review && panels(doc).some(t =>
      !t.keepSvgText && assets[t.assetId]?.svg?.texts)) return
    const warnings = new Map(review?.rows.map(row => [row.tileId, row.summary]))
    return journalScore({ ...doc, settings }, assets, settings.journal, (_, tile) => warnings.get(tile.id) ?? '')
  }, [doc, assets, settings, review])
}

/** Scope originals and text metrics to a single comparison, including all
 * layout candidates. Never put image bytes in the document or the score. */
export function useTextCheck(base: CollageDocument, assets: AssetsMap) {
  const [check, setCheck] = useState<TextCheck>()
  useEffect(() => {
    let live = true
    const sources = new Map<string, string>()
    const metrics = new Map<string, string>()
    const load = async () => {
      const ids = new Set(panels(base).filter(t => !t.keepSvgText && assets[t.assetId].svg?.texts).map(t => t.assetId))
      for (const id of ids) {
        if (!live) return
        try { sources.set(id, await (await originalBlob(id)).text()) } catch { /* report below */ }
      }
      const check: TextCheck = (doc, tile, width) => {
        const asset = assets[tile.assetId]
        const style = svgStyle(asset, tile, width, doc.settings)
        const source = sources.get(asset.id)
        if (!source || !style) return '文字需人工核对'
        const key = JSON.stringify([tile.id, style.fontPx.toPrecision(8), style.font, style.mode, style.spacing])
        if (metrics.has(key)) return metrics.get(key)!
        try {
          const { targets } = buildSvg(source, asset, style, true)
          const warning = reviewText(targets).summary || (targets.length < asset.svg!.texts ? '部分文字需复查' : '')
          if (metrics.size > 1500) metrics.clear()
          metrics.set(key, warning)
          return warning
        } catch { return '无法检查文字' }
      }
      if (live) setCheck(() => check)
    }
    void load()
    return () => { live = false }
  }, [base, assets])
  return check
}

export function usePaperPreview(doc: CollageDocument | undefined, assets: AssetsMap, report?: PaperReport) {
  const [result, setResult] = useState<{ doc: CollageDocument; image?: Blob }>()
  useEffect(() => {
    if (!doc || !report || !report.height) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const width = Math.max(1, Math.min(1080, Math.round(1200 * report.width / report.height)))
        const preview = exportPlan(doc, assets, width, 'image/png')
        const image = await renderCanvas(preview, { ...doc.settings, exportFormat: 'image/png' }, signal, () => {})
        if (!signal.aborted) setResult({ doc, image })
      } catch {
        if (!signal.aborted) setResult({ doc })
      }
    }, 70)
    return () => { clearTimeout(timer); controller.abort() }
  }, [doc, assets, report])
  const url = useImageUrl(result?.image)
  return { url, pending: result?.doc !== doc }
}
