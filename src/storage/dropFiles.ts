type OnFailure = (name: string) => void

function readFile(entry: FileSystemFileEntry) {
  return new Promise<File>((resolve, reject) => entry.file(resolve, reject))
}

async function walk(entry: FileSystemEntry, fail: OnFailure): Promise<File[]> {
  if (entry.name.startsWith('.')) return []
  if (entry.isFile) {
    try { return [await readFile(entry as FileSystemFileEntry)] }
    catch { fail(entry.name); return [] }
  }
  if (!entry.isDirectory) return []
  const children: FileSystemEntry[] = []
  try {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    // Chromium returns paged directory listings. Preserve all readable siblings if a later page fails.
    for (;;) {
      const page = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (!page.length) break
      children.push(...page)
    }
  } catch { fail(entry.name) }
  children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const files: File[] = []
  for (const child of children) files.push(...await walk(child, fail))
  return files
}

/** Capture entries and files synchronously while DataTransfer is still readable. */
export async function dropFiles(data: DataTransfer, fail: OnFailure = () => {}): Promise<File[]> {
  const fallback = Array.from(data.files)
  const entries = Array.from(data.items).filter(i => i.kind === 'file').map((item, index) => {
    try { return { entry: item.webkitGetAsEntry?.(), file: item.getAsFile() } }
    catch { return { file: fallback[index] } }
  })
  if (!entries.some(e => e.entry?.isDirectory)) return fallback
  const files: File[] = []
  for (const { entry, file } of entries) {
    if (entry) files.push(...await walk(entry, fail))
    else if (file) files.push(file)
    else fail('未授权的文件')
  }
  return files
}

export const acceptedSources = 'image/*,.svg,.tif,.tiff,application/pdf,.pdf'

export function isImage(file: File) {
  return file.type.startsWith('image/') || file.type === 'application/pdf' ||
    /\.(png|jpe?g|webp|bmp|gif|avif|tiff?|svg|heic|pdf)$/i.test(file.name)
}
