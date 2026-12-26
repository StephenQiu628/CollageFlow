import { useEffect, useLayoutEffect, useState } from 'react'
import type { Inset, PhotoAsset, PhotoTile } from '../types/collage.ts'
import { displayBlob } from '../storage/assetStore.ts'
import { useEditor } from '../state/editor.ts'
import { svgMime, svgPlacement, svgStyle } from '../engine/svgText.ts'

/** Retain the current URL while a new proof is being typeset. Swap the URL
 * during layout, then release the previous one after its <img> has switched. */
export function useImageUrl(blob: Blob | undefined) {
  const [url, setUrl] = useState<string>()
  useLayoutEffect(() => {
    if (!blob) { setUrl(undefined); return }
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => { window.setTimeout(() => URL.revokeObjectURL(next), 0) }
  }, [blob])
  return blob ? url : undefined
}

/** Active bitmaps get their full-resolution preview. All SVGs use a per-placement
 * vector proof. Skip intermediate resizes in a gesture and never show a stale asset. */
export function usePhotoPreview(asset: PhotoAsset, active: boolean, displayWidth: number, tile: PhotoTile, inset?: Inset) {
  const [detail, setDetail] = useState<{ id: string; blob: Blob }>()
  const settings = useEditor(s => s.doc.settings)
  const svg = asset.mimeType === svgMime
  const enabled = active || svg
  const style = svgStyle(asset, tile, displayWidth, settings, inset)
  const fontPx = style && Number(style.fontPx.toPrecision(9))
  const font = style?.font
  const mode = style?.mode
  const spacing = !!style?.spacing
  const adjust = style?.adjust
  const textZoom = style?.textZoom ?? 1
  useEffect(() => {
    if (!enabled) { setDetail(undefined); return }
    let alive = true
    const abort = new AbortController()
    const update = async () => {
      try {
        const original = await displayBlob(asset, 2400, abort.signal)
        if (!alive) return
        const blob = svg ? await svgPlacement(original, asset, font && fontPx ? { font, fontPx, mode, spacing, adjust, textZoom } : undefined) : original
        if (alive) setDetail({ id: asset.id, blob })
      } catch {
        if (alive) setDetail(undefined) // Export errors never silently substitute a preview.
      }
    }
    const timer = window.setTimeout(update, svg && useEditor.getState().initial ? 70 : 0)
    return () => { alive = false; abort.abort(); clearTimeout(timer) }
  }, [enabled, asset, svg, fontPx, font, mode, spacing, adjust, textZoom])
  const url = useImageUrl(enabled && detail?.id === asset.id ? detail.blob : undefined)
  return url ?? asset.thumbUrl
}
