import { getDocument, PDFWorker } from 'pdfjs-dist'
import Worker from 'pdfjs-dist/build/pdf.worker.mjs?worker'
import type { PdfImport } from '@shared/library'

// Give each PDF a separate, terminable worker. Keep the original buffer for
// the managed copy because PDF.js takes ownership of its input.
export async function parsePdf(bytes: ArrayBuffer, filename: string): Promise<Omit<PdfImport, 'origin'>> {
  if (bytes.byteLength > 32 * 1024 * 1024 || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-')
    throw new Error('Choose a PDF up to 32 MB.')
  const port = new Worker()
  const worker = PDFWorker.create({ port })
  const task = getDocument({ data: bytes.slice(0), worker, useWasm: false, disableFontFace: true, useSystemFonts: false })
  let timer: ReturnType<typeof setTimeout> | undefined
  async function extract() {
    const pdf = await task.promise
    if (pdf.numPages > 500) throw new Error('Choose a PDF with at most 500 pages.')
    const metadata = await pdf.getMetadata()
    const info = metadata.info as Record<string, unknown>
    const title = String(info.Title || filename.replace(/\.pdf$/i, '') || 'Imported document').trim().slice(0, 512) || 'Imported document'
    const author = String(info.Author || '').trim().slice(0, 512)
    const year = Number(/^D:(\d{4})/.exec(String(info.CreationDate))?.[1])
    const pages: string[] = []
    let size = 0
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i)
      const reader = page.streamTextContent().getReader()
      let text = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        for (const item of value.items) if ('str' in item) text += item.str + ' '
        if (text.length > 50000 || size + text.length > 3000000) throw new Error('PDF text exceeds the local indexing limit.')
      }
      page.cleanup()
      size += text.length
      pages.push(text.replace(/\s+/g, ' ').trim())
    }
    return { bytes, title, author, year: year >= 1000 && year <= 3000 ? year : null, pages }
  }
  try {
    return await Promise.race([extract(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF processing timed out.')), 60000)
      port.onerror = () => reject(new Error('PDF worker failed.'))
      task.onPassword = () => reject(new Error('Please import an unlocked PDF.'))
    })])
  } finally {
    clearTimeout(timer)
    void task.destroy().catch(() => {})
    worker.destroy()
    port.terminate()
  }
}
