import { useEffect, useRef, useState } from 'react'
import { get } from 'idb-keyval'
import { Copy, FileImage, LayoutTemplate, LoaderCircle, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { panels } from '../engine/panels.ts'
import { journalById } from '../engine/journals.ts'
import { useEditor } from '../state/editor.ts'
import { db, recordKey, type AssetRecord } from '../storage/assetStore.ts'
import { changeLibrary, useSession } from '../storage/projectStore.ts'
import { applyStyle, availableName, nameError, nameLimit, projects, type LibraryAction } from '../storage/library.ts'
import type { Settings } from '../types/collage.ts'
import { Dialog } from './Dialog.tsx'
import { IconButton } from './Controls.tsx'
import './library.css'

type Action = Exclude<LibraryAction, { kind: 'import' }> | { kind: 'apply'; id: string }
const titles = {
  open: '打开本机工程', create: '新建工程', duplicate: '复制工程', rename: '重命名工程', delete: '删除工程？',
  saveStyle: '保存当前样式', renameStyle: '重命名样式', deleteStyle: '删除样式？', apply: '应用样式模板？',
}
const submitLabels = {
  open: '打开', create: '创建并打开', duplicate: '复制并打开', rename: '保存名称', delete: '确认删除',
  saveStyle: '保存样式', renameStyle: '保存名称', deleteStyle: '确认删除', apply: '确认应用',
}
const opened = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})
function describe(settings: Settings) {
  const info = [settings.print ? settings.print.widthMm + ' mm · ' + settings.print.ppi + ' ppi' : settings.exportWidth + ' px']
  if (settings.journal) info.unshift(journalById(settings.journal.id).name)
  if (settings.labels?.enabled) info.push('编号 ' + settings.labels.sizePt + ' pt')
  if (settings.svgText?.enabled) info.push('SVG ' + settings.svgText.sizePt + ' pt')
  return info.join(' · ')
}

/** A cover uses only the first placed thumbnail, never the original file. */
function Cover({ id }: { id?: string }) {
  const [url, setUrl] = useState('')
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!id) return
    let alive = true
    let objectUrl = ''
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      observer.disconnect()
      void get<AssetRecord>(recordKey(id), db).then(record => {
        const blob = record?.thumbnail
        if (alive && blob instanceof Blob && blob.type === 'image/jpeg') {
          objectUrl = URL.createObjectURL(blob)
          setUrl(objectUrl)
        }
      }).catch(() => {})
    })
    observer.observe(box.current!)
    return () => {
      alive = false
      observer.disconnect()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id])
  return <span ref={box} className="library-cover">{url
    ? <img src={url} alt="" onError={() => setUrl('')}/> : <FileImage/>}</span>
}

export function LibraryDialog({ close, done }: { close: () => void; done: (message: string) => void }) {
  const { library, status } = useSession()
  const doc = useEditor(s => s.doc)
  const [styles, setStyles] = useState(false)
  const [query, setQuery] = useState('')
  const [action, setAction] = useState<Action>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const readonly = status === 'memory' || status === 'conflict'
  const disabled = busy || readonly
  const { current } = library
  const list = styles ? library.styles : projects(library)
  const subject = action && 'id' in action ? list.find(p => p.id === action.id) : undefined
  const rename = action?.kind === 'rename' || action?.kind === 'renameStyle'
  const remove = action?.kind === 'delete' || action?.kind === 'deleteStyle'
  const problem = action && 'name' in action ? nameError(action.name, list, rename ? subject?.id : undefined) : ''
  const visible = query.trim().normalize('NFC').toLowerCase()
  function back() {
    setError('')
    setNotice('')
    setAction(undefined)
  }
  function start(a: Action) {
    back()
    setAction(a)
  }
  async function perform(a: Action) {
    if (disabled || problem) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (a.kind === 'apply') {
        const style = library.styles.find(t => t.id === a.id)!
        useEditor.getState().edit(d => applyStyle(d, style))
        return done('已应用「' + style.name + '」，可撤销')
      }
      await changeLibrary(a)
      const name = useSession.getState().library.current.name
      if (a.kind === 'open' || a.kind === 'create' || a.kind === 'duplicate') return done('已打开「' + name + '」')
      setAction(undefined)
      setQuery('')
      setNotice(a.kind === 'saveStyle' ? '样式已保存，可在其他工程中应用' : remove ? '已删除' : '已重命名')
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请检查本机存储空间')
    } finally { setBusy(false) }
  }
  const rows = (styles ? library.styles : [{ ...current, doc }, ...library.recent])
    .filter(p => p.name.toLowerCase().includes(visible))
  return <Dialog title={action ? titles[action.kind] : '本机工程'} close={action ? back : close} busy={busy}>
    <div className="library-dialog">
      {readonly && <p className="preflight">当前窗口仅可临时编辑。请先保存副本，
        {status === 'conflict' ? '再回到主窗口管理本机工程。' : '再检查本机工程与存储空间。'}</p>}
      {action ? <form onSubmit={event => { event.preventDefault(); void perform(action) }}>
        {'name' in action && <>
          <label className="library-name">{styles ? '样式名称' : '工程名称'}
            <input autoFocus value={action.name} onFocus={e => e.target.select()} maxLength={nameLimit}
              disabled={disabled} aria-invalid={!!problem} onChange={e => {
                setAction({ ...action, name: e.target.value })
                setError('')
              }}/>
          </label>
          {problem && <p className="export-error" role="alert">{problem}</p>}
        </>}
        {action.kind === 'create' && <label className="archive-filter">
          <input type="checkbox" checked={action.reuse} disabled={disabled} onChange={e =>
            setAction({ ...action, reuse: e.target.checked })}/>沿用当前工程的期刊、字号、编号等样式
        </label>}
        {action.kind === 'duplicate' && <p>保留「{subject?.name}」的全部排版和素材。两个工程可以独立编辑，原图共用一份。</p>}
        {action.kind === 'saveStyle' && <p>保存「{current.name}」的版宽、期刊要求、留白、编号、SVG 文字和导出设置。<br/>{describe(doc.settings)}</p>}
        {action.kind === 'apply' && <p>将「{subject?.name}」的期刊、版宽、留白、编号、SVG 文字和导出设置应用到「{current.name}」。保留分栏、子图、裁切和标注，可撤销。</p>}
        {remove && <p>将从本机删除「{subject?.name}」。{styles ? '已应用的样式会保留。' :
          '其他工程和磁盘上的原文件不受影响。'}此操作无法撤销。</p>}
        {error && <p className="export-error" role="alert">{error}</p>}
        <div className="dialog-foot flex justify-end gap-2">
          <button type="button" className="btn" disabled={busy} onClick={back}>取消</button>
          <button type="submit" disabled={disabled || !!problem || (rename && action.name.trim() === subject?.name)}
            className={'btn ' + (remove ? 'destructive' : 'primary')}>
            {busy && <LoaderCircle className="spin"/>}{submitLabels[action.kind]}
          </button>
        </div>
      </form> : <>
        <div className="library-tools">
          <div className="library-tabs" role="group" aria-label="工程与模板">
            {['最近打开', '样式模板'].map((label, i) =>
              <button key={label} type="button" disabled={busy} aria-pressed={styles === !!i}
                onClick={() => { setStyles(!!i); setQuery(''); back() }}>{label}</button>)}
          </div>
          <button className="btn small primary" disabled={disabled} onClick={() => start(styles
            ? { kind: 'saveStyle', name: availableName(current.name, list, ' 样式') }
            : { kind: 'create', name: availableName('未命名工程', list), reuse: false })}>
            <Plus/>{styles ? '保存当前样式' : '新建工程'}
          </button>
        </div>
        {(list.length > 4 || query) && <label className="library-search">
          <Search/><input type="search" value={query} placeholder={styles ? '按名称搜索样式' : '按名称搜索工程'}
            aria-label={styles ? '搜索样式' : '搜索工程'} onChange={e => setQuery(e.target.value)}/>
        </label>}
        {error && <p className="export-error" role="alert">{error}</p>}
        {notice && <p className="library-status" role="status">{notice}</p>}
        {busy && <p className="library-status flex items-center gap-2" role="status">
          <LoaderCircle className="spin"/>正在读取工程和原图…
        </p>}
        <ul className="library-list">
          {rows.map(row => {
            const { id, name } = row
            const active = id === current.id
            const template = 'settings' in row
            const placed = !template ? panels(row.doc) : []
            return <li key={id} aria-current={active || undefined}>
              <button className="library-item" type="button" disabled={disabled || active}
                aria-label={(active ? '当前工程 ' : template ? '应用样式 ' : '打开工程 ') + name} title={name}
                onClick={() => template ? start({ kind: 'apply', id }) : void perform({ kind: 'open', id })}>
                {template ? <span className="library-cover"><LayoutTemplate/></span>
                  : <Cover id={placed[0]?.assetId ?? row.doc.poolAssetIds[0]}/>}
                <span className="library-details">
                  <strong>{name}</strong>
                  <small>{template ? describe(row.settings) : placed.length + ' 张子图 · ' +
                    row.doc.poolAssetIds.length + ' 个素材 · ' + opened.format(row.opened)}</small>
                </span>
                <span className="library-link">{active ? '当前' : template ? '应用' : '打开'}</span>
              </button>
              <div className="library-actions flex">
                <IconButton label={'重命名 ' + name} disabled={disabled}
                  onClick={() => start({ kind: template ? 'renameStyle' : 'rename', id, name })}><Pencil/></IconButton>
                {!template && <IconButton label={'复制 ' + name} disabled={disabled} onClick={() =>
                  start({ kind: 'duplicate', id, name: availableName(name, list, ' 副本') })}><Copy/></IconButton>}
                <IconButton label={'删除 ' + name} disabled={disabled || active} className="library-remove"
                  title={active ? '切换到其他工程后才能删除' : '删除 ' + name} onClick={() =>
                    start({ kind: template ? 'deleteStyle' : 'delete', id })}><Trash2/></IconButton>
              </div>
            </li>
          })}
        </ul>
        {!rows.length && <p className="library-empty">{query ? '没有匹配的结果' : '保存当前样式后，可在其他工程中一键应用。'}</p>}
        <p className="library-note">{styles ? '模板只保存样式设置，不含图片、标注或分栏。' :
          <>切换时自动保存当前工程并清空撤销记录。{library.recent.length
            ? '1.1 及更早版本无法读取本机工程。换机前请逐个「保存副本」。'
            : '请用「保存副本」备份到文件。'}</>}</p>
      </>}
    </div>
  </Dialog>
}
