import { createStore, delMany, get, getMany, keys, setMany } from 'idb-keyval'
import { obsoleteKeys, originalId, originalKey, recordKey, viewId } from './assetKeys.ts'
export { originalKey, recordKey } from './assetKeys.ts'
import type { PhotoAsset, SourceSelection } from '../types/collage.ts'
import { isSvgFile, svgInput, svgMime } from '../engine/svgText.ts'
import { isPdfFile, pdfMime, renderPdfPage, withPdfDocument, type PdfReader } from '../engine/pdfImport.ts'
import { autoTiffWindow, decodeTiff, isTiffFile, isTiffWindow, tiffFramePng, tiffPng } from '../engine/tiffImport.ts'
export type { SourceSelection } from '../types/collage.ts'

export function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('浏览器无法生成图片，请降低输出分辨率')), type, quality)
  })
}

export interface Source {
  image: ImageBitmap | HTMLImageElement | HTMLCanvasElement
  width: number
  height: number
  close: () => void
}

/** Both paths respect the file's EXIF orientation. Fall back for browser-decodable SVGs. */
export async function decodeSource(file: Blob): Promise<Source> {
  // An SVG must remain vector until drawImage at the actual output resolution.
  if (file.type !== svgMime) {
    try {
      const image = await createImageBitmap(file)
      return { image, width: image.width, height: image.height, close: () => image.close() }
    } catch { /* Try the browser's image decoder. */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片缺少尺寸')
    return {
      image, width: image.naturalWidth, height: image.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    }
  } catch {
    URL.revokeObjectURL(url)
    throw new Error('不支持或已损坏的图片')
  }
}

export interface AssetRecord {
  meta: PhotoAsset
  thumbnail: Blob
  transparentPreview?: Blob
}

/** Interpret the original, never a thumbnail. A batch can reuse an open PDF reader
 * or the full-size TIFF already mapped by the dialog without persisting either. */
export async function prepareAsset(file: File, choice: SourceSelection = {},
  prepared?: { related?: string; pdf?: PdfReader; mapped?: { png: Blob; info: NonNullable<PhotoAsset['tiff']> } }): Promise<AssetRecord> {
  if (choice.pdfPage !== undefined && !isPdfFile(file) || choice.tiff && !isTiffFile(file)) {
    throw new Error('原始文件与导入设置不符')
  }
  if (isPdfFile(file)) {
    if (choice.tiff) throw new Error('原始文件与导入设置不符')
    const read = async (reader: PdfReader) => {
      const pdf = await reader.inspect(choice.pdfPage ?? 1)
      const image = await reader.render(pdf.page, 1200)
      return previewRecord(file, { image, width: image.width, height: image.height,
        close: () => { image.width = image.height = 0 } }, { pdf, mimeType: pdfMime }, prepared?.related)
    }
    return prepared?.pdf ? read(prepared.pdf) : withPdfDocument(file, read)
  }
  if (isTiffFile(file)) {
    const mapped = prepared?.mapped
    if (mapped) return previewRecord(file, await decodeSource(mapped.png), { tiff: mapped.info, mimeType: 'image/tiff' }, prepared?.related)
    const frame = await decodeTiff(file, choice.tiff?.page)
    const range = choice.tiff ?? autoTiffWindow(frame)
    const png = await tiffFramePng(frame, range)
    return previewRecord(file, await decodeSource(png),
      { tiff: { ...range, bits: frame.bits, pages: frame.pages }, mimeType: 'image/tiff' }, prepared?.related)
  }
  const svg = isSvgFile(file) ? await svgInput(file) : null
  return previewRecord(file, await decodeSource(svg?.file ?? file),
    svg ? { svg: svg.info, mimeType: svgMime } : { mimeType: file.type || 'image/unknown' })
}

async function previewRecord(file: File, source: Source,
  meta: Pick<PhotoAsset, 'mimeType' | 'svg' | 'pdf' | 'tiff'>, related?: string): Promise<AssetRecord> {
  const canvas = document.createElement('canvas')
  try {
    const { width, height } = source
    const scale = Math.min(1200 / Math.max(width, height), 1)
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('浏览器无法生成缩略图')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source.image, 0, 0, canvas.width, canvas.height)
    let transparentPreview: Blob | undefined
    if (file.type !== 'image/jpeg') {
      // A JPEG cannot represent alpha. Keep a transparent proof only when needed.
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 255) continue
        transparentPreview = await toBlob(canvas, 'image/png')
        ctx.globalCompositeOperation = 'destination-over'
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        break
      }
    }
    const thumbnail = await toBlob(canvas, 'image/jpeg', 0.95)
    return {
      meta: {
        id: viewId(related), name: file.name || '剪贴板图片',
        naturalWidth: meta.pdf?.width ?? width, naturalHeight: meta.pdf?.height ?? height, ...meta,
      },
      thumbnail, transparentPreview,
    }
  } finally {
    source.close()
    canvas.width = canvas.height = 0
  }
}

export function liveAsset(record: AssetRecord): PhotoAsset {
  return { ...record.meta, thumbUrl: URL.createObjectURL(record.transparentPreview ?? record.thumbnail) }
}

export const db = createStore('CollageFlow', 'workspace')
const memory = new Map<string, Blob>()
const validBlob = (value: unknown): value is Blob => value instanceof Blob && value.size > 0

function validRecord(record: AssetRecord | undefined, id: string): record is AssetRecord {
  const meta = record?.meta
  return !!record && meta?.id === id && typeof meta.name === 'string' && !!meta.name
    && typeof meta.mimeType === 'string' && !!meta.mimeType
    && [meta.naturalWidth, meta.naturalHeight].every(n => n > 0 && (meta.pdf ? Number.isFinite(n) : Number.isSafeInteger(n)))
    && (meta.mimeType !== pdfMime || (!!meta.pdf && meta.naturalWidth === meta.pdf.width &&
      meta.naturalHeight === meta.pdf.height && Number.isSafeInteger(meta.pdf.page) &&
      meta.pdf.page >= 1 && meta.pdf.page <= meta.pdf.count))
    && (!meta.tiff || isTiffWindow(meta.tiff))
    && validBlob(record.thumbnail)
    && (record.transparentPreview === undefined || validBlob(record.transparentPreview))
}

export async function putAsset(record: AssetRecord, original: File, persistent: boolean) {
  return putAssets([{ record, original }], persistent)
}

export async function putAssets(entries: { record: AssetRecord; original: File }[], persistent: boolean) {
  if (!entries.length) return
  if (!persistent) {
    for (const { record, original } of entries) memory.set(record.meta.id, original)
    return
  }
  // The first view and file are committed as one pair before more views
  // can be created. A new page or window only needs a preview record.
  const rows: [string, AssetRecord | File][] = []
  for (const { record, original } of entries) {
    const id = record.meta.id
    if (id === originalId(id)) rows.push([originalKey(id), original])
    rows.push([recordKey(id), record])
  }
  await setMany(rows, db)
}

export async function originalBlob(id: string): Promise<Blob> {
  const blob = memory.get(id) ?? await get<Blob>(originalKey(id), db)
  if (!validBlob(blob)) throw new Error('本地原图缺失，请重新导入')
  return blob
}

/** A raster representation for tools requiring a browser image. Never replace
 * the archive original, even if the source has only one page. */
export async function displayBlob(asset: PhotoAsset, pdfEdge = 2400, signal?: AbortSignal) {
  const file = await originalBlob(asset.id)
  signal?.throwIfAborted()
  if (asset.tiff || isTiffFile(file)) return tiffPng(file, asset.tiff, signal)
  if (!asset.pdf) return file
  const image = await renderPdfPage(file, asset.pdf.page, pdfEdge, signal)
  try {
    return await toBlob(image, 'image/png')
  } finally {
    image.width = image.height = 0
  }
}

export async function restoreAssets(ids: string[], retainOriginals: boolean) {
  // One transaction captures each preview with its original, even if the writer
  // subsequently clears the project. Blob handles do not decode source pixels.
  const requests = [...new Set(ids.flatMap(id => [recordKey(id), originalKey(id)]))]
  const values = await getMany<unknown>(requests, db)
  const data = new Map(requests.map((key, i) => [key, values[i]]))
  const assets: PhotoAsset[] = []
  const missing: string[] = []
  for (const id of ids) {
    const record = data.get(recordKey(id)) as AssetRecord | undefined
    const original = data.get(originalKey(id))
    if (!validBlob(original)) { missing.push(id); continue }
    // Recover a thumbnail from the stored selection, never substitute page 1
    // for a missing selection. Older browser-native TIFF records have a meta
    // entry but no window, and can be upgraded using their original pixels.
    const page = record?.meta?.pdf?.page ?? 0
    if ((isPdfFile(original) && (!Number.isSafeInteger(page) || page < 1)) ||
        (isTiffFile(original) && (!record?.meta || (record.meta.tiff !== undefined && !isTiffWindow(record.meta.tiff))))) {
      missing.push(id)
      continue
    }
    if (validRecord(record, id)) {
      try {
        const preview = await decodeSource(record.transparentPreview ?? record.thumbnail)
        preview.close()
        if (isTiffFile(original) && !record.meta.tiff) throw new Error('升级 TIFF 预览')
        if (!record.meta.svg && !record.meta.pdf && !record.meta.tiff && isSvgFile(original)) {
          record.meta.svg = (await svgInput(original)).info
          record.meta.mimeType = svgMime
        }
        assets.push(liveAsset(record))
        continue
      } catch { /* Rebuild an unreadable preview from its original below. */ }
    }
    try {
      const restored = await prepareAsset(original instanceof File ? original
        : new File([original], record?.meta?.name || '恢复的图片', { type: original.type }),
      { pdfPage: record?.meta?.pdf?.page, tiff: record?.meta?.tiff })
      assets.push(liveAsset({ ...restored, meta: { ...restored.meta, id } }))
    } catch { missing.push(id) }
  }
  const byId = Object.fromEntries(assets.map(a => [a.id, a]))
  if (retainOriginals || missing.length) {
    ids.forEach(id => {
      const original = data.get(originalKey(id))
      if (byId[id] && validBlob(original)) memory.set(id, original)
    })
  }
  return { assets: byId, missing }
}

export async function storedKeys() { return new Set(await keys<string>(db)) }

export async function releaseAssets(ids: string[], persistent: boolean, retained: Iterable<string> = []) {
  ids.forEach(id => memory.delete(id))
  if (persistent && ids.length) await delMany(obsoleteKeys(ids, retained), db)
}

export function revokePreview(asset: PhotoAsset) {
  if (asset?.thumbUrl) URL.revokeObjectURL(asset.thumbUrl)
}
