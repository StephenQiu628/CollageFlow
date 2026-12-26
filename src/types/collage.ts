import type { PdfPageInfo } from '../engine/pdfImport.ts'
import type { TiffFrame, TiffWindow } from '../engine/tiffImport.ts'

/** The original bytes stay intact. Only these decisions travel in the archive. */
export interface SourceSelection {
  pdfPage?: number
  tiff?: TiffWindow
}

export interface PhotoAsset {
  id: string
  name: string
  naturalWidth: number
  naturalHeight: number
  mimeType: string
  /** A count of SVG elements, never the artwork itself. */
  svg?: { texts: number; embedded: boolean; complex: boolean; plot?: boolean }
  /** With PDF, natural dimensions are unrounded physical points, not thumbnail pixels. */
  pdf?: PdfPageInfo
  tiff?: TiffWindow & Pick<TiffFrame, 'bits' | 'pages'>
  /** A temporary object URL. Never saved in the document or metadata. */
  thumbUrl?: string
}

export function assetDimensions(a: PhotoAsset) {
  const size = (n: number) => a.pdf ? +n.toFixed(2) : n
  return size(a.naturalWidth) + ' × ' + size(a.naturalHeight) + (a.pdf ? ' pt' : ' px')
}

export function assetCaption(a: PhotoAsset) {
  if (a.pdf) return 'PDF · ' + a.pdf.page + '/' + a.pdf.count
  if (a.tiff) return a.tiff.bits + ' 位 TIFF' + (a.tiff.pages > 1 ? ' · ' + a.tiff.page + '/' + a.tiff.pages : '')
  return ''
}

export function assetName(a: PhotoAsset) {
  const page = a.pdf?.page ?? a.tiff?.page
  return page && (a.pdf?.count ?? a.tiff?.pages ?? 1) > 1 ? 'P' + page + ' · ' + a.name : a.name
}

export type AssetsMap = Readonly<Record<string, PhotoAsset>>

export interface CropState {
  scale: number
  panX: number
  panY: number
  rotation: 0 | 90 | 180 | 270
}

export interface PhotoTile {
  id: string
  assetId: string
  aspectMode: 'original' | 'custom'
  customAspectRatio?: number
  crop: CropState
  label?: { text?: string; hidden?: boolean; position?: { x: number; y: number } }
  split?: { direction: 'horizontal' | 'vertical'; share: number; second: PhotoTile }
  insets?: Inset[]
  keepSvgText?: boolean
  svgAdjust?: SvgAdjust
  annotations?: Annotation[]
}

export interface SvgAdjust {
  margin: number
  /** Keys are zero-based source text indices, values are fractions of the viewport. */
  offsets: Record<string, { x: number; y: number }>
}

export interface Inset {
  id: string
  /** Absence means the source is a region in the visible photo. */
  assetId?: string
  x: number
  y: number
  size: number
  zoom: number
  focusX: number
  focusY: number
  stroke: string
  weight: number
  guide: boolean
  /** Linked zooms magnify the parent's text, independent photos retain the source font. */
  keepSvgText?: boolean
}

export type Typeface = 'Arial' | 'Times New Roman' | 'Helvetica'
export type AnnotationKind = 'line' | 'arrow' | 'double' | 'ellipse' | 'rect' | 'text'
export type AnnotationTool = AnnotationKind | 'circle'
/** An explicit square-pixel calibration from the original micrograph.
 * 'pixels' native pixels represent 'distance' in 'unit'. */
export interface Calibration {
  pixels: number
  distance: number
  length: number
  unit: 'nm' | 'μm' | 'mm' | 'cm'
}
export interface Annotation {
  id: string
  kind: AnnotationKind
  circle?: boolean
  calibration?: Calibration
  /** Endpoints or opposite corners, as fractions of the containing frame.
   * Text uses the first point as its top-left anchor. */
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
  weightPt: number
  dash: 'solid' | 'dash' | 'dot' | 'dash-dot'
  fill: 'none' | 'white' | 'tint'
  text: string
  sizePt: number
  font: Typeface
  bold: boolean
  italic: boolean
}
export interface PanelLabels {
  enabled: boolean
  series: 'lower' | 'upper' | 'number' | 'roman' | 'roman-upper'
  wrapper: 'none' | 'round' | 'square' | 'dot' | 'right'
  order: 'row' | 'column'
  start: number
  sizePt: number
  font: Typeface
  bold: boolean
  italic: boolean
  corner: 'tl' | 'tr' | 'bl' | 'br'
  outside: boolean
  inset: number
  color: string
  backing: 'none' | 'white' | 'black'
}

export interface SvgText {
  enabled: boolean
  sizePt: number
  font: 'original' | Typeface
  spacing?: boolean
  /** Default: one size for each label, retaining relative sizes within it. */
  mode?: 'uniform' | 'relative' | 'flat'
}

export interface Column {
  id: string
  widthWeight: number
  tiles: PhotoTile[]
}

/** Store the actual targets so a saved figure can be checked against the same
 * numbers after changing the canvas. Zero height means no stated height limit. */
export interface JournalTarget {
  id: string
  kind: 'photo' | 'mixed' | 'line' | 'color' | 'gray'
  widthMm: number
  maxHeightMm: number
  captionLines: number
  ppi: number
  textPt: number
  labelPt: number
}

export interface CollageDocument {
  version: 1
  annotations?: Annotation[]
  columns: Column[]
  /** Library order, including used assets. Usage counts are derived from the tiles. */
  poolAssetIds: string[]
  settings: {
    canvasWidth: number
    gap: number
    padding: number
    borderRadius: number
    backgroundColor: string
    exportWidth: number
    exportFormat: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/tiff'
    exportQuality: number
    grid?: boolean
    /** Per-row capacities (1–6 plot groups). The last capacity repeats. */
    rowCounts?: number[]
    print?: { widthMm: number; ppi: number }
    exportMode?: 'pixels' | 'print'
    labels?: PanelLabels
    svgText?: SvgText
    journal?: JournalTarget
  }
}

export type Settings = CollageDocument['settings']
export const defaultSettings: Readonly<Settings> = {
  canvasWidth: 1200, gap: 16, padding: 24, borderRadius: 8,
  backgroundColor: '#ffffff', exportWidth: 2400, exportFormat: 'image/png', exportQuality: 0.92,
}
export const defaultCrop: Readonly<CropState> = { scale: 1, panX: 0, panY: 0, rotation: 0 }

export function newColumn(id = crypto.randomUUID() as string): Column {
  return { id, widthWeight: 1, tiles: [] }
}

export function newTile(assetId: string, id = crypto.randomUUID() as string): PhotoTile {
  return { id, assetId, crop: { ...defaultCrop }, aspectMode: 'original' }
}

export function newDocument(): CollageDocument {
  return {
    version: 1,
    columns: Array.from({ length: 3 }, () => newColumn()),
    poolAssetIds: [],
    settings: { ...defaultSettings },
  }
}
