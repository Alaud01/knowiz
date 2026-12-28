import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomic as replaceFile } from '../files'
import { z } from 'zod'
import type { FollowState, UpdateEdition, UpdateSummary } from '../../shared/follow'

// Followed topics live in follows.json; each topic's past updates in updates/<topic id>.json.
// Every write replaces the whole file atomically, and all writes happen synchronously in the
// main process, so a read-modify-write can never interleave with another.

const MAX_EDITIONS = 60
const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '')

const scheduleSchema = z.object({
  kind: z.enum(['updates', 'summary']),
  freq: z.enum(['weekly', 'monthly']),
  day: z.number().int().min(0).max(6),
  mday: z.enum(['1', '15', 'last']),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  notify: z.boolean(),
  email: z.union([z.literal(''), z.email().max(254)]),
})
export { scheduleSchema }

const time = z.number().finite()
const followSchema = z.object({
  topicId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  topic: z.string().max(500),
  schedule: scheduleSchema,
  paused: z.boolean(),
  createdAt: time,
  nextRunAt: time,
  since: time,
  lastRunAt: time.nullable(),
  lastSuccessAt: time.nullable(),
  failures: z.number().int().min(0),
  lastError: z.string().nullable(),
  retryAt: time.nullable(),
})

function writeAtomic(dir: string, file: string, data: unknown) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  replaceFile(join(dir, file), JSON.stringify(data))
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

type EditionDigest = Omit<UpdateSummary, 'running'> & { /** Ids of updates still marked as running. */ interrupted: string[] }

export class FollowStore {
  constructor(private readonly root: string) {}

  private get updatesDir() {
    return join(this.root, 'updates')
  }

  /** Damaged or hand-edited entries are dropped rather than scheduled with bad values. */
  follows(): Record<string, FollowState> {
    const raw = readJson(join(this.root, 'follows.json')) as { follows?: Record<string, unknown> } | undefined
    const out: Record<string, FollowState> = {}
    for (const value of Object.values(raw?.follows ?? {})) {
      const parsed = followSchema.safeParse(value)
      if (parsed.success) out[parsed.data.topicId] = parsed.data
    }
    return out
  }

  private writeFollows(all: Record<string, FollowState>) {
    writeAtomic(this.root, 'follows.json', { version: 1, follows: all })
  }

  get(topicId: string): FollowState | undefined {
    return this.follows()[topicId]
  }

  put(follow: FollowState) {
    const all = this.follows()
    all[follow.topicId] = follow
    this.writeFollows(all)
    return follow
  }

  /** Apply `fn` to the stored follow, if it still exists. */
  update(topicId: string, fn: (f: FollowState) => FollowState): FollowState | undefined {
    const all = this.follows()
    const current = all[topicId]
    if (!current) return
    all[topicId] = fn(current)
    this.writeFollows(all)
    return all[topicId]
  }

  remove(topicId: string) {
    const all = this.follows()
    if (!(topicId in all)) return
    delete all[topicId]
    this.writeFollows(all)
  }

  /** Newest first. */
  editions(topicId: string): UpdateEdition[] {
    const raw = readJson(join(this.updatesDir, `${safeId(topicId)}.json`)) as { editions?: unknown } | undefined
    const list = Array.isArray(raw?.editions) ? raw.editions : []
    return list.filter((e): e is UpdateEdition => !!e && typeof e === 'object' && typeof e.id === 'string' && Array.isArray(e.papers))
  }

  // The home page asks for every topic's counts after each change. Reading whole histories for
  // that blocks the main process, so keep the counts until this store writes the topic again.
  private readonly digests = new Map<string, EditionDigest>()

  digest(topicId: string): EditionDigest {
    const key = safeId(topicId)
    let digest = this.digests.get(key)
    if (!digest) {
      const editions = this.editions(topicId)
      const unread = editions.filter((e) => e.unread && e.status === 'done')
      const latest = unread[0]
      digest = {
        unread: unread.length,
        newPapers: unread.reduce((n, e) => n + e.papers.length, 0),
        latest: latest ? { id: latest.id, kind: latest.kind, at: latest.finishedAt ?? latest.startedAt, count: latest.papers.length } : null,
        editions: editions.length,
        interrupted: editions.filter((e) => e.status === 'running').map((e) => e.id),
      }
      this.digests.set(key, digest)
    }
    return digest
  }

  /** Topic ids that have saved updates. */
  topicsWithEditions(): string[] {
    try {
      return readdirSync(this.updatesDir).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5))
    } catch {
      return []
    }
  }

  private writeEditions(topicId: string, list: UpdateEdition[]) {
    this.digests.delete(safeId(topicId))
    writeAtomic(this.updatesDir, `${safeId(topicId)}.json`, { version: 1, editions: list.slice(0, MAX_EDITIONS) })
  }

  addEdition(edition: UpdateEdition) {
    this.writeEditions(edition.topicId, [edition, ...this.editions(edition.topicId).filter((e) => e.id !== edition.id)])
  }

  updateEdition(topicId: string, id: string, fn: (e: UpdateEdition) => UpdateEdition): UpdateEdition | undefined {
    const list = this.editions(topicId)
    const i = list.findIndex((e) => e.id === id)
    if (i < 0) return
    list[i] = fn(list[i])
    this.writeEditions(topicId, list)
    return list[i]
  }

  removeEdition(topicId: string, id: string) {
    const list = this.editions(topicId)
    if (list.some((e) => e.id === id)) this.writeEditions(topicId, list.filter((e) => e.id !== id))
  }

  removeEditions(topicId: string) {
    this.digests.delete(safeId(topicId))
    rmSync(join(this.updatesDir, `${safeId(topicId)}.json`), { force: true })
  }

  /** A legacy topic saved as a combined document gets a new id. Carry its follow and history over. */
  migrate(fromIds: string[], toId: string) {
    const all = this.follows()
    let changed = false
    for (const from of fromIds) {
      if (from === toId) continue
      const follow = all[from]
      if (follow) {
        delete all[from]
        all[toId] ??= { ...follow, topicId: toId }
        changed = true
      }
      const editions = this.editions(from)
      if (editions.length) {
        const merged = [...editions.map((e) => ({ ...e, topicId: toId })), ...this.editions(toId)].sort((a, b) => b.startedAt - a.startedAt)
        this.writeEditions(toId, merged)
        this.removeEditions(from)
      }
    }
    if (changed) this.writeFollows(all)
  }
}
