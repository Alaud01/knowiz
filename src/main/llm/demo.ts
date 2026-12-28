import type { NodeKind, Paper, PaperInsight } from '@shared/types'
import type { Brain, BriefDraft, PaperDigest, UpdateReview, UpdateReviewInput } from './brain'
import type { ToolChatRequest, ToolChatResult } from '../chat/loops'

// Keyless heuristic "brain": lets every prototype run end-to-end with no account.
// Quality is far below a real model, but the graph, page and table all populate.

const sentences = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean)
const STOP = new Set(['We', 'The', 'In', 'This', 'Our', 'However', 'These', 'It', 'Results', 'AND', 'OR', 'II', 'III', 'IV', 'USA', 'UK', 'COVID'])
const METRICS = /\b(accuracy|F1|BLEU|ROUGE|AUC|AUROC|RMSE|MAE|precision|recall|perplexity|mAP|IoU|top-1|top-5|odds ratio|hazard ratio|p-value|sensitivity|specificity)\b/gi
const DATASET = /\b([A-Z][A-Za-z0-9-]{2,}(?:\s[A-Z0-9][A-Za-z0-9-]+)?)\s+(?:dataset|benchmark|corpus|cohort)\b/g
const ACRONYM = /\b(?:[A-Z][a-z]*){0,2}[A-Z]{2,}[A-Za-z0-9-]*\b|\b[A-Z][a-z]+[A-Z][A-Za-z0-9]*\b/g

function uniq(xs: string[], n: number) {
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))].slice(0, n)
}

function heuristicInsight(p: Paper): PaperInsight {
  const ss = sentences(p.abstract)
  const lower = p.abstract.toLowerCase()
  const studyType = /\b(survey|review|meta-analysis)\b/.test(lower)
    ? 'survey/review'
    : /\b(we (propose|introduce|present)|novel)\b/.test(lower)
      ? 'new method'
      : /\b(benchmark|dataset)\b/.test(lower)
        ? 'benchmark/dataset'
        : /\b(trial|participants|patients)\b/.test(lower)
          ? 'clinical/field trial'
          : 'empirical study'
  const algos = (p.abstract.match(ACRONYM) ?? []).filter((a) => !STOP.has(a) && a.length <= 24)
  const datasets = [...p.abstract.matchAll(DATASET)].map((m) => m[1]).filter((d) => !STOP.has(d))
  return {
    paperId: p.id,
    tldr: ss[0]?.slice(0, 220) ?? p.title,
    problem: ss.find((s) => /\b(problem|challenge|question|aim|goal)\b/i.test(s)) ?? ss[0] ?? '',
    studyType,
    methods: p.concepts.slice(0, 3),
    algorithms: uniq(algos, 4),
    datasets: uniq(datasets, 3),
    metrics: uniq((p.abstract.match(METRICS) ?? []).map((m) => m.toLowerCase()), 3),
    findings: ss.filter((s) => /\b(show|demonstrate|achiev|outperform|improv|found|reveal|result)/i.test(s)).slice(0, 2),
    limitations: ss.filter((s) => /\b(however|limitation|limited|remains|future work|but)\b/i.test(s)).slice(0, 1),
  }
}

/** Shorten at a word boundary with an ellipsis. */
function clip(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,;:]+$/, '') + '…'
}

function cite(keys: string[]) {
  return keys.length ? ` [${keys.join('][')}]` : ''
}

export class DemoBrain implements Brain {
  label = 'Demo mode (no LLM)'

  async planQueries(topic: string) {
    return [topic]
  }

  async document(paper: Paper, _question: string, passages: { page: number; text: string }[]) {
    return { ...heuristicInsight({ ...paper, abstract: passages.map(p => p.text).join(' ') }),
      evidence: passages.slice(0, 3).map(p => ({ page: p.page, quote: p.text.slice(0, 200) })) }
  }

  async extract(papers: Paper[]) {
    return papers.map(heuristicInsight)
  }

  async canonicalise(entities: { name: string; kind: 'method' | 'algorithm' | 'dataset'; count: number }[]) {
    return entities.map((e) => ({ ...e, aliases: [e.name], description: `Mentioned in ${e.count} paper${e.count > 1 ? 's' : ''} in this set.` }))
  }

  async themes(digest: PaperDigest[], topic: string) {
    const byConcept = new Map<string, string[]>()
    for (const d of digest) for (const c of d.paper.concepts.slice(0, 3)) byConcept.set(c, [...(byConcept.get(c) ?? []), d.key])
    const themes = [...byConcept.entries()]
      .filter(([, ks]) => ks.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 6)
      .map(([name, keys]) => ({ name, summary: `${keys.length} papers tagged with “${name}”.`, paperKeys: keys }))
    const years = digest.map((d) => d.paper.year).filter((y): y is number => !!y)
    const top = [...digest].sort((a, b) => b.paper.citationCount - a.paper.citationCount).slice(0, 3)
    return {
      overview: `Demo mode: this overview is assembled from metadata, not written by a model. The set holds ${digest.length} papers on “${topic}” published ${Math.min(...years)}–${Math.max(...years)}. The most-cited are ${top.map((t) => `“${t.paper.title}”${cite([t.key])}`).join(', ')}.\n\nConnect Claude or OpenAI in Settings for real summaries, extracted methods, and cleaner entities.`,
      themes,
    }
  }

  async brief(digest: PaperDigest[], topic: string): Promise<BriefDraft> {
    const byYear = [...digest].filter((d) => d.paper.year).sort((a, b) => a.paper.year! - b.paper.year!)
    const top = [...digest].sort((a, b) => b.paper.citationCount - a.paper.citationCount)
    const { themes } = await this.themes(digest, topic)
    return {
      title: topic.replace(/^\w/, (c) => c.toUpperCase()),
      dek: `A metadata-only digest of ${digest.length} papers (demo mode — connect a model for a written brief).`,
      keyTakeaways: top.slice(0, 4).map((d) => `${d.insight?.tldr ?? d.paper.title}${cite([d.key])}`),
      sections: themes.slice(0, 4).map((t) => ({
        heading: t.name,
        body: t.paperKeys
          .slice(0, 4)
          .map((k) => {
            const d = digest.find((x) => x.key === k)!
            return `- **${d.paper.title}** (${d.paper.year ?? 'n.d.'}): ${d.insight?.tldr ?? ''} [${k}]`
          })
          .join('\n'),
      })),
      timeline: byYear
        .filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 7)) === 0)
        .slice(0, 8)
        .map((d) => ({ year: d.paper.year!, event: d.paper.title, paperKeys: [d.key] })),
      methodComparison: themes.slice(0, 4).map((t) => ({ approach: t.name, bestFor: '—', tradeoffs: 'Connect a model to compare approaches.', paperKeys: t.paperKeys.slice(0, 3) })),
      openProblems: digest.flatMap((d) => d.insight?.limitations ?? []).slice(0, 4),
      readingPath: top.slice(0, 6).map((d) => ({ paperKey: d.key, why: `${d.paper.citationCount.toLocaleString()} citations.` })),
    }
  }

  /** Without a model nothing can judge a paper against the Brief, so this only restates abstracts. */
  async reviewUpdate(input: UpdateReviewInput): Promise<UpdateReview> {
    const TAGS: Record<string, string> = {
      'new method': 'New method',
      'survey/review': 'New review',
      'benchmark/dataset': 'New benchmark',
      'clinical/field trial': 'New trial',
      theory: 'New theory',
    }
    const papers = input.digest.map(({ key, paper, insight }) => ({
      key,
      relevant: true,
      why: clip(insight?.findings[0] ?? insight?.tldr ?? sentences(paper.abstract)[0] ?? paper.title, 240),
      tag: TAGS[insight?.studyType ?? ''] ?? 'New evidence',
      challenges: false,
    }))
    const [first, ...rest] = input.digest
    const summary =
      input.kind === 'summary' && first
        ? [
            `**${input.digest.length} new paper${input.digest.length > 1 ? 's' : ''} matched this topic.** The closest match is “${first.paper.title}”${cite([first.key])}. ${first.insight?.tldr ?? ''}`.trim(),
            ...(rest.length ? [`**Also new.** ${rest.slice(0, 4).map((d) => `“${d.paper.title}”${cite([d.key])}`).join('; ')}.`] : []),
            'Demo mode assembles this summary from abstracts. Choose an AI provider in Settings to judge what the papers change in your Brief.',
          ]
        : []
    return { papers, summary, suggestions: [] }
  }

  async answerColumn(question: string, papers: PaperDigest[]) {
    const words = question.toLowerCase().match(/[a-z]{4,}/g) ?? []
    return papers.map(({ key, paper, insight }) => {
      const hit = sentences(insight?.evidence?.map(e => e.quote).join(' ') || paper.abstract).find((s) => words.some((w) => s.toLowerCase().includes(w)))
      return { paperKey: key, answer: hit ? hit.slice(0, 160) : 'Not reported' }
    })
  }

  /** Keyword rules standing in for a model. They call the same notebook tools a model would. */
  async chat({ message, session, signal, onText }: ToolChatRequest): Promise<ToolChatResult> {
    const msg = message.trim()
    const lower = msg.toLowerCase()
    const nb = session.nb
    const call = async (name: string, args: object) => JSON.parse(await session.call(name, args)) as Record<string, any>
    const kindWords: [RegExp, NodeKind][] = [
      [/\bpapers?\b/, 'paper'],
      [/\bauthors?\b|\bpeople\b/, 'author'],
      [/\bmethods?\b/, 'method'],
      [/\balgorithms?\b|\bmodels?\b/, 'algorithm'],
      [/\bdatasets?\b|\bbenchmarks?\b/, 'dataset'],
      [/\bconcepts?\b/, 'concept'],
    ]
    const named = () => {
      const keys = [...new Set(msg.toUpperCase().match(/\bP\d{1,4}\b/g) ?? [])].filter((k) => nb.paper(k))
      const nodes = (nb.atlas?.nodes ?? []).filter((n) => n.kind !== 'topic' && n.kind !== 'paper' && n.label.length > 2 && lower.includes(n.label.toLowerCase())).map((n) => n.id)
      const titled = nb.papers.filter((p) => lower.includes(p.paper.title.toLowerCase().slice(0, 40))).map((p) => p.key)
      return [...new Set([...keys, ...titled, ...nodes])]
    }
    const proposed = (r: Record<string, any>, ok: string) => {
      const first = r.results?.[0]
      return first?.ok ? ok : `I couldn’t propose that: ${first?.error ?? r.error ?? 'unknown error'}`
    }
    let reply: string
    const add = lower.match(/\b(?:add|find|search for|more)\b.*?\b(?:papers?|work|research)\s+(?:on|about|for|covering)\s+(.+)/)
    const column = msg.match(/\badd (?:a |an )?(?:matrix )?column\s+(?:for|on|about|called|named)?\s*["“]?([^"”?.]{2,60})["”]?/i)
    if (add) {
      const query = add[1].replace(/[.?!]+$/, '').slice(0, 120)
      reply = proposed(await call('propose_changes', { changes: [{ op: 'add_papers', query, count: 8 }] }), `I proposed searching for papers on “${query}”. Confirm below to add the best matches to the map.`)
    } else if (column) {
      const label = column[1].trim()
      reply = proposed(await call('propose_changes', { changes: [{ op: 'add_matrix_column', label, question: `What does the paper report about ${label}?` }] }), `I proposed a Matrix column “${label}”. Confirm below to fill it in for every paper.`)
    } else if (/\b(remove|hide|drop|delete)\b/.test(lower) && named().length) {
      const nodes = named()
      reply = proposed(await call('propose_changes', { changes: [{ op: 'remove', nodes }] }), `I proposed removing ${nodes.length} node${nodes.length > 1 ? 's' : ''} from the map. Confirm below to remove ${nodes.length > 1 ? 'them' : 'it'}.`)
    } else if (/\b(group|thread|cluster)\b/.test(lower) && named().filter((k) => nb.paper(k)).length >= 2) {
      const papers = named().filter((k) => nb.paper(k))
      reply = proposed(await call('propose_changes', { changes: [{ op: 'add_thread', name: `Chat: ${msg.slice(0, 40)}`, summary: 'Papers grouped from chat.', papers }] }), `I proposed grouping ${papers.join(', ')} into a new thread. Confirm below to add it.`)
    } else if (/\b(only|just)\b/.test(lower) && kindWords.some(([re]) => re.test(lower))) {
      const kinds = kindWords.filter(([re]) => re.test(lower)).map(([, k]) => k)
      const r = await call('set_view', { show_kinds: kinds })
      reply = r.error ? `I couldn’t change the view: ${r.error}` : `Showing only ${kinds.join(', ')} nodes.`
    } else if (/\b(focus|select|zoom|where is|show me)\b/.test(lower) && named().length) {
      const r = await call('set_view', { focus: named()[0] })
      reply = r.error ? `I couldn’t focus it: ${r.error}` : 'Here it is: I selected it on the map.'
    } else if (/\bbrief\b|\bsections?\b/.test(lower) && nb.brief) {
      const r = await call('read_brief', { part: 'outline' })
      reply = `The Brief “${r.title}” has ${r.sections.length} sections:\n\n${r.sections.map((x: { number: number; heading: string }) => `${x.number}. ${x.heading}`).join('\n')}\n\nDemo mode can list and search; connect a model in Settings to discuss them.`
    } else {
      const r = await call('search_papers', { query: msg, limit: 4 })
      const hits = (r.items ?? []) as { key: string; title: string; year: number | null; snippet: string }[]
      reply = hits.length
        ? `Demo mode ranks the notebook’s papers against your words; connect a model in Settings for real answers. The closest papers:\n\n${hits.map((h) => `- **${h.title}** (${h.year ?? 'n.d.'}): ${h.snippet} [${h.key}]`).join('\n')}`
        : 'Demo mode only understands simple requests such as “add papers on …”, “remove …”, “only show methods”, “focus on P3” or “add a column for sample size”. Connect a model in Settings to ask anything.'
    }
    // Stream it word by word like a model would.
    for (const piece of reply.match(/\S+\s*/g) ?? []) {
      signal.throwIfAborted()
      onText(piece)
      await new Promise((r) => setTimeout(r, 18))
    }
    return { text: reply, usage: { rounds: 1, transport: 'demo' } }
  }
}
