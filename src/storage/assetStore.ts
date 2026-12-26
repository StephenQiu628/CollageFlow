import { createStore, delMany, get, getMany, keys, setMany } from 'idb-keyval'
import type { PhotoAsset } from '../types/collage.ts'
import { isSvgFile, svgInput, svgMime } from '../engine/svgText.ts'

export function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('浏览器无法生成图片，请降低输出分辨率')), type, quality)
  })
}

export interface Source {
  image: ImageBitmap | HTMLImageElement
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

export async function prepareAsset(file: File): Promise<AssetRecord> {
  const svg = isSvgFile(file) ? await svgInput(file) : null
  const source = await decodeSource(svg?.file ?? file)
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
        id: crypto.randomUUID(), name: file.name || '剪贴板图片',
        naturalWidth: width, naturalHeight: height, mimeType: svg ? svgMime : file.type || 'image/unknown',
        ...(svg && { svg: svg.info }),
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
const originalKey = (id: string) => 'original:' + id
const recordKey = (id: string) => 'asset:' + id
const validBlob = (value: unknown): value is Blob => value instanceof Blob && value.size > 0

function validRecord(record: AssetRecord | undefined, id: string): record is AssetRecord {
  const meta = record?.meta
  return !!record && meta?.id === id && typeof meta.name === 'string' && !!meta.name
    && typeof meta.mimeType === 'string' && !!meta.mimeType
    && Number.isSafeInteger(meta.naturalWidth) && meta.naturalWidth > 0
    && Number.isSafeInteger(meta.naturalHeight) && meta.naturalHeight > 0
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
  // A whole incoming project is committed in one transaction, before its JSON is selected.
  const rows: [string, AssetRecord | File][] = []
  for (const { record, original } of entries) {
    rows.push([originalKey(record.meta.id), original], [recordKey(record.meta.id), record])
  }
  await setMany(rows, db)
}

export async function originalBlob(id: string): Promise<Blob> {
  const blob = memory.get(id) ?? await get<Blob>(originalKey(id), db)
  if (!validBlob(blob)) throw new Error('本地原图缺失，请重新导入')
  return blob
}

export async function restoreAssets(ids: string[], retainOriginals: boolean) {
  // One transaction captures each preview with its original, even if the writer
  // subsequently clears the project. Blob handles do not decode source pixels.
  const values = await getMany<unknown>(ids.flatMap(id => [recordKey(id), originalKey(id)]), db)
  const assets: PhotoAsset[] = []
  const missing: string[] = []
  for (const [i, id] of ids.entries()) {
    const record = values[2 * i] as AssetRecord | undefined
    const original = values[2 * i + 1]
    if (!validBlob(original)) { missing.push(id); continue }
    if (validRecord(record, id)) {
      try {
        const preview = await decodeSource(record.transparentPreview ?? record.thumbnail)
        preview.close()
        if (!record.meta.svg && isSvgFile(original)) {
          record.meta.svg = (await svgInput(original)).info
          record.meta.mimeType = svgMime
        }
        assets.push(liveAsset(record))
        continue
      } catch { /* Rebuild an unreadable preview from its original below. */ }
    }
    try {
      const restored = await prepareAsset(original instanceof File ? original
        : new File([original], '恢复的图片', { type: original.type }))
      assets.push(liveAsset({ ...restored, meta: { ...restored.meta, id } }))
    } catch { missing.push(id) }
  }
  const byId = Object.fromEntries(assets.map(a => [a.id, a]))
  if (retainOriginals || missing.length) {
    ids.forEach((id, i) => {
      const original = values[2 * i + 1]
      if (byId[id] && validBlob(original)) memory.set(id, original)
    })
  }
  return { assets: byId, missing }
}

export async function storedKeys() { return new Set(await keys<string>(db)) }

export async function releaseAssets(ids: string[], persistent: boolean) {
  ids.forEach(id => memory.delete(id))
  if (persistent && ids.length) await delMany(ids.flatMap(id => [recordKey(id), originalKey(id)]), db)
}

export function revokePreview(asset: PhotoAsset) {
  if (asset?.thumbUrl) URL.revokeObjectURL(asset.thumbUrl)
}
