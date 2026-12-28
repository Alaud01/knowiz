import type { Paper, Settings } from '@shared/types'
import { normTitle } from './http'
import { searchOpenAlex } from './openalex'
import { searchArxiv } from './arxiv'
import { searchSemanticScholar } from './semanticscholar'

export { referencesOf, citationsOf } from './openalex'

const authorKey = (name: string) => `name:${name.toLowerCase().replace(/[^a-z]+/g, ' ').trim()}`

/** Normalise author ids by name so the same person merges across sources. */
export function normaliseAuthors(p: Paper): Paper {
  return { ...p, authors: p.authors.map((a) => ({ id: authorKey(a.name), name: a.name })) }
}

function merge(a: Paper, b: Paper): Paper {
  // Prefer the OpenAlex record (has citation links); fill gaps from the other.
  const [base, other] = a.source === 'openalex' ? [a, b] : b.source === 'openalex' ? [b, a] : [a, b]
  return {
    ...base,
    abstract: base.abstract.length >= other.abstract.length ? base.abstract : other.abstract,
    pdfUrl: base.pdfUrl ?? other.pdfUrl,
    doi: base.doi ?? other.doi,
    citationCount: Math.max(base.citationCount, other.citationCount),
    concepts: [...new Set([...base.concepts, ...other.concepts])].slice(0, 10),
  }
}

/**
 * Fan the planned queries out to every enabled source, dedupe by DOI / title,
 * and rank by reciprocal-rank fusion with a light citation prior.
 */
export async function searchAll(
  queries: string[],
  settings: Settings,
  limit: number,
  signal: AbortSignal,
  note: (msg: string) => void,
  since?: string, // YYYY-MM-DD: only papers published on or after this date
  order: 'newest' | 'relevance' = 'newest', // with `since`, what arXiv returns first
): Promise<Paper[]> {
  const perQuery = Math.max(8, Math.ceil((limit * 1.6) / queries.length))
  const jobs: { label: string; run: () => Promise<Paper[]> }[] = []
  for (const q of queries) {
    if (settings.sources.openalex) jobs.push({ label: 'OpenAlex', run: () => searchOpenAlex(q, perQuery, signal, since) })
    if (settings.sources.arxiv) jobs.push({ label: 'arXiv', run: () => searchArxiv(q, Math.ceil(perQuery / 2), signal, since, order) })
    if (settings.sources.semanticScholar) jobs.push({ label: 'Semantic Scholar', run: () => searchSemanticScholar(q, perQuery, signal, since) })
  }

  const results = await Promise.allSettled(jobs.map((j) => j.run()))
  // A dated search that reached no source must fail rather than report "nothing new".
  if (since && !jobs.length) throw new Error('No literature sources are enabled in Settings.')
  if (since && results.every((r) => r.status === 'rejected')) {
    signal.throwIfAborted()
    throw new Error(`No literature source could be reached (${(results[0] as PromiseRejectedResult).reason?.message ?? 'offline'}).`)
  }
  const failures = new Map<string, string>()
  const scored = new Map<string, { paper: Paper; score: number }>()
  const keyOf = new Map<string, string>() // doi / title -> canonical key

  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      if (!signal.aborted) failures.set(jobs[i].label, (r.reason as Error)?.message ?? 'failed')
      return
    }
    r.value.forEach((p, rank) => {
      if (!p.abstract || p.abstract.length < 80) return
      const t = normTitle(p.title)
      const existing = (p.doi && keyOf.get(p.doi.toLowerCase())) || keyOf.get(t)
      const rrf = 1 / (10 + rank)
      if (existing) {
        const e = scored.get(existing)!
        e.paper = merge(e.paper, p)
        e.score += rrf
      } else {
        const key = p.id
        scored.set(key, { paper: normaliseAuthors(p), score: rrf })
        keyOf.set(t, key)
        if (p.doi) keyOf.set(p.doi.toLowerCase(), key)
      }
    })
  })
  if (failures.size) note(`Some sources were unavailable: ${[...failures].map(([k, v]) => `${k} (${v})`).join(', ')}`)

  return [...scored.values()]
    .map((e) => ({ ...e, score: e.score + Math.log10(1 + e.paper.citationCount) * 0.015 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((e) => e.paper)
}
