import type { AssetsMap, CollageDocument, JournalTarget } from '../types/collage.ts'
import { panels } from './panels.ts'

export const publishers = ['ACS', 'Wiley', 'Nature', 'Elsevier', '自定义'] as const
export type Publisher = typeof publishers[number]
export type Kind = JournalTarget['kind']
export type RuleSource = [string, string]
export interface Journal {
  id: string
  name: string
  publisher: Publisher
  widths: number[]
  maxHeight?: number
  text: number
  label: number
  kinds: Partial<Record<Kind, number>>
  note: string
  manual: string
  sources: RuleSource[]
}

const asPoint = 25.4 / 72
export const acsMaximum = 660 * asPoint
export const acsCaptionLine = 12 * asPoint
export const artworkNames = {
  color: '彩色图', gray: '灰度图', photo: '照片 / 显微图', mixed: '照片 + 线稿', line: '位图线稿',
}

function acs(id: string, name: string): Journal {
  const macro = id === 'mamobx'
  const bio = id === 'bomaf6'
  const au = id === 'apaccd'
  return {
    id, name, publisher: 'ACS', widths: [macro ? 82.55 : bio ? 82.5 : 84, 177.8], maxHeight: acsMaximum,
    text: 8, label: 9, kinds: { color: 300, gray: 600, line: 1200 },
    note: (macro ? '采用投稿清单的单、双栏目标。' : bio ? '单栏取制图说明的 8.25 cm。' :
      '单栏上限约 84.67 mm，双栏约 105.83–177.8 mm。') +
      '总高含图注最多 660 pt，每行图注留 12 pt。' +
      (au ? '投稿清单要求图中文字至少 8 pt，优先 Arial 或 Helvetica。' : '图中文字宜 ≥4.5 pt。8 pt 与编号样式为软件建议。'),
    manual: (au ? '该刊建议避免嵌入小图，可考虑改用并排子图。' : '') +
      '请核对线宽至少 0.5 pt，并确认图注行数。线稿档专指黑白线稿。',
    sources: [['投稿清单与附录 2', 'https://researcher-resources.acs.org/publish/author_guidelines?coden=' + id],
      ['单独交图', 'https://pubs.acs.org/pages/4authors_file-designations']],
  }
}
function wiley(id: string, name: string, issn: string, advanced = false): Journal {
  return {
    id, name, publisher: 'Wiley', widths: [85, 178], text: 10, label: 12,
    kinds: { photo: 300, mixed: 600, line: 1200 },
    note: '轴标和符号建议 10–12 pt，分图用 12 pt 无衬线小写字母。线稿优先矢量，栅格线稿用 1200 ppi TIFF。混合图 600 ppi 取自 Wiley 通用建议。',
    manual: (id === 'mbs' || id === 'afm' ? '优先使用并排子图，必要的小图应与主图坐标字号一致。' :
      '检查小图和显微标尺文字。') + '混合图内的曲线尽量保留矢量原件。',
    sources: [['期刊指南 · Graphics FAQ', advanced
      ? 'https://advanced.onlinelibrary.wiley.com/hub/journal/' + issn + '/author-guidelines'
      : 'https://onlinelibrary.wiley.com/page/journal/' + issn + '/homepage/author-guidelines'],
      ['混合图参考', 'https://authors.wiley.com/asset/photos/electronic_artwork_guidelines.pdf#page=4']],
  }
}
function elsevier(id: string, name: string): Journal {
  const sources: RuleSource[] = [
    ['版宽与字号', 'https://www.elsevier.com/about/policies-and-standards/author/artwork-and-media-instructions/artwork-sizing'],
    ['图像分类', 'https://www.elsevier.com/about/policies-and-standards/author/artwork-and-media-instructions/artwork-types'],
  ]
  if (id !== 'elsevier') sources.unshift(['期刊指南', 'https://www.sciencedirect.com/journal/' + id + '/publish/guide-for-authors'])
  return {
    id, name, publisher: 'Elsevier', widths: [90, 140, 190], text: 7, label: 8,
    kinds: { photo: 300, mixed: 500, line: 1000 },
    note: '版宽、普通文字约 7 pt 和混合图 500 ppi 来自 Elsevier 通用建议。编号样式为软件建议。极细线稿请另核分辨率。',
    manual: id === 'elsevier' ? '各刊可另定尺寸和格式，请对照投稿指南。'
      : '请核对多图合并限制。直接比较的图可合排，其余图可能需要分开提交。' +
        (['carbohydrate-polymers','composites-science-and-technology'].includes(id) ? '标注图请另核可编辑文件要求。' : ''),
    sources,
  }
}

export const journals: Journal[] = [
  acs('mamobx', 'Macromolecules'),
  acs('aapmcd', 'ACS Applied Polymer Materials'),
  acs('amlccd', 'ACS Macro Letters'),
  acs('aamick', 'ACS Applied Materials & Interfaces'),
  acs('bomaf6', 'Biomacromolecules'),
  acs('apaccd', 'ACS Polymers Au'),
  wiley('jps', 'Journal of Polymer Science', '26424169'),
  wiley('mrc', 'Macromolecular Rapid Communications', '15213927'),
  wiley('mme', 'Macromolecular Materials and Engineering', '14392054'),
  wiley('mcp', 'Macromolecular Chemistry and Physics', '15213935'),
  wiley('advmat', 'Advanced Materials', '15214095', true),
  wiley('mbs', 'Macromolecular Bioscience', '16165195'),
  wiley('afm', 'Advanced Functional Materials', '16163028', true),
  {
    id: 'wiley', name: 'Wiley 通用建议', publisher: 'Wiley', widths: [80, 180], text: 8, label: 9,
    kinds: { photo: 300, mixed: 600, line: 600 },
    note: '通用建议宽 80–180 mm，两端仅作快捷值。照片 300 ppi，线稿和混合图参考 600 ppi。字号为软件建议。',
    manual: '请以目标期刊的具体尺寸和文件要求为准。',
    sources: [['通用制图指南', 'https://authors.wiley.com/author-resources/Journal-Authors/Prepare/manuscript-preparation-guidelines.html/figure-preparation.html'],
      ['混合图参考', 'https://authors.wiley.com/asset/photos/electronic_artwork_guidelines.pdf#page=4']],
  },
  {
    id: 'pj', name: 'Polymer Journal', publisher: 'Nature', widths: [], text: 8, label: 9,
    kinds: { photo: 300, mixed: 600, line: 1000 },
    note: '数值由软件提供，可按编辑要求填写。未确认该刊固定版宽与字号，沿用当前版宽。',
    manual: '该刊指南列出灰度或 CMYK 的 TIFF / JPEG。可选单通道灰度 TIFF。彩色输出为 RGB 图，仅供排版校对，交稿前请核对色彩模式。',
    sources: [['作者指南', 'https://www.nature.com/documents/Instructions_for_Authors.pdf#page=15'],
      ['期刊主页', 'https://www.nature.com/pj/authors-and-referees/authors']],
  },
  {
    id: 'ncomms', name: 'Nature Communications', publisher: 'Nature', widths: [88, 180], text: 7, label: 7,
    kinds: { photo: 300, mixed: 600, line: 1000 },
    note: '无衬线字体，分图编号用同字号的粗体小写字母。7 pt 和分辨率为软件参考值。',
    manual: '请核对字号、最细线条及各子图的逻辑关联，保留源文件。',
    sources: [['期刊指南', 'https://www.nature.com/ncomms/submit/how-to-submit']],
  },
  {
    id: 'nature', name: 'Nature 主刊 · 正文图校样', publisher: 'Nature', widths: [89, 183], maxHeight: 170,
    text: 7, label: 8, kinds: { photo: 300, mixed: 450, line: 600 },
    note: '正文图文字 5–7 pt，分图编号用 8 pt 粗体正体小写字母。照片至少 300 ppi。混合图与线稿分辨率仅供校样。',
    manual: '仅用于核对版面。正式生产需按编辑部要求准备可编辑的分层或矢量文件，勿直接提交扁平位图。',
    sources: [['尺寸与格式', 'https://research-figure-guide.nature.com/figures/building-and-exporting-figure-panels/'],
      ['字体与照片', 'https://research-figure-guide.nature.com/figures/preparing-figures-our-specifications/'],
      ['编号', 'https://www.nature.com/documents/nature-final-artwork.pdf']],
  },
  elsevier('polymer', 'Polymer'),
  elsevier('european-polymer-journal', 'European Polymer Journal'),
  elsevier('polymer-degradation-and-stability', 'Polymer Degradation and Stability'),
  elsevier('carbohydrate-polymers', 'Carbohydrate Polymers'),
  elsevier('composites-science-and-technology', 'Composites Science and Technology'),
  elsevier('elsevier', 'Elsevier 通用建议'),
  {
    id: 'custom', name: '自定义参数', publisher: '自定义', widths: [], text: 8, label: 9,
    kinds: { photo: 300, mixed: 600, line: 1000 },
    note: '按编辑提供的最终版宽、分辨率、字号和图高设置目标。最大高度填 0 时跳过图高上限检查。',
    manual: '请核对目标期刊的投稿阶段、图注与文件格式。', sources: [],
  },
]
export const journalById = (id: string) => journals.find(j => j.id === id) ?? journals.at(-1)!
export const isWileyTitle = (j: Journal) => j.publisher === 'Wiley' && j.id !== 'wiley'
export const requiresLetters = (j: Journal) => isWileyTitle(j) || j.id === 'nature' || j.id === 'ncomms'
export function figureHeight(target: JournalTarget) {
  return target.maxHeightMm - (journalById(target.id).publisher === 'ACS' ? target.captionLines * acsCaptionLine : 0)
}
export function targetFor(j: Journal, doc: CollageDocument, assets: AssetsMap): JournalTarget {
  const tiles = panels(doc)
  const used = tiles.flatMap(t => [t.assetId, ...(t.insets?.flatMap(i => i.assetId ? [i.assetId] : []) ?? [])])
  const ids = used.length ? used : doc.poolAssetIds
  const vector = ids.filter(id => assets[id]?.pdf || assets[id]?.svg || assets[id]?.mimeType.toLowerCase().split(';')[0] === 'image/svg+xml')
  const mix = vector.length && (vector.length !== ids.length || vector.some(id => assets[id].pdf || assets[id].svg?.embedded))
  const kind = j.publisher === 'ACS' ? 'color' : mix ? 'mixed' : vector.length ? 'line' : 'photo'
  const previous = doc.settings.print?.widthMm ?? 180
  const widthMm = j.widths.length
    ? j.widths.reduce((a, b) => Math.abs(a - previous) < Math.abs(b - previous) ? a : b) : previous
  return { id: j.id, kind, widthMm, maxHeightMm: j.maxHeight ?? 0,
    ppi: j.kinds[kind]!, captionLines: j.publisher === 'ACS' ? 2 : 0, textPt: j.text, labelPt: j.label }
}
