import { useEffect, useMemo, useState } from 'react'
import type { AssetsMap, CollageDocument, Settings } from '../types/collage.ts'
import { originalBlob } from '../storage/assetStore.ts'
import { computeLayout } from '../engine/layout.ts'
import { computeImageDrawRect } from '../engine/cropMath.ts'
import { labelMap } from '../engine/labels.ts'
import { panels } from '../engine/panels.ts'
import { buildSvg, svgStyle } from '../engine/svgText.ts'
import { reviewText } from '../engine/textReview.ts'

interface Row { tileId: string; name: string; summary: string; target?: string }
interface Result { doc: CollageDocument; rows: Row[]; count: number }

/** Check each placed main panel once at its final scale. A new placement or
 * export width invalidates an old report. Ignore temporary settings like quality. */
export function useSvgReview(doc: CollageDocument, assets: AssetsMap, settings?: Settings) {
  const [report, setReport] = useState<Result>()
  const mm = settings?.print?.widthMm
  const source = useMemo(() => {
    if (!mm || mm === doc.settings.print?.widthMm) return doc
    return { ...doc, settings: { ...doc.settings, print: { widthMm: mm, ppi: 300 } } }
  }, [doc, mm])
  const enabled = !!settings?.svgText?.enabled
  useEffect(() => {
    if (!enabled) return
    let live = true
    const check = async () => {
      const rows: Row[] = []
      const labels = labelMap(source)
      const layout = computeLayout(source, assets)
      let count = 0
      for (const tile of panels(source, 'row')) {
        if (!live) return
        const asset = assets[tile.assetId]
        if (!asset.svg?.texts || tile.keepSvgText) continue
        const rect = layout.tiles[tile.id]
        const draw = computeImageDrawRect(rect.width, rect.height, asset.naturalWidth, asset.naturalHeight, tile.crop)
        const style = svgStyle(asset, tile, draw.imageWidth, source.settings)
        if (!style) continue
        const name = [labels[tile.id], asset.name].filter(Boolean).join(' ')
        count++
        try {
          const text = await (await originalBlob(asset.id)).text()
          if (!live) return
          const { targets } = buildSvg(text, asset, style, true)
          const result = reviewText(targets)
          const summary = result.summary || (targets.length < asset.svg.texts ? '部分文字需要手动核对' : '')
          if (summary) rows.push({ name, tileId: tile.id, summary, target: result.issues[0]?.id })
        } catch {
          rows.push({ name, tileId: tile.id, summary: '无法检查，请核对原图' })
        }
      }
      if (live) setReport({ doc: source, rows, count })
    }
    const timer = window.setTimeout(check, 180)
    return () => { live = false; clearTimeout(timer) }
  }, [source, assets, enabled])
  return enabled && report?.doc === source ? report : undefined
}
