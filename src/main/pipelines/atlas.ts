import { z } from 'zod'
import type { ChatContext, AtlasChatMessage, AtlasChatReply, AtlasResult, AtlasViewChange, GraphLink, GraphNode, Paper, ResearchCorpus } from '@shared/types'
import type { ChangeProposal, ChatUsage } from '@shared/chat'
import { Notebook } from '../chat/notebook'
import { ToolSession, type EvidenceSource } from '../chat/tools'
import { CHAT_SYSTEM, estimateTokens, turnContext } from '../chat/context'
import { toolTokens } from '../chat/loops'
import { withPreferences } from '../llm/preferences'
import { citationsOf, normaliseAuthors, referencesOf, searchAll } from '../sources'
import { normTitle } from '../sources/http'
import { buildCorpus, canonicalEntities, digestOf, extractInsights, paperIds, type RunCtx } from './common'

type Entity = Awaited<ReturnType<typeof canonicalEntities>>[number]

/** Prototype A — a force-directed knowledge graph of papers, people, methods, algorithms and datasets. */
export async function runAtlas(ctx: RunCtx, topic: string): Promise<AtlasResult> {
  const corpus = await buildCorpus(ctx, topic)

  ctx.emit('synthesize', 'Merging entities and mapping research threads', 0.78)
  const { digest, keyToId } = digestOf(corpus)
  // Neither request needs the other's answer.
  const [entities, { overview, themes }] = await Promise.all([
    canonicalEntities(ctx, corpus),
    ctx.brain.themes(digest, topic, ctx.signal),
  ])

  ctx.emit('synthesize', 'Laying out the graph', 0.97)
  const { nodes, links } = layoutGraph(corpus, entities, [])
  ctx.emit('done', `Graph ready: ${nodes.length} nodes, ${links.length} links`, 1)
  return {
    corpus,
    nodes,
    links,
    overview,
    themes: themes.map((t) => ({ name: t.name, summary: t.summary, paperIds: paperIds(keyToId, t.paperKeys) })),
    paperKeys: keyToId,
  }
}

/** Nodes and links for a corpus. Nodes listed in `removed` (and their links) are left out. */
function layoutGraph(full: ResearchCorpus, entities: Entity[], removed: string[]): { nodes: GraphNode[]; links: GraphLink[] } {
  const gone = new Set(removed)
  const corpus = { ...full, papers: full.papers.filter((p) => !gone.has(p.id)) }
  const topic = corpus.topic
  const nodes: GraphNode[] = []
  const links: GraphLink[] = []
  const paperIds = new Set(corpus.papers.map((p) => p.id))
  const topicId = 'topic'
  nodes.push({ id: topicId, kind: 'topic', label: topic, weight: 10, paperIds: [...paperIds] })

  // Papers
  for (const p of corpus.papers) {
    nodes.push({
      id: p.id,
      kind: 'paper',
      label: p.title,
      weight: 1.5 + Math.log10(1 + p.citationCount),
      paperIds: [p.id],
      description: corpus.insights[p.id]?.tldr ?? p.abstract.slice(0, 240),
    })
  }

  // Concepts shared by >= 3 papers act as hubs around the topic.
  const conceptPapers = new Map<string, string[]>()
  for (const p of corpus.papers) for (const c of p.concepts) conceptPapers.set(c, [...(conceptPapers.get(c) ?? []), p.id])
  const hubs = [...conceptPapers.entries()].filter(([, ps]) => ps.length >= 3).sort((a, b) => b[1].length - a[1].length).slice(0, 14)
  const linkedToHub = new Set<string>()
  for (const [name, ps] of hubs) {
    const id = `concept:${name}`
    nodes.push({ id, kind: 'concept', label: name, weight: 2 + ps.length / 3, paperIds: ps })
    links.push({ source: topicId, target: id, kind: 'about' })
    for (const pid of ps) {
      links.push({ source: pid, target: id, kind: 'tagged' })
      linkedToHub.add(pid)
    }
  }
  for (const p of corpus.papers) if (!linkedToHub.has(p.id)) links.push({ source: topicId, target: p.id, kind: 'about' })

  // Methods / algorithms / datasets: keep shared ones first, then fill up with singletons.
  const sorted = [...entities].sort((a, b) => b.paperIds.length - a.paperIds.length)
  const kept = [...sorted.filter((e) => e.paperIds.length >= 2), ...sorted.filter((e) => e.paperIds.length < 2)].slice(0, 70)
  const relation = { method: 'uses', algorithm: 'implements', dataset: 'evaluates-on' } as const
  for (const e of kept) {
    const id = `${e.kind}:${e.name}`
    if (nodes.some((n) => n.id === id)) continue
    nodes.push({ id, kind: e.kind, label: e.name, weight: 1.5 + e.paperIds.length, paperIds: e.paperIds, description: e.description })
    for (const pid of e.paperIds) if (paperIds.has(pid)) links.push({ source: pid, target: id, kind: relation[e.kind] })
  }

  // Authors with 2+ papers in the set, else the leading authors of the most cited papers.
  const authorPapers = new Map<string, { name: string; papers: string[] }>()
  for (const p of corpus.papers)
    for (const a of p.authors) {
      const e = authorPapers.get(a.id) ?? { name: a.name, papers: [] }
      e.papers.push(p.id)
      authorPapers.set(a.id, e)
    }
  let authors = [...authorPapers.entries()].filter(([, a]) => a.papers.length >= 2)
  if (authors.length < 6) {
    const lead = new Set([...corpus.papers].sort((a, b) => b.citationCount - a.citationCount).slice(0, 12).map((p) => p.authors[0]?.id))
    authors = [...authorPapers.entries()].filter(([id, a]) => a.papers.length >= 2 || lead.has(id))
  }
  for (const [id, a] of authors.slice(0, 45)) {
    nodes.push({ id: `author:${id}`, kind: 'author', label: a.name, weight: 1 + a.papers.length, paperIds: a.papers })
    for (const pid of a.papers) links.push({ source: `author:${id}`, target: pid, kind: 'wrote' })
  }

  // Citation links inside the set (OpenAlex records carry reference lists).
  const byOA = new Map(corpus.papers.filter((p) => p.openAlexId).map((p) => [p.openAlexId!, p.id]))
  for (const p of corpus.papers) for (const ref of p.references) if (byOA.has(ref)) links.push({ source: p.id, target: byOA.get(ref)!, kind: 'cites' })

  return withoutNodes(nodes, links, removed)
}

function withoutNodes(nodes: GraphNode[], links: GraphLink[], removed: string[]) {
  if (removed.length === 0) return { nodes, links }
  const gone = new Set(removed)
  return {
    nodes: nodes.filter((n) => !gone.has(n.id)).map((n) => (n.paperIds.some((id) => gone.has(id)) ? { ...n, paperIds: n.paperIds.filter((id) => !gone.has(id)) } : n)),
    links: links.filter((l) => !gone.has(l.source) && !gone.has(l.target)),
  }
}

// ---------- Chat: questions about the notebook, and confirmed edits to the map ----------

/** Graph edits a confirmed proposal can make. Validated again here: the renderer is untrusted. */
export const Action = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_papers'), query: z.string().trim().min(2).max(200), count: z.number().int().min(1).max(30).catch(10) }),
  z.object({ op: z.literal('expand'), paper: z.string().max(300), direction: z.enum(['references', 'citations']) }),
  z.object({ op: z.literal('remove'), nodes: z.array(z.string().max(300)).max(300) }),
  z.object({ op: z.literal('add_thread'), name: z.string().trim().min(1).max(80), summary: z.string().max(400).catch(''), papers: z.array(z.string().max(300)).max(300) }),
])
type Action = z.infer<typeof Action>

export interface ChatDeps {
  evidence?: EvidenceSource
  confirmPdf?: () => Promise<boolean>
}

/**
 * Answer a chat turn. The model gets a bounded summary of the notebook and fetches anything
 * else through the tool registry. Proposed edits are returned for the user to confirm; only
 * view changes (focus, filters) apply immediately.
 */
export async function atlasChat(
  ctx: RunCtx, result: AtlasResult, message: string, onText: (delta: string, reset?: boolean) => void, context?: ChatContext, deps: ChatDeps = {},
): Promise<AtlasChatReply> {
  const nb = new Notebook(result, context)
  const session = new ToolSession(nb, { ...deps, signal: ctx.signal, progress: (label) => ctx.emit('search', label, 0.3) })
  const prompt = turnContext(nb, message)
  const system = withPreferences(CHAT_SYSTEM, ctx.settings?.researchPreferences)
  const contextTokens = estimateTokens(system + prompt) + toolTokens(session.definitions(), true)
  ctx.emit('synthesize', `Asking ${ctx.brain.label}`, 0.05)
  const answer = await ctx.brain.chat({ system, prompt, message, session, signal: ctx.signal, onText })
  ctx.signal.throwIfAborted()
  const usage: ChatUsage = { ...answer.usage, toolCalls: session.calls, contextTokens }
  const activity = session.activity()
  const proposals = session.proposals
  const reply: AtlasChatMessage = {
    role: 'assistant',
    text: answer.text.trim() || (proposals.length ? 'I proposed the changes below.' : '(no reply)'),
    ...(proposals.length ? { proposals } : {}),
    ...(activity.length ? { activity } : {}),
    usage,
  }
  ctx.emit('done', 'Answered', 1)
  return { result: { ...result, chat: [...(result.chat ?? []), { role: 'user', text: message }, reply] }, view: nb.atlas ? session.view : {} }
}

/** Apply one Atlas proposal the user confirmed. */
export async function atlasApply(ctx: RunCtx, result: AtlasResult, change: ChangeProposal): Promise<AtlasChatReply & { change: string; changed: boolean }> {
  const action = Action.parse(change)
  const view: AtlasViewChange = {}
  const applied = await applyAction(ctx, result, action, view)
  const summary = applied.change ?? 'Nothing needed to change.'
  ctx.emit('done', summary, 1)
  return { result: applied.result, view, change: summary, changed: applied.result !== result }
}

/** A node reference from the model: a paper key ("P3"), a node id, or a node's exact label. */
function resolveNode(result: AtlasResult, ref: string): string | null {
  const r = ref.trim()
  if (result.paperKeys[r.toUpperCase()]) return result.paperKeys[r.toUpperCase()]
  if (result.nodes.some((n) => n.id === r)) return r
  const lower = r.toLowerCase()
  return result.nodes.find((n) => n.label.toLowerCase() === lower)?.id ?? null
}

async function applyAction(ctx: RunCtx, result: AtlasResult, a: Action, view: AtlasViewChange): Promise<{ result: AtlasResult; change?: string }> {
  switch (a.op) {
    case 'add_papers': {
      ctx.emit('search', `Searching for papers on “${a.query}”`, 0.3)
      const found = await searchAll([a.query], ctx.settings, a.count, ctx.signal, (m) => ctx.emit('search', m, 0.35))
      const next = await addPapers(ctx, result, found)
      const n = next.corpus.papers.length - result.corpus.papers.length
      return { result: next, change: n ? `Added ${n} paper${n > 1 ? 's' : ''} on “${a.query}”` : `No new papers found for “${a.query}”` }
    }
    case 'expand': {
      const id = resolveNode(result, a.paper)
      const paper = result.corpus.papers.find((p) => p.id === id)
      if (!paper?.openAlexId) return { result, change: `Could not expand ${a.paper}: it is not indexed by OpenAlex` }
      ctx.emit('search', a.direction === 'references' ? 'Fetching the papers it cites' : 'Fetching papers that cite it', 0.3)
      const found = a.direction === 'references' ? await referencesOf(paper.openAlexId, 12, ctx.signal) : await citationsOf(paper.openAlexId, 12, ctx.signal)
      const next = await addPapers(ctx, result, found.map(normaliseAuthors))
      const n = next.corpus.papers.length - result.corpus.papers.length
      const what = a.direction === 'references' ? 'it cites' : 'citing it'
      return { result: next, change: n ? `Added ${n} paper${n > 1 ? 's' : ''} ${what}` : `No new papers ${what} were found` }
    }
    case 'remove': {
      const ids = [...new Set(a.nodes.map((r) => resolveNode(result, r)).filter((id): id is string => !!id && id !== 'topic'))]
      if (ids.length === 0) return { result }
      const removed = [...new Set([...(result.removed ?? []), ...ids])]
      return { result: { ...result, ...withoutNodes(result.nodes, result.links, ids), removed }, change: `Removed ${ids.length} node${ids.length > 1 ? 's' : ''}` }
    }
    case 'add_thread': {
      const paperIds = [...new Set(a.papers.map((r) => resolveNode(result, r)).filter((id): id is string => !!id && result.corpus.papers.some((p) => p.id === id)))]
      if (paperIds.length === 0) return { result }
      view.thread = result.themes.length
      return { result: { ...result, themes: [...result.themes, { name: a.name, summary: a.summary, paperIds }] }, change: `New research thread: ${a.name}` }
    }
  }
}

/** Add papers to a map: read their abstracts, re-merge entities across the whole set, and rebuild the graph. */
async function addPapers(ctx: RunCtx, result: AtlasResult, found: Paper[]): Promise<AtlasResult> {
  const haveIds = new Set(result.corpus.papers.map((p) => p.id))
  const haveTitles = new Set(result.corpus.papers.map((p) => normTitle(p.title)))
  const fresh = found.filter((p) => !haveIds.has(p.id) && !haveTitles.has(normTitle(p.title)) && p.abstract.length > 80)
  if (fresh.length === 0) return result
  ctx.emit('extract', `Reading ${fresh.length} new abstracts`, 0.45)
  const insights = { ...result.corpus.insights, ...(await extractInsights(ctx, fresh, result.corpus.topic, 0.45, 0.75)) }
  const corpus = { ...result.corpus, papers: [...result.corpus.papers, ...fresh], insights }
  ctx.emit('synthesize', 'Merging entities and redrawing the graph', 0.85)
  const entities = await canonicalEntities(ctx, corpus)
  const { nodes, links } = layoutGraph(corpus, entities, result.removed ?? [])
  // Papers are only ever appended, so existing [P#] keys keep pointing at the same papers.
  return { ...result, corpus, nodes, links, paperKeys: digestOf(corpus).keyToId }
}
