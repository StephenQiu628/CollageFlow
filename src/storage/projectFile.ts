import type { AssetsMap, CollageDocument, SourceSelection } from '../types/collage.ts'
import { pdfMime } from '../engine/pdfImport.ts'
import { isTiffWindow } from '../engine/tiffImport.ts'
import { panels } from '../engine/panels.ts'
import { parseDocument } from './documentCodec.ts'

/** .collageflow v1, big-endian integers.
 * CLGF | uint16 version | uint16 reserved | uint32 JSON byte count | uint32 JSON CRC-32
 * UTF-8 {doc, files, blobs}, followed by the original bytes in blobs[] order.
 * files[] mirrors the pool, with zero-based blob indexes for identical imports.
 * CRC-32 detects accidental damage. It does not authenticate a sender.
 */
const MAGIC = 0x434c4746
const VERSION = 1
const HEADER = 16
const MAX_JSON = 8 * 1024 * 1024
const BLOCK = 1024 * 1024
const MIME = 'application/vnd.collageflow.project'

type Entry = SourceSelection & { id: string; name: string; type: string; blob: number }
type Content = { size: number; crc32: number }
type Manifest = { doc: CollageDocument; files: Entry[]; blobs: Content[] }

const invalid = () => new Error('工程文件不完整或已损坏，请重新选择备份')
const invalidName = () => new Error('素材文件名无效，不能包含路径或控制字符')
const tooLarge = () => new Error('工程清单超过 8 MiB，请减少素材或图块数量')

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

function crc32(bytes: Uint8Array, previous = 0) {
  let value = ~previous
  for (let i = 0; i < bytes.length; i++) value = (value >>> 8) ^ table[(value ^ bytes[i]) & 255]
  return ~value >>> 0
}

const chunk = async (blob: Blob, offset: number) =>
  new Uint8Array(await blob.slice(offset, offset + BLOCK).arrayBuffer())

async function checksum(blob: Blob) {
  let crc = 0
  for (let pos = 0; pos < blob.size; pos += BLOCK) crc = crc32(await chunk(blob, pos), crc)
  return crc
}

/** Equal sizes and checksums identify candidates only. Compare every byte before sharing storage. */
async function equalContent(a: Blob, b: Blob) {
  if (a === b) return true
  for (let pos = 0; pos < a.size; pos += BLOCK) {
    const left = await chunk(a, pos)
    const right = await chunk(b, pos)
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  }
  return true
}

function safeName(name: string) {
  return typeof name === 'string' && name.length <= 512 && name.trim() !== '' &&
    !/^[.]{1,2}$/.test(name.trim()) && !/[\\/:\x00-\x1f\x7f]/.test(name)
}
const imageType = (type: string) => typeof type === 'string' && /^image\/[a-z0-9][a-z0-9.+_-]{0,126}$/.test(type)

/** Validate and project only the page/window. Dimensions and rotation are
 * always calculated from the original bytes at import time. */
function sourceChoice(type: string, { pdfPage, tiff }: SourceSelection): SourceSelection {
  if (type === pdfMime) {
    if (!Number.isSafeInteger(pdfPage) || pdfPage! < 1 || tiff !== undefined) throw invalid()
    return { pdfPage }
  }
  if (!imageType(type) || pdfPage !== undefined) throw invalid()
  if (tiff === undefined) return {} // Old, browser-decodable TIFFs had no window.
  if (type !== 'image/tiff' || !isTiffWindow(tiff)) throw invalid()
  return { tiff: { page: tiff.page, black: tiff.black, white: tiff.white } }
}

// Explicitly project the v1 document. The live store may contain URLs, UI
// fields or local data which must never be included as incidental metadata.
const tileFields = ['id', 'assetId', 'aspectMode', 'customAspectRatio', 'crop', 'label', 'split', 'insets',
  'keepSvgText', 'svgAdjust', 'annotations']
const fields: Record<string, string[]> = {
  doc: ['version', 'columns', 'poolAssetIds', 'settings', 'annotations'],
  annotations: ['id','kind','circle','calibration','x1','y1','x2','y2','color','weightPt','dash','fill','text','sizePt','font','bold','italic'],
  calibration: ['pixels', 'distance', 'length', 'unit'],
  columns: ['id', 'widthWeight', 'tiles'],
  tiles: tileFields, second: tileFields,
  crop: ['scale', 'panX', 'panY', 'rotation'],
  label: ['text', 'hidden', 'position'],
  position: ['x', 'y'],
  split: ['direction', 'share', 'second'],
  insets: ['id', 'assetId', 'x', 'y', 'size', 'zoom', 'focusX', 'focusY', 'stroke', 'weight', 'guide', 'keepSvgText'],
  settings: ['canvasWidth', 'gap', 'padding', 'borderRadius', 'backgroundColor', 'exportWidth',
    'exportFormat', 'exportQuality', 'grid', 'rowCounts', 'print', 'exportMode', 'labels', 'svgText', 'journal'],
  journal: ['id', 'kind', 'widthMm', 'maxHeightMm', 'captionLines', 'ppi', 'textPt', 'labelPt'],
  print: ['widthMm', 'ppi'],
  labels: ['enabled', 'series', 'wrapper', 'order', 'start', 'sizePt', 'font', 'bold', 'italic', 'corner',
    'outside', 'inset', 'color', 'backing'],
  svgText: ['enabled', 'sizePt', 'font', 'spacing', 'mode'],
  svgAdjust: ['margin', 'offsets'],
}

function project(value: unknown, key: string, depth = 0): unknown {
  if (depth > 16) throw invalid()
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(item => project(item, key, depth + 1))
  const data = value as Record<string, unknown>
  const keys = key === 'offsets' ? Object.keys(data) : fields[key]
  if (!keys || (key === 'offsets' && keys.some(k => !/^\d+$/.test(k)))) throw invalid()
  return Object.fromEntries(keys.filter(k => Object.hasOwn(data, k)).map(k =>
    [k, project(data[k], key === 'offsets' ? 'position' : k, depth + 1)]))
}

function checkedDocument(input: unknown) {
  try {
    const doc = parseDocument(JSON.stringify(project(input, 'doc')))
    if (!doc.poolAssetIds.every(safeName) || doc.columns.some(c => !safeName(c.id))) throw invalid()
    if (doc.annotations?.some(m => !safeName(m.id))) throw invalid()
    for (const t of panels(doc)) {
      if (!safeName(t.id) || t.insets?.some(i => !safeName(i.id)) || t.annotations?.some(m => !safeName(m.id))) throw invalid()
    }
    return doc
  } catch {
    throw new Error('工程数据无效或缺少素材引用，请检查工程版本与备份')
  }
}

export async function createProjectFile(
  doc: CollageDocument, assets: AssetsMap, read: (id: string) => Promise<Blob>,
): Promise<Blob> {
  const manifest: Manifest = { doc: checkedDocument(doc), files: [], blobs: [] }
  const originals: Blob[] = []
  const checksums = new Map<Blob, number>()
  const candidates = new Map<string, number[]>()
  for (const id of manifest.doc.poolAssetIds) {
    const asset = assets[id]
    if (asset?.id !== id) throw new Error('备份缺少素材信息，请重新导入原图')
    if (!safeName(asset.name)) throw invalidName()
    const original = await read(id)
    if (!(original instanceof Blob) || original.size <= 0) throw new Error('备份缺少原图或原图为空')
    const mime = asset.mimeType.toLowerCase().split(';')[0].trim()
    const type = mime === pdfMime || imageType(mime) ? mime : 'image/unknown'
    const selection = sourceChoice(type, { pdfPage: asset.pdf?.page, tiff: asset.tiff })
    const size = original.size
    const crc = checksums.get(original) ?? await checksum(original)
    checksums.set(original, crc)
    const key = size + '/' + crc
    const matches = candidates.get(key) ?? []
    let blob = -1
    for (const index of matches) {
      if (await equalContent(originals[index], original)) { blob = index; break }
    }
    if (blob === -1) {
      blob = originals.length
      originals.push(original)
      manifest.blobs.push({ size, crc32: crc })
      matches.push(blob)
      candidates.set(key, matches)
    }
    manifest.files.push({ id, name: asset.name, type, blob, ...selection })
  }
  const json = new TextEncoder().encode(JSON.stringify(manifest))
  if (json.byteLength > MAX_JSON) throw tooLarge()
  const header = new DataView(new ArrayBuffer(HEADER))
  header.setUint32(0, MAGIC)
  header.setUint16(4, VERSION)
  header.setUint32(8, json.byteLength)
  header.setUint32(12, crc32(json))
  return new Blob([header, json, ...originals], { type: MIME })
}

export async function readProjectFile(file: Blob): Promise<{
  doc: CollageDocument; files: File[]; choices?: SourceSelection[]
}> {
  if (!(file instanceof Blob) || file.size < HEADER) throw invalid()
  const header = new DataView(await file.slice(0, HEADER).arrayBuffer())
  if (header.getUint32(0) !== MAGIC) throw new Error('请选择 .collageflow 工程文件')
  if (header.getUint16(4) !== VERSION || header.getUint16(6) !== 0) throw new Error('暂不支持此工程文件版本')
  const length = header.getUint32(8)
  if (length > MAX_JSON) throw tooLarge()
  let pos = HEADER + length
  if (!length || pos > file.size) throw invalid()
  const json = new Uint8Array(await file.slice(HEADER, pos).arrayBuffer())
  if (crc32(json) !== header.getUint32(12)) throw invalid()
  let data: Manifest
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json))
  } catch { throw invalid() }
  if (!Array.isArray(data?.files) || !Array.isArray(data.blobs)) throw invalid()
  const doc = checkedDocument(data.doc)
  if (data.files.length !== doc.poolAssetIds.length || data.blobs.length > data.files.length) throw invalid()
  const used = new Set<number>()
  const choices: SourceSelection[] = []
  for (const [index, entry] of data.files.entries()) {
    if (!entry || entry.id !== doc.poolAssetIds[index] ||
      !Number.isInteger(entry.blob) || entry.blob < 0 || entry.blob >= data.blobs.length) throw invalid()
    choices.push(sourceChoice(entry.type, entry))
    if (!safeName(entry.name)) throw invalidName()
    used.add(entry.blob)
  }
  if (used.size !== data.blobs.length) throw invalid()
  // Check the entire directory before reading the first source. No image decoding here.
  const originals: Blob[] = []
  for (const entry of data.blobs) {
    if (!entry || !Number.isSafeInteger(entry.size) || entry.size < 1 || entry.size > file.size - pos ||
      !Number.isInteger(entry.crc32) || entry.crc32 < 0 || entry.crc32 > 0xffffffff) throw invalid()
    originals.push(file.slice(pos, pos + entry.size))
    pos += entry.size
  }
  if (pos !== file.size) throw invalid()
  for (const [i, original] of originals.entries()) {
    if (await checksum(original) !== data.blobs[i].crc32) throw new Error('工程中的原图校验失败，请重新选择备份')
  }
  // Reuse file identity only for the same verified archive entry. Matching
  // names or checksums alone are insufficient evidence of a shared file.
  const sources = new Map<string, File>()
  const files = data.files.map(({ name, type, blob }) => {
    const key = JSON.stringify([blob, type, name])
    const source = sources.get(key) ?? new File([originals[blob]], name, { type })
    sources.set(key, source)
    return source
  })
  return { doc, files, ...(choices.some(c => c.pdfPage || c.tiff) && { choices }) }
}

/** Work on an isolated, validated copy so the active document remains undoable. */
export function rebindAssets(doc: CollageDocument, newIds: string[]): CollageDocument {
  const next = checkedDocument(doc)
  const old = new Set(next.poolAssetIds)
  // Copy first so sparse entries are checked just like explicit missing IDs.
  const ids = [...newIds]
  if (ids.length !== old.size || new Set(ids).size !== old.size ||
    ids.some(id => !safeName(id) || Object.hasOwn(Object.prototype, id) || old.has(id))) {
    throw new Error('新素材编号缺失或重复，未替换当前工程')
  }
  const map = new Map(next.poolAssetIds.map((id, i) => [id, ids[i]]))
  next.poolAssetIds = ids
  for (const tile of panels(next)) {
    tile.assetId = map.get(tile.assetId)!
    for (const inset of tile.insets ?? []) if (inset.assetId) inset.assetId = map.get(inset.assetId)!
  }
  return next
}
