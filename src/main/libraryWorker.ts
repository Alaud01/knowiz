import { parentPort, workerData } from 'node:worker_threads'
import { Catalog } from './library'
import { LibraryExportError, writeLibrary } from './libraryExport'
import { listRuns, loadRun } from './runFiles'
import type { LibraryExport, LibraryQuery } from '../shared/library'
import type { Paper } from '../shared/types'

function operations(root: string) {
  const lib = new Catalog(root)
  const load = (id: string) => loadRun(root, id)?.result.corpus
  let synced = -1
  async function sync(revision: number) {
    if (synced === revision) return
    const runs = await listRuns(root)
    const hidden = new Set(runs.flatMap(r => r.legacyIds ?? []))
    const old = new Map(lib.db.prepare('SELECT id,count,saveId FROM topics').all().map(r => [String(r.id), r]))
    for (const meta of runs) {
      if (hidden.has(meta.id)) continue
      const previous = old.get(meta.id)
      // Applying analysis can change a topic without changing the paper count.
      if (previous?.count !== meta.paperCount || previous.saveId !== (meta.saveId ?? '')) {
        const corpus = load(meta.id)
        if (corpus && Array.isArray(corpus.papers)) lib.sync(meta, corpus)
      }
      old.delete(meta.id)
    }
    for (const id of old.keys()) lib.dropTopic(id)
    synced = revision
  }

  return {
    async list(revision: number, query: LibraryQuery) {
      await sync(revision)
      return lib.list(query)
    },
    async export(revision: number, options: LibraryExport, path: string) {
      await sync(revision)
      try {
        return await writeLibrary(lib, options, path, load)
      } catch (error) {
        if (error instanceof LibraryExportError) throw error
        throw new Error('Could not export the Library. Check the destination and try again.')
      }
    },
    async evidenceAvailable(revision: number, papers: Paper[]) {
      await sync(revision)
      return lib.evidenceAvailable(papers)
    },
    async evidenceSearch(revision: number, papers: Paper[], query: string, limit: number) {
      await sync(revision)
      return lib.evidenceSearch(papers, query, limit)
    },
    async evidencePage(revision: number, paper: Paper, page: number, document?: string) {
      await sync(revision)
      return lib.evidencePage(paper, page, document)
    },
    setOpened: lib.setOpened.bind(lib),
    item: lib.item.bind(lib),
    find: lib.find.bind(lib),
    importPdf: lib.importPdf.bind(lib),
    file: lib.file.bind(lib),
    edit: lib.edit.bind(lib),
    remove: lib.remove.bind(lib),
    clearIndex: lib.clearIndex.bind(lib),
    passages: lib.passages.bind(lib),
    record: lib.record.bind(lib),
  }
}

export type Operations = ReturnType<typeof operations>
const api = operations(workerData)
parentPort!.on('message', async ({ method, args }: { method: keyof Operations; args: unknown[] }) => {
  try {
    const value = await Reflect.apply(api[method], api, args)
    parentPort!.postMessage({ value })
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? error.message : 'Library operation failed.' })
  }
})
