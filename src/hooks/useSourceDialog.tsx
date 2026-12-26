import { useCallback, useState, type ReactNode } from 'react'
import { PdfPageDialog } from '../components/PdfPageDialog.tsx'
import { TiffImportDialog } from '../components/TiffImportDialog.tsx'
import { isPdfFile, openPdfDocument } from '../engine/pdfImport.ts'
import { isTiffFile } from '../engine/tiffImport.ts'
import { prepareAsset, type AssetRecord } from '../storage/assetStore.ts'
import type { PhotoAsset } from '../types/collage.ts'

/** A file picker, paste, folder drop, inset and replacement all use the same
 * selection rules. Yield pages sequentially so a batch never keeps all
 * rendered canvases in memory. Cancel skips just the current file. */
export function useSourceDialog() {
  const [dialog, setDialog] = useState<ReactNode>(null)

  const readSource = useCallback(async function* (file: File, multiple: boolean, previous?: PhotoAsset):
    AsyncGenerator<AssetRecord> {
    if (isPdfFile(file)) {
      const reader = await openPdfDocument(file)
      try {
        const pages = reader.count === 1 ? [1] : await new Promise<number[]>(resolve => {
          setDialog(<PdfPageDialog key={crypto.randomUUID()} file={file} reader={reader}
            count={reader.count} multiple={multiple} initialPage={previous?.pdf?.page}
            choose={resolve} close={() => resolve([])}/>)
        })
        setDialog(null)
        let related = previous?.id
        for (const page of pages) {
          const record = await prepareAsset(file, { pdfPage: page }, { pdf: reader, related })
          yield record
          related ??= record.meta.id
        }
      } finally {
        await reader.close()
      }
    } else if (isTiffFile(file)) {
      type Mapped = { info: NonNullable<PhotoAsset['tiff']>; png: Blob }
      const mapped = await new Promise<Mapped | null>(resolve => {
        setDialog(<TiffImportDialog key={crypto.randomUUID()} file={file} initialWindow={previous?.tiff}
          apply={(range, png, info) => resolve({ png, info: { ...range, ...info } })}
          close={() => resolve(null)}/>)
      })
      setDialog(null)
      if (mapped) yield await prepareAsset(file, { tiff: mapped.info }, { mapped, related: previous?.id })
    } else yield await prepareAsset(file)
  }, [])

  return { dialog, readSource }
}
