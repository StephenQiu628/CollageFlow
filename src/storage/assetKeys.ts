/** A PDF page or a TIFF display range is a separate placement source in
 * the editor. All views of one imported file share its immutable bytes.
 * Older IDs (a single UUID) still address both the file and its first view.
 * Only the importer creates related IDs. External IDs are always rebound. */
const variant = /^([a-f0-9-]{36})~[a-f0-9-]{36}$/
export const originalId = (id: string) => variant.exec(id)?.[1] ?? id
export function viewId(related?: string) {
  const id = crypto.randomUUID()
  if (!related) return id
  const source = originalId(related)
  return /^[a-f0-9-]{36}$/.test(source) ? source + '~' + id : id
}

export const originalKey = (id: string) => 'original:' + originalId(id)
export const recordKey = (id: string) => 'asset:' + id

/** Removing the first page must not remove bytes still used by another
 * view in this project, another project, or the active undo history. */
export function obsoleteKeys(ids: string[], retained: Iterable<string>) {
  const unused = new Set(ids)
  const sources = new Set(ids.map(originalKey))
  for (const id of retained) {
    unused.delete(id)
    sources.delete(originalKey(id))
  }
  return [...Array.from(unused, recordKey), ...sources]
}
