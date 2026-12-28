import { paperKeys, type FollowKind, type UpdatePaper, type UpdateSuggestion } from '../../shared/follow'
import type { BriefResult, MatrixResult, Paper, PaperInsight, ResearchCorpus, Settings } from '../../shared/types'
import type { Brain, PaperDigest } from '../llm/brain'
import type { ResearchOutcome } from './scheduler'

// One update for a followed topic. It never edits the saved topic: it finds recent papers the
// topic has not seen, ranks them against the topic, and asks the brain what they change. The
// user decides what to add.

export type SearchFn = (
  queries: string[],
  settings: Settings,
  limit: number,
  signal: AbortSignal,
  note: (msg: string) => void,
  since: string,
) => Promise<Paper[]>

export type ExtractFn = (papers: Paper[], topic: string, signal: AbortSignal) => Promise<Record<string, PaperInsight>>

export interface UpdateInput {
  topic: string
  corpus: ResearchCorpus
  brief?: Omit<BriefResult, 'corpus'>
  matrix?: Omit<MatrixResult, 'corpus'>
  /** Keys (see paperKeys) of every paper already in the topic or reported by earlier updates. */
  seen: Set<string>
  since: number
  kind: FollowKind
  settings: Settings
  brain: Brain
  signal: AbortSignal
  search: SearchFn
  extract: ExtractFn
}

/** Indexes publish with a delay, so look back a little before the window and rely on dedupe. */
export const LOOKBACK = 14 * 24 * 60 * 60_000
export const MAX_NEW = 10
export const MIN_RELEVANCE = 0.3

const STOP = new Set(
  'a an and are as at be by can do does for from has have how in into is it its of on or that the their this to using via was were what which why with within without based study studies effect effects analysis approach approaches method methods new towards toward review'.split(' '),
)
const tokens = (text: string) =>
  (text.toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) ?? []).filter((t) => !STOP.has(t)).map((t) => (t.length > 4 ? t.replace(/(ies|es|s)$/, '') : t))

/** Local, model-free score of how closely a paper matches the topic's question, searches and concepts. */
export function relevance(paper: Paper, topic: string, queries: string[], concepts: Set<string>): number {
  const topicTokens = tokens(topic)
  const core = new Set(topicTokens)
  const extra = new Set(queries.flatMap(tokens).filter((t) => !core.has(t)))
  const titleTokens = tokens(paper.title)
  const textTokens = [...titleTokens, '|', ...tokens(paper.abstract)]
  const title = new Set(titleTokens)
  const text = new Set(textTokens)
  // Adjacent pairs ("drug discovery") separate the topic from papers sharing only generic words.
  const pairs = (list: string[]) => new Set(list.slice(1).map((t, i) => `${list[i]} ${t}`))
  const corePairs = pairs(topicTokens)
  const share = (terms: Set<string>, within: Set<string>) => (terms.size ? [...terms].filter((t) => within.has(t)).length / terms.size : 0)
  const conceptHits = paper.concepts.filter((c) => concepts.has(c.toLowerCase())).length
  const score =
    0.4 * share(core, text) +
    0.25 * (corePairs.size ? share(corePairs, pairs(textTokens)) : share(core, text)) +
    0.15 * share(core, title) +
    0.1 * (extra.size ? share(extra, text) : share(core, text)) +
    0.1 * Math.min(1, conceptHits / 2)
  return Math.round(Math.min(1, score) * 100) / 100
}

/** Drop citations of keys that do not exist and renumber the rest. */
function remapCitations(text: string, map: Map<string, string>) {
  return text
    .replace(/\[(N\d+(?:\s*[,;]\s*N\d+)*)\]/g, (_m, keys: string) => {
      const kept = keys.split(/\s*[,;]\s*/).flatMap((k) => (map.has(k) ? [map.get(k)!] : []))
      return kept.length ? kept.map((k) => `[${k}]`).join('') : ''
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:])/g, '$1')
    .trim()
}

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export async function researchUpdate(input: UpdateInput): Promise<ResearchOutcome> {
  const { topic, corpus, signal } = input
  const notes: string[] = []
  const queries = [...new Set([topic, ...corpus.queries])].slice(0, 6)
  const candidates = await input.search(queries, input.settings, 40, signal, (m) => notes.push(m), isoDate(input.since - LOOKBACK))
  signal.throwIfAborted()

  const seen = new Set(input.seen)
  const fresh: Paper[] = []
  for (const paper of candidates) {
    const keys = paperKeys(paper)
    if (keys.some((k) => seen.has(k))) continue
    keys.forEach((k) => seen.add(k))
    fresh.push(paper)
  }
  const concepts = new Set(corpus.papers.flatMap((p) => p.concepts.map((c) => c.toLowerCase())))
  const ranked = fresh
    .map((paper) => ({ paper, relevance: relevance(paper, topic, queries, concepts) }))
    .filter((r) => r.relevance >= MIN_RELEVANCE)
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, MAX_NEW)
  const base = { searched: candidates.length, notes, analyzedWith: input.brain.label }
  if (!ranked.length) return { ...base, papers: [], summary: [], suggestions: [] }

  const insights = await input.extract(
    ranked.map((r) => r.paper),
    topic,
    signal,
  )
  signal.throwIfAborted()
  const digest: PaperDigest[] = ranked.map((r, i) => ({ key: `N${i + 1}`, paper: r.paper, insight: insights[r.paper.id] }))
  const review = await input.brain.reviewUpdate(
    {
      topic,
      kind: input.kind,
      digest,
      brief: input.brief && {
        title: input.brief.title,
        takeaways: input.brief.keyTakeaways,
        sections: input.brief.sections.map((s) => s.heading),
        openProblems: input.brief.openProblems,
      },
      columns: input.matrix?.columns.map((c) => c.label) ?? [],
    },
    signal,
  )
  signal.throwIfAborted()

  // Keep papers the review did not reject, renumbered N1.. in rank order.
  const verdicts = new Map(review.papers.map((p) => [p.key, p]))
  const kept = digest.filter((d) => verdicts.get(d.key)?.relevant !== false)
  const renumber = new Map(kept.map((d, i) => [d.key, `N${i + 1}`]))
  const papers: UpdatePaper[] = kept.map((d) => {
    const v = verdicts.get(d.key)
    return {
      key: renumber.get(d.key)!,
      paper: d.paper,
      insight: d.insight,
      relevance: ranked.find((r) => r.paper === d.paper)!.relevance,
      why: (v?.why || d.insight?.tldr || '').slice(0, 400),
      tag: (v?.tag || 'New evidence').slice(0, 40),
      challenges: !!v?.challenges,
    }
  })
  const summary = input.kind === 'summary' ? review.summary.map((p) => remapCitations(p, renumber)).filter(Boolean).slice(0, 5) : []
  const suggestions: UpdateSuggestion[] = review.suggestions
    .map((s, i) => ({
      id: `s${i + 1}`,
      target: s.target,
      text: remapCitations(s.text, renumber).slice(0, 600),
      paperKeys: [...new Set(s.paperKeys.flatMap((k) => (renumber.has(k) ? [renumber.get(k)!] : [])))],
      status: 'open' as const,
    }))
    // A suggestion must rest on at least one paper the update reports.
    .filter((s) => s.text && s.paperKeys.length)
    .slice(0, 3)
  return { ...base, papers, summary, suggestions }
}
