import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { writeAtomic } from './files'
import type { ResearchCorpus, SavedRunMeta } from '@shared/types'

function runsDir(root: string) {
  const path = join(root, 'runs')
  if (!existsSync(path)) mkdirSync(path, { recursive: true })
  return path
}

// ---- Saved runs ----

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '')

type SavedFile = { meta: SavedRunMeta; result: { corpus: ResearchCorpus } }

// Combined topics are written metadata-first. The notebook can read their
// small header without parsing every paper, view and chat into memory.
async function readRunMeta(path: string, buffer: Buffer): Promise<SavedRunMeta | undefined> {
  const file = await open(path, 'r')
  try {
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const prefix = buffer.toString('utf8', 0, bytesRead)
    const start = '{"meta":'
    const boundary = prefix.indexOf(',"result":{"corpus":')
    if (prefix.startsWith(start) && boundary > 0) {
      const meta = JSON.parse(prefix.slice(start.length, boundary)) as SavedRunMeta
      if (meta.prototype === 'topic') return meta
    }

    // Legacy single-view files need a hash of paper IDs for grouping. Also
    // handle oversized headers and older files with a different key order.
    const run = JSON.parse(await file.readFile('utf8')) as SavedFile
    if (!run.meta || !Array.isArray(run.result?.corpus?.papers)) return
    if (run.meta.prototype === 'topic') return run.meta
    const ids = run.result.corpus.papers.map((paper) => paper.id).sort()
    const corpusKey = createHash('sha256').update(JSON.stringify([run.meta.topic, ids])).digest('hex')
    return { ...run.meta, corpusKey }
  } finally {
    await file.close()
  }
}

/** Skip a damaged file instead of letting one bad header break the notebook and Library. */
function validMeta(meta: SavedRunMeta | undefined): meta is SavedRunMeta {
  return !!meta && typeof meta.id === 'string' && typeof meta.topic === 'string' && Number.isFinite(meta.createdAt) &&
    (meta.paperCount === undefined || Number.isFinite(meta.paperCount)) && (meta.saveId === undefined || typeof meta.saveId === 'string') &&
    (meta.legacyIds === undefined || (Array.isArray(meta.legacyIds) && meta.legacyIds.every(id => typeof id === 'string')))
}

export async function listRuns(root: string): Promise<SavedRunMeta[]> {
  const dir = runsDir(root)
  const runs: SavedRunMeta[] = []
  const buffer = Buffer.alloc(4096)
  // Bound concurrent reads even for a large library of legacy documents.
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const meta = await readRunMeta(join(dir, name), buffer)
      if (validMeta(meta)) runs.push(meta)
    } catch {
      // A missing or unreadable file should not hide the rest of the library.
    }
  }
  return runs.sort((a, b) => b.createdAt - a.createdAt)
}

export function loadRun(root: string, id: string) {
  try {
    return JSON.parse(readFileSync(join(runsDir(root), `${safeId(id)}.json`), 'utf8')) as SavedFile
  } catch {
    return null
  }
}

export function saveRun(root: string, meta: SavedRunMeta, result: unknown) {
  const dir = runsDir(root)
  writeAtomic(join(dir, `${safeId(meta.id)}.json`), JSON.stringify({ meta: { ...meta, saveId: randomUUID() }, result }))
}

export function deleteRun(root: string, id: string) {
  rmSync(join(runsDir(root), `${safeId(id)}.json`), { force: true })
}
