/// <reference types="electron-vite/node" />
import { app, shell, dialog, type BrowserWindow } from 'electron'
import { extname } from 'node:path'
import createWorker from './libraryWorker?nodeWorker'
import type { Operations } from './libraryWorker'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { handle, V } from './security'
import { hashSchema, maxPdf, paperSchema } from './library'
import { download, resolveLink } from './libraryNetwork'
import type { RunCtx } from './pipelines/common'
import type { LibraryItem } from '../shared/library'
import type { Paper } from '../shared/types'
import type { EvidenceSource } from './chat/tools'

const uuid = z.uuid()
const title = z.string().trim().min(1).max(4096)
const pdf = z.object({
  bytes: z.instanceof(ArrayBuffer).refine(b => b.byteLength <= maxPdf),
  title, author: z.string().max(512), year: z.number().int().min(1000).max(3000).nullable(),
  pages: z.array(z.string().max(50000)).max(500).refine(p => p.reduce((n, t) => n + t.length, 0) <= 3000000),
  doi: z.string().max(512).optional(), target: uuid.optional(), origin: z.enum(['import', 'download']),
})
let revision = 0
export function invalidateLibrary() { revision++ }

// Dispatch one operation at a time. In particular, edits cannot interleave
// with an export while the worker yields to flush a batch of rows.
let worker: ReturnType<typeof createWorker> | undefined
let queue = Promise.resolve()
function dispatch<K extends keyof Operations>(method: K, ...args: Parameters<Operations[K]>) {
  const job = queue.then(() => new Promise<Awaited<ReturnType<Operations[K]>>>((resolve, reject) => {
    if (!worker) {
      const instance = createWorker({ workerData: app.getPath('userData') })
      const reset = () => { if (worker === instance) worker = undefined }
      instance.once('exit', reset)
      instance.once('error', reset)
      worker = instance
    }
    const current = worker
    const cleanup = () => {
      current.off('message', receive)
      current.off('error', failed)
      current.off('exit', failed)
    }
    const failed = () => {
      cleanup()
      worker = undefined
      reject(new Error('The Library stopped unexpectedly. Please retry.'))
    }
    const receive = ({ value, error }: { value: Awaited<ReturnType<Operations[K]>>; error?: string }) => {
      cleanup()
      if (error) reject(new Error(error))
      else resolve(value)
    }
    current.once('message', receive)
    current.once('error', failed)
    current.once('exit', failed)
    try {
      const transfer = method === 'importPdf' ? [(args[0] as { bytes: ArrayBuffer }).bytes] : []
      current.postMessage({ method, args }, transfer)
    } catch (error) {
      cleanup()
      reject(error)
    }
  }))
  queue = job.then(() => {}, () => {})
  return job
}

// Only the identifiers used to match Library aliases cross to the worker.
const ref = (p: Paper): Paper => ({ ...p, abstract: '', authors: [], concepts: [], references: [] })

/** Read-only access to indexed PDF text of Library documents linked to a notebook's papers. */
export const chatEvidence: EvidenceSource = {
  available: papers => dispatch('evidenceAvailable', revision, papers.map(ref)),
  search: (papers, query, limit) => dispatch('evidenceSearch', revision, papers.map(ref), query, limit),
  page: (paper, page, document) => dispatch('evidencePage', revision, ref(paper), page, document),
}

let working = false
async function exclusive<T>(task: () => Promise<T>) {
  if (working) throw new Error('Another Library transfer is in progress.')
  working = true
  try { return await task() } finally { working = false }
}

const year = z.number().int().min(1000).max(9999).optional()
const querySchema = z.strictObject({
  search: z.string().max(300), filter: z.enum(['all','recent']),
  topic: z.string().max(64), offset: z.number().int().min(0).max(10000000),
  favorite: z.enum(['saved','unsaved']).optional(), reading: z.enum(['read','unread']).optional(),
  access: z.enum(['local','linked','abstract','indexed','reference']).optional(),
  analysis: z.enum(['none','abstract','pdf']).optional(), notes: z.enum(['yes','no']).optional(),
  source: z.enum(['openalex','arxiv','semanticscholar','library']).optional(), from: year, to: year,
  sort: z.enum(['saved','added','year','citations','title']).optional(),
}).refine(q => !q.from || !q.to || q.from <= q.to, 'Check publication years.')
const fields = { format: z.enum(['csv','ris','bib']), query: querySchema, notes: z.boolean(), findings: z.boolean(), topics: z.boolean() }
const exportSchema = z.discriminatedUnion('scope', [
  z.strictObject({ ...fields, scope: z.literal('selected'), ids: z.array(uuid).min(1).max(10000).transform(ids => [...new Set(ids)]) }),
  z.strictObject({ ...fields, scope: z.enum(['filtered','all']) }),
])

export function registerLibrary(
  withRun: (run: string, job: (ctx: RunCtx) => Promise<LibraryItem>) => Promise<LibraryItem>,
  trackWrite: <T>(job: () => Promise<T>) => Promise<T>,
  getWindow: () => BrowserWindow | null,
) {
  function call<K extends keyof Operations>(method: K, ...args: Parameters<Operations[K]>) {
    return trackWrite(() => dispatch(method, ...args))
  }

  handle('library:export', (input: unknown) => exclusive(async () => {
    const options = exportSchema.parse(input)
    const ext = options.format
    const name = { csv: 'CSV', bib: 'BibTeX', ris: 'RIS' }[ext]
    const parent = getWindow()
    const config = { title: 'Export Library', defaultPath: 'knowiz-library.' + ext,
      filters: [{ name, extensions: [ext] }] }
    const save = await (parent && !parent.isDestroyed() ? dialog.showSaveDialog(parent, config) : dialog.showSaveDialog(config))
    if (save.canceled || !save.filePath) return null
    const path = save.filePath
    if (extname(path).toLowerCase() !== '.' + ext) throw new Error('Choose a filename ending in .' + ext)
    return call('export', revision, options, path)
  }))
  handle('library:list', async (input: unknown) => call('list', revision, querySchema.parse(input)))
  handle('library:setOpened', (ids: unknown, opened: unknown) =>
    call('setOpened', z.array(uuid).min(1).max(10000).parse(ids), z.boolean().parse(opened)))
  handle('library:item', (id: unknown) => call('item', uuid.parse(id)))
  handle('library:find', (paper: unknown) => call('find', paperSchema.parse(paper)))
  handle('library:link', (input: unknown) => exclusive(async () => call('find', await resolveLink(title.parse(input)))))
  handle('library:import', (input: unknown) => exclusive(() => call('importPdf', pdf.parse(input))))
  handle('library:download', (value: unknown) => exclusive(async () => {
    try { return await download(title.parse(value)) }
    catch { throw new Error('No accessible direct PDF under 32 MB. Open the source and import the file manually.') }
  }))
  handle('library:file', (hash: unknown) => exclusive(async () => {
    const buffer = await readFile(await call('file', hashSchema.parse(hash)))
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length)
  }))
  handle('library:open', async (hash: unknown) => {
    if (await shell.openPath(await call('file', hashSchema.parse(hash)))) throw new Error('Unable to open the PDF.')
  })
  handle('library:edit', (id: unknown, patch: unknown) => call('edit', uuid.parse(id),
    z.object({ saved: z.boolean().optional(), read: z.boolean().optional(), title: title.optional(), notes: z.string().max(20000).optional() }).parse(patch)))
  handle('library:remove', (id: unknown) => call('remove', uuid.parse(id)))
  handle('library:clear', () => call('clearIndex'))
  handle('library:analyze', (run: unknown, rawId: unknown, rawHash: unknown, rawQuestion: unknown, provider: unknown) =>
    withRun(V.id.parse(run), async ctx => {
      const id = uuid.parse(rawId)
      const hash = hashSchema.parse(rawHash)
      const question = V.question.parse(rawQuestion)
      const { paper } = await call('item', id)
      if (provider !== ctx.settings.provider) throw new Error('Provider changed. Reopen the Library to confirm.')
      const passages = await call('passages', id, hash, question)
      ctx.signal.throwIfAborted()
      if (provider !== 'demo') {
        const result = await dialog.showMessageBox({ type: 'question', title: 'Analyze PDF', buttons: ['Cancel', 'Analyze'],
          defaultId: 0, cancelId: 0, message: 'Send selected passages to ' + ctx.brain.label + '?',
          detail: paper.title.slice(0, 140) + '\n\nKnowiz will send the title, question and up to 18,000 characters of PDF text. Continue only if permitted. Provider charges may apply.' })
        if (result.response !== 1) throw new Error('Analysis cancelled.')
      }
      ctx.signal.throwIfAborted()
      const insight = await ctx.brain.document(paper, question, passages, ctx.signal)
      ctx.signal.throwIfAborted()
      insight.evidence = (insight.evidence ?? []).filter(e => e.quote.trim().length >= 6 && e.quote.length <= 600 &&
        passages.some(p => p.page === e.page && p.text.includes(e.quote))).slice(0, 4)
      if (!insight.evidence.length) throw new Error('No exact page quotes could be verified. Try a more specific question.')
      return call('record', id, { hash, insight, question, provider: ctx.brain.label })
    }))
}
