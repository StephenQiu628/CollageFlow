import { useCallback, useEffect, useRef, useState } from 'react'
import { findTile, insertTiles, type Slot } from '../engine/document.ts'
import { isCropped } from '../engine/layout.ts'
import { withImportedText } from '../engine/svgText.ts'
import { applyTileAsset, replaceTileAsset, type TileAssetEdit } from '../engine/replace.ts'
import { newTile, type CollageDocument, type PhotoAsset, type PhotoTile } from '../types/collage.ts'
import { useEditor } from '../state/editor.ts'
import { dropFiles, isImage } from '../storage/dropFiles.ts'
import { liveAsset, prepareAsset, releaseAssets, type AssetRecord } from '../storage/assetStore.ts'
import type { Point } from '../components/DragLayer.tsx'

export type StoreAsset = (record: AssetRecord, original: File) => Promise<void>
export type AddToTile = (tile: PhotoTile, source: File | string, apply: TileAssetEdit) => Promise<boolean>
export type ReplaceImage = (tile: PhotoTile, source: File | string, full?: boolean) => Promise<boolean>
interface Options {
  locate: (p: Point) => Slot | null
  mark: (slot: Slot | null) => void
  notify: (message: string, warn?: boolean) => void
  store: StoreAsset
  enabled: boolean
}

export function useImport({ locate, mark, notify, store, enabled }: Options) {
  const input = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const nextSlot = useRef<Slot | null>(null)
  const importing = useRef(false)
  const [progress, setProgress] = useState('')
  const [fileOver, setFileOver] = useState(false)
  const upload = (slot: Slot | null = null) => {
    nextSlot.current = slot
    input.current?.click()
  }
  const folder = () => {
    nextSlot.current = null
    folderInput.current?.click()
  }
  const importFiles = useCallback(async (selection: File[] | DataTransfer, slot: Slot | null = null) => {
    if (importing.current || !enabled) return notify('请等待当前任务完成', true)
    importing.current = true
    setProgress('读取文件…')
    try {
      const items: PhotoAsset[] = []
      const errors: string[] = []
      const files = (Array.isArray(selection) ? selection
        : await dropFiles(selection, name => errors.push(name))).filter(isImage)
      if (!files.length) return notify(errors.length ? '文件读取失败，请检查访问权限'
        : '未找到图片，请选择可在浏览器中打开的图片', true)
      for (const [i, file] of files.entries()) {
        setProgress('导入 ' + (i + 1) + ' / ' + files.length)
        try {
          const record = await prepareAsset(file)
          await store(record, file)
          items.push(liveAsset(record))
        } catch (error) {
          console.warn('导入失败', file.name, error)
          errors.push(file.name)
        }
      }
      if (!items.length) return notify('无法读取图片，请检查文件格式或浏览器存储空间', true)
      const { register, edit, select, commit } = useEditor.getState()
      commit()
      register(items)
      const ids = items.map(item => item.id)
      const destination = slot && useEditor.getState().doc.columns.some(c => c.id === slot.columnId) ? slot : null
      const inserted = destination && ids.map(id => newTile(id))
      edit(doc => {
        const next = withImportedText({ ...doc, poolAssetIds: [...doc.poolAssetIds, ...ids] }, items)
        return inserted ? insertTiles(next, inserted, destination) : next
      })
      if (inserted) select(inserted[0].id)
      if (errors.length) notify('已导入 ' + ids.length + ' 张，' + errors.length + ' 项未能读取（' + errors[0].slice(0, 24) + '）', true)
      else {
        const svg = items.filter(a => !!a.svg)
        const editable = svg.filter(a => a.svg!.texts).length
        const style = useEditor.getState().doc.settings.svgText
        const text = !svg.length ? '' : !editable ? ' · SVG 未检测到可编辑文字' :
          style?.enabled ? ' · ' + editable + ' 张 SVG 的文字按 ' + style.sizePt + ' pt 排版' : ' · SVG 保留原字号'
        notify('已导入 ' + items.length + ' 张图片' + (inserted ? '至画布' : '至素材池') + text)
      }
    } catch {
      notify('无法读取文件夹，请检查访问权限或直接拖入图片', true)
    } finally {
      importing.current = false
      setProgress('')
    }
  }, [enabled, notify, store])

  const addToTile = useCallback<AddToTile>(async (tile, source, apply) => {
    if (importing.current || !enabled) return false
    importing.current = true
    try {
      useEditor.getState().commit()
      const { doc, assets, register, edit } = useEditor.getState()
      const unchanged = () => {
        const current = useEditor.getState()
        return current.doc === doc && !current.initial
      }
      let next: CollageDocument
      if (typeof source === 'string') {
        if (!doc.poolAssetIds.includes(source) || !assets[source]) return false
        next = applyTileAsset(doc, tile, assets[source], apply)
      } else {
        if (!isImage(source)) return false
        setProgress('读取图片…')
        const record = await prepareAsset(source)
        if (!unchanged()) return false
        next = applyTileAsset(doc, tile, record.meta, apply)
        if (next === doc) return false
        next = withImportedText(next, [record.meta])
        await store(record, source)
        // A stale async result must never undo a newer edit. Persistent orphans are
        // collected on writer startup, without writing from a read-only window.
        if (!unchanged()) {
          await releaseAssets([record.meta.id], false)
          return false
        }
        register([liveAsset(record)])
      }
      if (next === doc) return false
      edit(() => next)
      return true
    } catch (error) {
      console.warn('无法应用图片', error)
      return false
    } finally {
      importing.current = false
      setProgress('')
    }
  }, [enabled, store])

  const replacePhoto = useCallback<ReplaceImage>(async (tile, source, full = false) => {
    const previous = useEditor.getState().assets[tile.assetId]
    if (!previous) return false
    const changed = await addToTile(tile, source,
      (doc, id, asset) => replaceTileAsset(doc, id, previous, asset, full))
    if (changed) {
      const { doc, assets } = useEditor.getState()
      const updated = findTile(doc, tile.id)
      const message = updated && isCropped(updated, assets[updated.assetId])
        ? '已替换图片，画面有裁切，请检查图例和坐标轴' : '已替换图片，旧图仍在素材池'
      notify(message + (tile.annotations?.some(m => m.calibration) ? '。已移除旧标尺，请重新标定' : '') + (updated?.annotations?.length
        ? '。已保留 ' + updated.annotations.length + ' 处标注，请复查指向。' : ''))
    }
    return changed
  }, [addToTile, notify])

  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (!e.clipboardData || document.querySelector('dialog[open]')) return
      const files = Array.from(e.clipboardData.files).filter(isImage)
      if (!files.length) return
      e.preventDefault()
      void importFiles(files)
    }
    function over(e: DragEvent) {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      if (document.querySelector('dialog[open]') || !enabled) { e.dataTransfer.dropEffect = 'none'; return }
      e.dataTransfer.dropEffect = 'copy'
      setFileOver(true)
      mark(locate({ x: e.clientX, y: e.clientY }))
    }
    function clear() { setFileOver(false); mark(null) }
    function leave(e: DragEvent) { if (!e.relatedTarget) clear() }
    function drop(e: DragEvent) {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      clear()
      if (document.querySelector('dialog[open]')) return
      const slot = locate({ x: e.clientX, y: e.clientY })
      void importFiles(e.dataTransfer, slot)
    }
    window.addEventListener('paste', paste)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('paste', paste)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [enabled, importFiles, locate, mark])
  const pick = (el: HTMLInputElement) => {
    const files = Array.from(el.files || [])
    el.value = ''
    if (files.length) void importFiles(files, nextSlot.current)
    nextSlot.current = null
  }
  return { input, folderInput, pick, upload, folder, fileOver, progress, importFiles, addToTile, replacePhoto }
}
