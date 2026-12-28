import type { EntityNote, Paper, PaperInsight, ProgressEvent, ResearchCorpus, Settings } from '@shared/types'
import type { YearWindow } from '@shared/preferences'
import { anthropicClient, claudeCodeClient, codexClient, openaiClient } from '../llm/client'
import { LLMBrain, type Brain, type PaperDigest } from '../llm/brain'
import { DemoBrain } from '../llm/demo'
import { getKey } from '../store'
import { searchAll } from '../sources'

export interface RunCtx {
  savedCorpus?: ResearchCorpus
  runId: string
  settings: Settings
  brain: Brain
  signal: AbortSignal
  emit: (stage: ProgressEvent['stage'], message: string, progress: number) => void
}

// Batches sent at once with an API key. The SDK retries rate limits. Local CLIs start a process
// per request, so they keep the default of three.
const API_PARALLEL = 6

export async function makeBrain(settings: Settings, model?: string): Promise<Brain> {
  const preferences = settings.researchPreferences
  if (settings.provider === 'chatgpt') return new LLMBrain(codexClient(model || '', true), undefined, preferences)
  if (settings.provider === 'codex') return new LLMBrain(codexClient(model || (settings.useCodexProfile ? settings.codexModel : ''), false, settings.useCodexProfile), undefined, preferences)
  if (settings.provider === 'claude-code') return new LLMBrain(claudeCodeClient(model || settings.claudeCodeModel), undefined, preferences)
  if (settings.provider === 'anthropic') {
    const key = await getKey('anthropic')
    if (!key) throw new Error('No Anthropic API key saved. Add one in Settings or switch to Demo mode.')
    return new LLMBrain(anthropicClient(key, model || settings.anthropicModel), API_PARALLEL, preferences)
  }
  if (settings.provider === 'openai') {
    const key = await getKey('openai')
    if (!key) throw new Error('No OpenAI API key saved. Add one in Settings or switch to Demo mode.')
    return new LLMBrain(openaiClient(key, model || settings.openaiModel), API_PARALLEL, preferences)
  }
  return new DemoBrain()
}

/** Run `fn` over `items` with at most `limit` in flight. After a failure, no further items start. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  let failed = false
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      // Promise.all rejects on the first failure, but sibling workers would otherwise keep
      // starting model requests whose answers nobody reads.
      while (!failed && next < items.length) {
        const i = next++
        try {
          out[i] = await fn(items[i], i)
        } catch (err) {
          failed = true
          throw err
        }
      }
    }),
  )
  return out
}

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

/** Extract structured insights for papers in batches, reporting progress between `from` and `to`. */
export async function extractInsights(ctx: RunCtx, papers: Paper[], topic: string, from = 0.3, to = 0.75) {
  const batches = chunk(papers, 8)
  let done = 0
  const results = await pool(batches, ctx.brain.parallel ?? 3, async (batch) => {
    try {
      const r = await ctx.brain.extract(batch, topic, ctx.signal)
      return r
    } catch (err) {
      if (ctx.signal.aborted) throw err
      ctx.emit('extract', `A batch failed (${(err as Error).message}); continuing`, from + (to - from) * (done / batches.length))
      return [] as PaperInsight[]
    } finally {
      done++
      ctx.emit('extract', `Read ${Math.min(done * 8, papers.length)} / ${papers.length} abstracts`, from + (to - from) * (done / batches.length))
    }
  })
  return Object.fromEntries(results.flat().map((i) => [i.paperId, i]))
}

/** The first publication date (YYYY-MM-DD) in a window of `years` ending today. */
export function publishedSince(years: NonNullable<YearWindow>, now = new Date()) {
  const start = new Date(now)
  start.setUTCFullYear(start.getUTCFullYear() - years)
  return start.toISOString().slice(0, 10)
}

/** plan → search → extract. Shared first half of every prototype. */
export async function buildCorpus(ctx: RunCtx, topic: string, years: YearWindow = null): Promise<ResearchCorpus> {
  if (ctx.savedCorpus) return ctx.savedCorpus
  ctx.emit('plan', `Planning searches with ${ctx.brain.label}`, 0.03)
  const queries = await ctx.brain.planQueries(topic, ctx.signal)

  const since = years ? publishedSince(years) : undefined
  const window = years ? ` published in the last ${years === 1 ? 'year' : `${years} years`}` : ''
  ctx.emit('search', `Searching ${queries.length} queries across scholarly indexes${window && ` for papers${window}`}`, 0.12)
  const papers = await searchAll(queries, ctx.settings, ctx.settings.maxPapers, ctx.signal, (m) => ctx.emit('search', m, 0.2), since, 'relevance')
  if (papers.length === 0) throw new Error(`No papers with abstracts${window} were found. Try ${years ? 'a longer period or ' : ''}a broader topic.`)
  ctx.emit('search', `Found ${papers.length} relevant papers`, 0.28)

  const insights = await extractInsights(ctx, papers, topic)
  return { topic, queries, papers, insights }
}

export function digestOf(corpus: ResearchCorpus): { digest: PaperDigest[]; keyToId: Record<string, string>; idToKey: Record<string, string> } {
  const digest = corpus.papers.map((paper, i) => ({ key: `P${i + 1}`, paper, insight: corpus.insights[paper.id] }))
  return {
    digest,
    keyToId: Object.fromEntries(digest.map((d) => [d.key, d.paper.id])),
    idToKey: Object.fromEntries(digest.map((d) => [d.paper.id, d.key])),
  }
}

/** Paper ids for keys a model returned. Unknown keys are dropped, including names every object inherits. */
export function paperIds(keyToId: Record<string, string>, keys: string[]) {
  return keys.flatMap((k) => (Object.hasOwn(keyToId, k) ? [keyToId[k]] : []))
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(model|method|algorithm|dataset|approach)s?\b/g, '').trim()

/**
 * Merge entity spellings across papers into canonical entities, with descriptions.
 * Returns: canonical entities and, for each, the paper ids that mention it.
 */
export async function canonicalEntities(ctx: RunCtx, corpus: ResearchCorpus) {
  const raw = new Map<string, { name: string; kind: EntityNote['kind']; papers: Set<string> }>()
  for (const ins of Object.values(corpus.insights)) {
    const add = (names: string[], kind: EntityNote['kind']) => {
      for (const name of names) {
        const k = `${kind}:${norm(name)}`
        if (!norm(name)) continue
        const e = raw.get(k) ?? { name, kind, papers: new Set<string>() }
        e.papers.add(ins.paperId)
        raw.set(k, e)
      }
    }
    add(ins.methods, 'method')
    add(ins.algorithms, 'algorithm')
    add(ins.datasets, 'dataset')
  }
  const list = [...raw.values()].sort((a, b) => b.papers.size - a.papers.size).slice(0, 90)

  let canon: Awaited<ReturnType<Brain['canonicalise']>>
  try {
    canon = await ctx.brain.canonicalise(list.map((e) => ({ name: e.name, kind: e.kind, count: e.papers.size })), corpus.topic, ctx.signal)
  } catch (err) {
    if (ctx.signal.aborted) throw err
    canon = list.map((e) => ({ name: e.name, kind: e.kind, aliases: [e.name], description: '' }))
  }

  const byNorm = new Map(list.map((e) => [norm(e.name), e]))
  return canon
    .map((c) => {
      const papers = new Set<string>()
      for (const alias of [c.name, ...c.aliases]) byNorm.get(norm(alias))?.papers.forEach((p) => papers.add(p))
      return { ...c, paperIds: [...papers] }
    })
    .filter((c) => c.paperIds.length > 0)
}
