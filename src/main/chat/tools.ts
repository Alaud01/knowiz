import { z } from 'zod'
import type { AtlasViewChange, NodeKind, Paper } from '@shared/types'
import { ATLAS_KINDS, TOOL_LABELS, describeChange, sectionVersion, type ChangeProposal, type ChatProposal } from '@shared/chat'
import { clip, type Notebook, type NotebookPaper } from './notebook'

// The chat tool registry. Every provider (OpenAI function calling, Codex over a private MCP
// server, the structured fallback loop and Demo) calls the same typed, validated handlers.
// Tools only read this notebook or record proposals; nothing here mutates saved data.

/** Indexed PDF text from Library documents linked to this notebook's papers. */
export interface EvidenceSource {
  quotes?(paper: Paper): { page: number; quote: string }[]
  /** Ranked page passages for papers that have indexed PDF text. */
  search(papers: Paper[], query: string, limit: number): Promise<{ index: number; page: number; document: string; text: string }[]>
  /** One page of a paper's indexed PDF, or null when unavailable. */
  page(paper: Paper, page: number, document?: string): Promise<{ text: string; pages: number } | null>
  /** Which papers have indexed PDF text. */
  available(papers: Paper[]): Promise<boolean[]>
}

export interface Limits {
  maxCalls: number // tool calls per reply
  maxRounds: number // model round trips per reply
  maxResultChars: number // one tool result
  maxTotalChars: number // all tool results of one reply
  maxProposals: number
}

const OVERRUNS = 4

export const LIMITS: Limits = { maxCalls: 14, maxRounds: 6, maxResultChars: 6000, maxTotalChars: 36000, maxProposals: 5 }

export interface SessionDeps {
  evidence?: EvidenceSource
  /** Ask once per reply before PDF text is sent to the provider. */
  confirmPdf?: () => Promise<boolean>
  /** Compact, user-facing progress ("Searching papers for “x”"). */
  progress?: (label: string) => void
  signal?: AbortSignal
  limits?: Partial<Limits>
}

const key = z.string().trim().min(2).max(12)
const nullableInt = (min: number, max: number) => z.number().int().min(min).max(max).nullish()
const PAPER_FIELDS = ['meta', 'abstract', 'summary', 'methods', 'findings', 'limitations', 'evidence', 'matrix', 'links'] as const

const Change = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add_papers'), query: z.string().trim().min(2).max(200), count: z.number().int().min(1).max(30) }),
  z.strictObject({ op: z.literal('expand'), paper: key, direction: z.enum(['references', 'citations']) }),
  z.strictObject({ op: z.literal('remove'), nodes: z.array(z.string().max(300)).min(1).max(100) }),
  z.strictObject({ op: z.literal('add_thread'), name: z.string().trim().min(1).max(80), summary: z.string().max(400), papers: z.array(key).min(1).max(100) }),
  z.strictObject({ op: z.literal('edit_brief'), section: z.string().trim().min(1).max(200), mode: z.enum(['replace', 'append']), text: z.string().trim().min(1).max(6000) }),
  z.strictObject({ op: z.literal('add_matrix_column'), label: z.string().trim().min(1).max(80), question: z.string().trim().min(3).max(1000) }),
])

type Ctx = ToolSession
interface Tool<S extends z.ZodType> {
  description: string
  schema: S
  progress: (args: z.infer<S>) => string
  run: (args: z.infer<S>, s: Ctx) => unknown | Promise<unknown>
}
const tool = <S extends z.ZodType>(t: Tool<S>) => t

const paperLine = (p: NotebookPaper) => ({ key: p.key, title: clip(p.paper.title, 160), year: p.paper.year, ...(p.removed ? { removedFromAtlas: true } : {}) })
const page = <T>(items: T[], offset: number, limit: number) => ({
  total: items.length,
  items: items.slice(offset, offset + limit),
  ...(offset + limit < items.length ? { next_offset: offset + limit } : {}),
})

// Keep paging metadata intact even when labels contain long escaped strings.
function fitPage(limit: number, budget: number, render: (size: number) => object) {
  let result = render(limit)
  while (limit > 1 && JSON.stringify(result).length > budget) {
    limit = Math.ceil(limit / 2)
    result = render(limit)
  }
  return result
}

export const TOOLS = {
  notebook_overview: tool({
    description: 'Overview of this notebook: paper count, views, Brief outline, Matrix columns, Atlas threads and node counts, most cited papers, PDF coverage.',
    schema: z.strictObject({}),
    progress: () => 'Reading the notebook overview',
    async run(_, s) {
      const nb = s.nb
      const years = nb.papers.map((p) => p.paper.year).filter((y): y is number => !!y)
      const types = new Map<string, number>()
      for (const p of nb.papers) if (p.insight?.studyType) types.set(p.insight.studyType, (types.get(p.insight.studyType) ?? 0) + 1)
      const kinds: Record<string, number> = {}
      for (const n of nb.atlas?.nodes ?? []) kinds[n.kind] = (kinds[n.kind] ?? 0) + 1
      const pdf = s.deps.evidence ? (await s.deps.evidence.available(nb.papers.map((p) => p.paper))).flatMap((ok, i) => (ok ? [nb.papers[i].key] : [])) : []
      return {
        topic: clip(nb.topic, 300),
        papers: nb.papers.length,
        keys: nb.papers.length ? `P1–P${nb.papers.length}` : null,
        years: years.length ? [Math.min(...years), Math.max(...years)] : null,
        study_types: Object.fromEntries([...types].sort((a, b) => b[1] - a[1]).slice(0, 8)),
        most_cited: [...nb.papers].sort((a, b) => b.paper.citationCount - a.paper.citationCount).slice(0, 8).map((p) => ({ ...paperLine(p), citations: p.paper.citationCount })),
        atlas: nb.atlas ? { nodes: kinds, threads: nb.atlas.themes.slice(0, 20).map((t) => ({ name: clip(t.name, 100), papers: t.paperIds.length })) } : 'not generated',
        brief: nb.brief ? { title: clip(nb.brief.title, 200), sections: nb.brief.sections.map((x, i) => `${i + 1}. ${clip(x.heading, 100)}`) } : 'not generated',
        matrix: nb.matrix ? { columns: nb.matrix.columns.map((c) => clip(c.label, 80)) } : 'not generated',
        pdf_text: s.deps.evidence ? { papers_with_indexed_pdf: pdf.length, keys: pdf.slice(0, 40) } : 'unavailable',
      }
    },
  }),

  search_papers: tool({
    description: 'Ranked search over this notebook\'s papers (titles, abstracts, extracted methods/findings, Matrix cells). Returns keys with short snippets.',
    schema: z.strictObject({
      query: z.string().trim().min(1).max(300),
      year_from: nullableInt(1000, 3000),
      year_to: nullableInt(1000, 3000),
      limit: nullableInt(1, 10),
      offset: nullableInt(0, 1000),
    }),
    progress: (a) => `Searching papers for “${clip(a.query, 60)}”`,
    run(a, s) {
      const hits = s.nb.search.search(a.query, (p) => (!a.year_from || (p.paper.year ?? 0) >= a.year_from) && (!a.year_to || (p.paper.year ?? 9999) <= a.year_to))
      const result = page(hits, a.offset ?? 0, a.limit ?? 6)
      return {
        ...result,
        items: result.items.map(({ item: p, score }) => ({
          ...paperLine(p),
          score: Math.round(score * 100) / 100,
          snippet: clip(p.insight?.tldr || p.paper.abstract, 260),
        })),
      }
    },
  }),

  get_papers: tool({
    description: 'Details for up to 8 papers by key. Choose only the fields you need: meta, abstract, summary, methods, findings, limitations, evidence (verified PDF quotes), matrix (row cells), links.',
    schema: z.strictObject({ keys: z.array(key).min(1).max(8), fields: z.array(z.enum(PAPER_FIELDS)).min(1).max(PAPER_FIELDS.length) }),
    progress: (a) => `Reading ${a.keys.slice(0, 4).join(', ')}${a.keys.length > 4 ? '…' : ''}`,
    async run(a, s) {
      const f = new Set(a.fields)
      if (f.has('evidence') && !(await s.consentPdf())) {
        return { error: 'PDF sharing is unavailable or was declined. Request other fields without evidence.' }
      }
      const budget = Math.floor((s.limits.maxResultChars - 300) / a.keys.length)
      return {
        papers: a.keys.map((k) => {
          const p = s.nb.paper(k)
          if (!p) return { key: k, error: 'No paper with this key in the notebook.' }
          const i = p.insight
          const out: Record<string, unknown> = { key: p.key, title: clip(p.paper.title, 200) }
          if (p.removed) out.removedFromAtlas = true
          if (f.has('meta')) Object.assign(out, {
            year: p.paper.year, venue: clip(p.paper.venue, 120) || null, citations: p.paper.citationCount,
            authors: p.paper.authors.slice(0, 6).map((x) => clip(x.name, 60)).join(', ') + (p.paper.authors.length > 6 ? ' et al.' : ''),
            study_type: i?.studyType ?? null,
          })
          if (f.has('abstract')) out.abstract = clip(p.paper.abstract, Math.min(1600, budget / 2)) || null
          if (f.has('summary') && i) Object.assign(out, { tldr: clip(i.tldr, 300), problem: clip(i.problem, 300) })
          if (f.has('methods') && i) Object.assign(out, { methods: i.methods.slice(0, 6), algorithms: i.algorithms.slice(0, 6), datasets: i.datasets.slice(0, 6), metrics: i.metrics.slice(0, 6) })
          if (f.has('findings') && i) out.findings = i.findings.slice(0, 4).map((x) => clip(x, 300))
          if (f.has('limitations') && i) out.limitations = i.limitations.slice(0, 3).map((x) => clip(x, 300))
          if (f.has('evidence')) out.pdf_quotes = (s.deps.evidence?.quotes?.(p.paper) ?? []).slice(0, 4).map((e) => ({ page: e.page, quote: clip(e.quote, 400) }))
          if (f.has('matrix') && s.nb.matrix) {
            const row = s.nb.matrix.cells[p.paper.id] ?? {}
            out.matrix = Object.fromEntries(s.nb.matrix.columns.map((c) => [clip(c.label, 60), clip(row[c.id] ?? '', 240)]))
          }
          if (f.has('links')) Object.assign(out, { doi: p.paper.doi, url: safeUrl(p.paper.url), pdf_url: safeUrl(p.paper.pdfUrl) })
          const text = JSON.stringify(out)
          return text.length > budget ? { key: p.key, title: out.title, note: 'Too long; request fewer fields or fewer papers.', ...pick(out, ['year', 'tldr']) } : out
        }),
      }
    },
  }),

  read_brief: tool({
    description: 'Read the Brief by part: outline, section (by number or heading; long sections page with offset), takeaways, timeline, comparison, open_problems, reading_path.',
    schema: z.strictObject({
      part: z.enum(['outline', 'section', 'takeaways', 'timeline', 'comparison', 'open_problems', 'reading_path']),
      section: z.string().trim().max(200).nullish(),
      offset: nullableInt(0, 200000),
    }),
    progress: (a) => (a.part === 'section' && a.section ? `Reading the Brief section “${clip(a.section, 50)}”` : 'Reading the Brief'),
    run(a, s) {
      const b = s.nb.brief
      if (!b) return { error: 'The Brief has not been generated for this notebook.' }
      switch (a.part) {
        case 'outline':
          return { title: clip(b.title, 200), dek: clip(b.dek, 400), sections: b.sections.map((x, i) => ({ number: i + 1, heading: clip(x.heading, 120), chars: x.body.length })) }
        case 'section': {
          const hit = a.section ? s.nb.section(a.section) : null
          if (!hit) return { error: 'No such section. Use part "outline" to list sections.', sections: b.sections.map((x) => clip(x.heading, 80)) }
          const size = s.limits.maxResultChars - 400
          const from = a.offset ?? 0
          const body = hit.section.body.slice(from, from + size)
          return { number: hit.index + 1, heading: hit.section.heading, text: body, ...(from + size < hit.section.body.length ? { next_offset: from + size } : {}) }
        }
        case 'takeaways': return { takeaways: b.keyTakeaways.slice(0, 12).map((t) => clip(t, 500)) }
        case 'timeline': return { timeline: b.timeline.slice(0, 30).map((t) => ({ year: t.year, event: clip(t.event, 200), papers: s.nb.keys(t.paperIds) })) }
        case 'comparison': return { approaches: b.methodComparison.slice(0, 12).map((m) => ({ approach: clip(m.approach, 120), best_for: clip(m.bestFor, 240), tradeoffs: clip(m.tradeoffs, 400), papers: s.nb.keys(m.paperIds) })) }
        case 'open_problems': return { open_problems: b.openProblems.slice(0, 12).map((t) => clip(t, 400)) }
        case 'reading_path': return { reading_path: b.readingPath.slice(0, 12).map((r) => ({ paper: s.nb.ref(r.paperId), why: clip(r.why, 240) })) }
      }
    },
  }),

  query_matrix: tool({
    description: 'Query the Matrix (papers x columns). Select columns and/or keys, filter (contains, not_contains, equals, reported, not_reported), sort by a column, "year" or "citations", or aggregate one column (value_counts, reported_count, numeric_summary). Paged.',
    schema: z.strictObject({
      columns: z.array(z.string().max(120)).max(8).nullish(),
      keys: z.array(key).max(60).nullish(),
      filters: z.array(z.strictObject({ column: z.string().max(120), op: z.enum(['contains', 'not_contains', 'equals', 'reported', 'not_reported']), value: z.string().max(200).nullish() })).max(4).nullish(),
      sort: z.strictObject({ column: z.string().max(120), descending: z.boolean() }).nullish(),
      aggregate: z.strictObject({ column: z.string().max(120), op: z.enum(['value_counts', 'reported_count', 'numeric_summary']) }).nullish(),
      limit: nullableInt(1, 25),
      offset: nullableInt(0, 5000),
    }),
    progress: () => 'Querying the Matrix',
    run(a, s) {
      const m = s.nb.matrix
      if (!m) return { error: 'The Matrix has not been generated for this notebook.' }
      const missing: string[] = []
      const col = (ref: string) => {
        const c = s.nb.column(ref)
        if (!c) missing.push(ref)
        return c
      }
      const cell = (p: NotebookPaper, id: string) => String(m.cells[p.paper.id]?.[id] ?? '')
      const reported = (v: string) => !!v.trim() && !/^(—|-|n\/?a|not reported|unknown|none)\.?$/i.test(v.trim())
      let rows = a.keys ? a.keys.map((k) => s.nb.paper(k)).filter((p): p is NotebookPaper => !!p) : s.nb.papers.filter((p) => m.cells[p.paper.id])
      for (const f of a.filters ?? []) {
        const c = col(f.column)
        if (!c) continue
        const v = (f.value ?? '').toLowerCase()
        rows = rows.filter((p) => {
          const x = cell(p, c.id)
          switch (f.op) {
            case 'contains': return x.toLowerCase().includes(v)
            case 'not_contains': return !x.toLowerCase().includes(v)
            case 'equals': return x.trim().toLowerCase() === v.trim()
            case 'reported': return reported(x)
            case 'not_reported': return !reported(x)
          }
        })
      }
      if (missing.length) return { error: `Unknown column: ${missing.map((x) => clip(x, 60)).join(', ')}`, columns: m.columns.map((c) => c.label) }
      if (a.aggregate) {
        const c = col(a.aggregate.column)
        if (!c) return { error: `Unknown column: ${clip(a.aggregate.column, 60)}`, columns: m.columns.map((c) => c.label) }
        const values = rows.map((p) => cell(p, c.id))
        if (a.aggregate.op === 'reported_count') return { column: c.label, rows: rows.length, reported: values.filter(reported).length }
        if (a.aggregate.op === 'numeric_summary') {
          const nums = values.map((v) => Number((v.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/) ?? [])[0])).filter((n) => Number.isFinite(n))
          return { column: c.label, rows: rows.length, numeric: nums.length, ...(nums.length ? { min: Math.min(...nums), max: Math.max(...nums), mean: Math.round((nums.reduce((x, y) => x + y, 0) / nums.length) * 1000) / 1000 } : {}) }
        }
        const counts = new Map<string, { n: number; keys: string[] }>()
        for (const [i, v] of values.entries()) {
          for (const part of v.split(/\s*[·;]\s*/)) {
            const label = part.trim().toLowerCase().slice(0, 80)
            if (!reported(label)) continue
            const e = counts.get(label) ?? { n: 0, keys: [] }
            e.n++
            if (e.keys.length < 8) e.keys.push(rows[i].key)
            counts.set(label, e)
          }
        }
        return { column: c.label, rows: rows.length, values: [...counts].sort((x, y) => y[1].n - x[1].n).slice(0, 20).map(([value, e]) => ({ value, count: e.n, papers: e.keys })) }
      }
      if (a.sort) {
        const by = a.sort.column.toLowerCase()
        const c = by === 'year' || by === 'citations' ? null : col(a.sort.column)
        if (!c && by !== 'year' && by !== 'citations') return { error: `Unknown column: ${clip(a.sort.column, 60)}`, columns: m.columns.map((c) => c.label) }
        const value = (p: NotebookPaper) => (by === 'year' ? p.paper.year ?? -Infinity : by === 'citations' ? p.paper.citationCount : cell(p, c!.id))
        const dir = a.sort.descending ? -1 : 1
        rows = [...rows].sort((x, y) => dir * compare(value(x), value(y)))
      }
      const cols = a.columns?.length ? a.columns.map(col).filter((c) => !!c) : m.columns.slice(0, 4)
      if (missing.length) return { error: `Unknown column: ${missing.map((x) => clip(x, 60)).join(', ')}`, columns: m.columns.map((c) => c.label) }
      const limit = a.limit ?? 10
      const width = Math.max(60, Math.floor((s.limits.maxResultChars - 600) / Math.max(1, Math.min(limit, rows.length)) / Math.max(1, cols.length)) - 20)
      const result = page(rows, a.offset ?? 0, limit)
      return {
        columns: cols.map((c) => c!.label),
        ...result,
        items: result.items.map((p) => ({ key: p.key, title: clip(p.paper.title, 80), year: p.paper.year, cells: cols.map((c) => clip(cell(p, c!.id), Math.min(240, width))) })),
      }
    },
  }),

  atlas_nodes: tool({
    description: 'List Atlas nodes by kind (paper, author, method, algorithm, dataset, concept, thread) and/or label query, most connected first. Paged.',
    schema: z.strictObject({ kind: z.enum([...ATLAS_KINDS, 'thread']).nullish(), query: z.string().max(200).nullish(), limit: nullableInt(1, 30), offset: nullableInt(0, 5000) }),
    progress: (a) => `Listing Atlas ${a.kind ?? 'node'}s`,
    run(a, s) {
      const atlas = s.nb.atlas
      if (!atlas) return { error: 'Atlas has not been generated for this notebook.' }
      const q = a.query?.trim().toLowerCase()
      if (a.kind === 'thread') {
        const threads = atlas.themes.map((t, i) => ({ thread: i + 1, name: clip(t.name, 100), summary: clip(t.summary, 200), papers: s.nb.keys(t.paperIds).slice(0, 20) }))
          .filter((t) => !q || t.name.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q))
        return page(threads, a.offset ?? 0, a.limit ?? 12)
      }
      const nodes = atlas.nodes
        .filter((n) => n.kind !== 'topic' && (!a.kind || n.kind === a.kind) && (!q || n.label.toLowerCase().includes(q)))
        .sort((x, y) => y.paperIds.length - x.paperIds.length || y.weight - x.weight)
        .map((n) => ({ id: s.nb.ref(n.id), kind: n.kind, label: clip(n.label, 120), papers: n.paperIds.length }))
      return page(nodes, a.offset ?? 0, a.limit ?? 15)
    },
  }),

  atlas_neighbors: tool({
    description: 'Relationships of one Atlas node (paper key, node id or exact label): connected nodes with relation type (wrote, uses, implements, evaluates-on, cites, tagged).',
    schema: z.strictObject({ node: z.string().trim().min(1).max(300), kind: z.enum(ATLAS_KINDS).nullish(), limit: nullableInt(1, 40), offset: nullableInt(0, 1000000) }),
    progress: (a) => `Tracing Atlas links of ${clip(a.node, 40)}`,
    run(a, s) {
      const atlas = s.nb.atlas
      if (!atlas) return { error: 'Atlas has not been generated for this notebook.' }
      const node = s.nb.node(a.node)
      if (!node) return { error: 'No such node. Use atlas_nodes or a paper key.' }
      const byId = new Map(atlas.nodes.map((n) => [n.id, n]))
      const out: { id: string; kind: NodeKind; label: string; relation: string; direction: 'out' | 'in' }[] = []
      for (const l of atlas.links) {
        const other = l.source === node.id ? l.target : l.target === node.id ? l.source : null
        const n = other && byId.get(other)
        if (!n || n.kind === 'topic' || (a.kind && n.kind !== a.kind)) continue
        out.push({ id: s.nb.ref(n.id), kind: n.kind, label: clip(n.label, 100), relation: l.kind, direction: l.source === node.id ? 'out' : 'in' })
      }
      return fitPage(a.limit ?? 25, s.limits.maxResultChars, (size) => ({
        node: { id: s.nb.ref(node.id), kind: node.kind, label: clip(node.label, 160), description: clip(node.description, 300) || undefined },
        ...page(out, a.offset ?? 0, size),
      }))
    },
  }),

  citations: tool({
    description: 'Citation links for a paper within this notebook (references it cites, papers citing it), plus its global citation count.',
    schema: z.strictObject({ key, direction: z.enum(['references', 'cited_by', 'both']), offset: nullableInt(0, 1000000), limit: nullableInt(1, 40) }),
    progress: (a) => `Checking citations of ${a.key}`,
    run(a, s) {
      const p = s.nb.paper(a.key)
      if (!p) return { error: 'No paper with this key in the notebook.' }
      const byOA = new Map(s.nb.papers.filter((x) => x.paper.openAlexId).map((x) => [x.paper.openAlexId!, x]))
      const refs = p.paper.references.map((r) => byOA.get(r)).filter((x): x is NotebookPaper => !!x && x !== p)
      const citedBy = p.paper.openAlexId ? s.nb.papers.filter((x) => x !== p && x.paper.references.includes(p.paper.openAlexId!)) : []
      const offset = a.offset ?? 0
      const total = Math.max(a.direction === 'cited_by' ? 0 : refs.length, a.direction === 'references' ? 0 : citedBy.length)
      return fitPage(a.limit ?? 20, s.limits.maxResultChars, (size) => ({
        paper: paperLine(p),
        global_citations: p.paper.citationCount,
        references_total: p.paper.references.length,
        indexed_by_openalex: !!p.paper.openAlexId,
        ...(a.direction !== 'cited_by' ? { references_in_notebook_total: refs.length, references_in_notebook: refs.slice(offset, offset + size).map(paperLine) } : {}),
        ...(a.direction !== 'references' ? { cited_by_in_notebook_total: citedBy.length, cited_by_in_notebook: citedBy.slice(offset, offset + size).map(paperLine) } : {}),
        ...(offset + size < total ? { next_offset: offset + size } : {}),
      }))
    },
  }),

  search_pdfs: tool({
    description: 'Search indexed PDF text of Library documents linked to this notebook\'s papers. Returns page-cited passages. Optionally restrict to paper keys.',
    schema: z.strictObject({ query: z.string().trim().min(2).max(300), keys: z.array(key).max(10).nullish(), limit: nullableInt(1, 8) }),
    progress: (a) => `Searching linked PDFs for “${clip(a.query, 60)}”`,
    async run(a, s) {
      const ev = s.deps.evidence
      if (!ev) return { error: 'PDF text is unavailable in this mode.' }
      const scope = a.keys ? a.keys.map((k) => s.nb.paper(k)).filter((p): p is NotebookPaper => !!p) : s.nb.papers
      if (!scope.length) return { error: 'No matching papers.' }
      if (!(await s.consentPdf())) return { error: 'PDF sharing is unavailable or was declined for this reply.' }
      const limit = a.limit ?? 5
      const hits = await ev.search(scope.map((p) => p.paper), a.query, limit)
      const each = Math.floor((s.limits.maxResultChars - 300) / Math.max(1, hits.length)) - 120
      return {
        passages: hits.slice(0, limit).map((h) => ({ key: scope[h.index]?.key, page: h.page, document: h.document, text: clip(h.text, Math.min(900, each)) })),
        ...(hits.length ? {} : { note: 'No indexed PDF passage matched. The papers may have no linked, indexed PDF.' }),
      }
    },
  }),

  read_pdf_page: tool({
    description: 'Read one page of a paper\'s linked, indexed Library PDF using the document ID from search_pdfs when available. Use offset for long pages.',
    schema: z.strictObject({ key, document: z.string().max(64).nullish(), page: z.number().int().min(1).max(5000), offset: nullableInt(0, 100000) }),
    progress: (a) => `Reading ${a.key} PDF page ${a.page}`,
    async run(a, s) {
      const ev = s.deps.evidence
      if (!ev) return { error: 'PDF text is unavailable in this mode.' }
      const p = s.nb.paper(a.key)
      if (!p) return { error: 'No paper with this key in the notebook.' }
      if (!(await s.consentPdf())) return { error: 'PDF sharing is unavailable or was declined for this reply.' }
      const found = await ev.page(p.paper, a.page, a.document ?? undefined)
      if (!found) return { error: 'No indexed PDF page for this paper. For multiple PDFs, pass the document ID from search_pdfs.' }
      const size = s.limits.maxResultChars - 300
      const from = a.offset ?? 0
      return { key: p.key, page: a.page, pages: found.pages, text: found.text.slice(from, from + size), ...(from + size < found.text.length ? { next_offset: from + size } : {}) }
    },
  }),

  search_chat: tool({
    description: 'Search earlier messages of this notebook\'s chat that are not in the recent context.',
    schema: z.strictObject({ query: z.string().trim().min(1).max(300), limit: nullableInt(1, 8) }),
    progress: () => 'Searching earlier chat',
    run(a, s) {
      const words = [...new Set(a.query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
      const hits = s.nb.history
        .map((m, i) => ({ m, i, score: words.filter((w) => m.text.toLowerCase().includes(w)).length }))
        .filter((h) => h.score > 0)
        .sort((x, y) => y.score - x.score || y.i - x.i)
        .slice(0, a.limit ?? 4)
      return { total_messages: s.nb.history.length, matches: hits.map((h) => ({ message: h.i + 1, role: h.m.role, text: clip(h.m.text, 700) })) }
    },
  }),

  set_view: tool({
    description: 'Change only what Atlas shows (no data changes, applied immediately): focus a node, show only some node kinds, or highlight a thread by name.',
    schema: z.strictObject({ focus: z.string().max(300).nullish(), show_kinds: z.array(z.enum(ATLAS_KINDS)).min(1).max(6).nullish(), thread: z.string().max(120).nullish() }),
    progress: () => 'Adjusting the Atlas view',
    run(a, s) {
      if (!s.nb.atlas) return { error: 'Atlas has not been generated; view changes are unavailable.' }
      const done: string[] = []
      if (a.focus) {
        const n = s.nb.node(a.focus)
        if (!n) return { error: 'No such node to focus.' }
        s.view.select = n.id
        done.push(`focused ${s.nb.ref(n.id)}`)
      }
      if (a.show_kinds) {
        s.view.showKinds = [...new Set(a.show_kinds)]
        done.push(`showing ${s.view.showKinds.join(', ')}`)
      }
      if (a.thread) {
        const i = s.nb.atlas.themes.findIndex((t) => t.name.toLowerCase() === a.thread!.trim().toLowerCase())
        if (i < 0) return { error: 'No thread with that name. Use atlas_nodes with kind "thread".' }
        s.view.thread = i
        done.push(`highlighted “${s.nb.atlas.themes[i].name}”`)
      }
      return done.length ? { applied: done } : { error: 'Nothing to change.' }
    },
  }),

  propose_changes: tool({
    description: 'Propose changes for the user to confirm in the app: add_papers (scholarly search), expand (references/citations of a paper), remove (Atlas nodes), add_thread (group papers), edit_brief (replace/append a section), add_matrix_column. Nothing is applied until the user confirms; only propose what they asked for.',
    schema: z.strictObject({ changes: z.array(Change).min(1).max(5) }),
    progress: () => 'Preparing proposed changes',
    run(a, s) {
      const results = a.changes.map((c) => s.propose(c))
      return { results, note: 'Proposals wait for the user to confirm them in the app. Tell the user what you proposed; do not say it is done.' }
    },
  }),
} satisfies Record<string, Tool<z.ZodType>>

export type ToolName = keyof typeof TOOLS
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[]

function compare(a: string | number, b: string | number) {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  const na = Number(String(a).replace(/,/g, '').match(/^-?\d+(?:\.\d+)?/)?.[0])
  const nb = Number(String(b).replace(/,/g, '').match(/^-?\d+(?:\.\d+)?/)?.[0])
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
  return String(a).localeCompare(String(b))
}

function pick(o: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))
}

function safeUrl(u: string | null) {
  return u && /^https?:\/\//i.test(u) ? clip(u, 300) : null
}

/**
 * JSON Schema accepted by OpenAI strict function calling and by MCP clients:
 * every property required (optional ones are nullable), no oneOf/const, no string length keywords.
 */
export function providerSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as Record<string, unknown>
  delete json.$schema
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) {
      // Ranges are enforced by validation (and reported back to the model); keep the catalog small.
      if (['minLength', 'maxLength', 'pattern', 'default', 'minimum', 'maximum', 'minItems'].includes(k)) continue
      if (k === 'oneOf') out.anyOf = walk(v)
      else if (k === 'const') out.enum = [v]
      else out[k] = walk(v)
    }
    // anyOf [X, null] with a primitive X becomes {type: [X, "null"]}.
    const any = out.anyOf as Record<string, unknown>[] | undefined
    if (any?.length === 2 && any[1].type === 'null' && typeof any[0].type === 'string' && any[0].type !== 'object') {
      delete out.anyOf
      Object.assign(out, any[0], { type: [any[0].type, 'null'] })
      if (Array.isArray(out.enum)) out.enum = [...(out.enum as unknown[]), null]
    }
    if (out.type === 'object') {
      out.additionalProperties = false
      out.properties ??= {}
      out.required = Object.keys(out.properties as object)
    }
    return out
  }
  return walk(json) as Record<string, unknown>
}

export interface ToolDefinition {
  name: ToolName
  description: string
  parameters: Record<string, unknown>
}

let cachedDefinitions: ToolDefinition[] | undefined
export function toolDefinitions(): ToolDefinition[] {
  cachedDefinitions ??= TOOL_NAMES.map((name) => ({ name, description: TOOLS[name].description, parameters: providerSchema(TOOLS[name].schema) }))
  return cachedDefinitions
}

/** Per-reply tool state: budgets, duplicate detection, proposals and view changes. */
export class ToolSession {
  readonly nb: Notebook
  readonly deps: SessionDeps
  readonly limits: Limits
  readonly proposals: ChatProposal[] = []
  readonly view: AtlasViewChange = {}
  calls = 0
  chars = 0
  rounds = 0
  exhausted = false
  overruns = 0
  /** Called when calls continue well past the budget. */
  onOverrun?: () => void
  private seen = new Map<string, number>()
  private counts = new Map<string, number>()
  private pdfConsent?: Promise<boolean>

  constructor(nb: Notebook, deps: SessionDeps = {}) {
    this.nb = nb
    this.deps = deps
    this.limits = { ...LIMITS, ...deps.limits }
  }

  definitions() {
    return toolDefinitions()
  }

  consentPdf() {
    this.pdfConsent ??= this.deps.confirmPdf ? this.deps.confirmPdf().catch(() => false) : Promise.resolve(true)
    return this.pdfConsent
  }

  /** Run one tool call. Always resolves with a bounded JSON string; only cancellation throws. */
  async call(name: string, raw: unknown): Promise<string> {
    this.deps.signal?.throwIfAborted()
    const t = (TOOLS as Record<string, Tool<z.ZodType>>)[name]
    if (!Object.hasOwn(TOOLS, name)) return JSON.stringify({ error: `Unknown tool “${clip(name, 60)}”. Available: ${TOOL_NAMES.join(', ')}` })
    if (this.calls >= this.limits.maxCalls || this.chars >= this.limits.maxTotalChars) {
      this.exhausted = true
      // Transports that run their own loop (Codex) are stopped if the model ignores the budget.
      if (++this.overruns > OVERRUNS) this.onOverrun?.()
      return JSON.stringify({ error: 'The tool budget for this reply is used up. Answer now with what you have.' })
    }
    this.calls++
    let args = raw
    if (typeof raw === 'string') {
      try {
        args = raw.trim() ? JSON.parse(raw) : {}
      } catch {
        return JSON.stringify({ error: 'Arguments must be a JSON object.' })
      }
    }
    const parsed = t.schema.safeParse(normalizeArgs(args))
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')
      return JSON.stringify({ error: `Invalid arguments. ${clip(issues, 400)}` })
    }
    const signature = name + JSON.stringify(parsed.data)
    const previous = this.seen.get(signature)
    if (previous !== undefined) return JSON.stringify({ note: `Same call as call #${previous}; reuse that result instead of repeating it.` })
    this.seen.set(signature, this.calls)
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1)
    this.deps.progress?.(t.progress(parsed.data))
    let result: unknown
    try {
      result = await t.run(parsed.data, this)
    } catch (err) {
      this.deps.signal?.throwIfAborted()
      // Library and network errors can mention local details. Report a generic failure.
      result = { error: err instanceof ToolError ? err.message : 'This lookup failed. Try a different request.' }
    }
    this.deps.signal?.throwIfAborted()
    let text = JSON.stringify(result) ?? '{}'
    if (text.length > this.limits.maxResultChars) text = JSON.stringify({ truncated: true, partial: text.slice(0, this.limits.maxResultChars - 120) })
    const left = this.limits.maxTotalChars - this.chars
    if (text.length > left) {
      this.exhausted = true
      text = JSON.stringify({ truncated: true, partial: text.slice(0, Math.max(0, left - 160)), note: 'Tool budget reached. Answer now.' })
    }
    this.chars += text.length
    return text
  }

  /** Validate and record one proposal. Paper keys stay as keys so citations survive regeneration. */
  propose(c: z.infer<typeof Change>): { ok: boolean; id?: string; summary?: string; error?: string } {
    if (this.proposals.length >= this.limits.maxProposals) return { ok: false, error: 'Too many proposals in one reply.' }
    const graph = c.op === 'add_papers' || c.op === 'expand' || c.op === 'remove' || c.op === 'add_thread'
    if (graph && !this.nb.atlas) return { ok: false, error: 'Atlas is not generated; ask the user to generate Atlas first.' }
    let change: ChangeProposal
    switch (c.op) {
      case 'add_papers':
        change = { op: 'add_papers', query: c.query, count: c.count }
        break
      case 'expand': {
        const p = this.nb.paper(c.paper)
        if (!p) return { ok: false, error: `Unknown paper ${clip(c.paper, 12)}.` }
        if (!p.paper.openAlexId) return { ok: false, error: `${p.key} is not indexed by OpenAlex, so its citations cannot be expanded.` }
        change = { op: 'expand', paper: p.key, direction: c.direction }
        break
      }
      case 'remove': {
        const refs = c.nodes.map((r) => ({ r, n: this.nb.node(r) }))
        const bad = refs.filter((x) => !x.n || x.n.kind === 'topic').map((x) => clip(x.r, 40))
        if (bad.length) return { ok: false, error: `Unknown nodes: ${bad.slice(0, 5).join(', ')}` }
        change = { op: 'remove', nodes: [...new Set(refs.map((x) => this.nb.ref(x.n!.id)))] }
        break
      }
      case 'add_thread': {
        const papers = c.papers.map((k) => this.nb.paper(k))
        if (papers.some((p) => !p)) return { ok: false, error: 'Some paper keys are not in the notebook.' }
        change = { op: 'add_thread', name: c.name, summary: c.summary, papers: [...new Set(papers.map((p) => p!.key))] }
        break
      }
      case 'edit_brief': {
        if (!this.nb.brief) return { ok: false, error: 'The Brief has not been generated.' }
        const hit = this.nb.section(c.section)
        if (!hit) return { ok: false, error: 'No such Brief section. Use read_brief outline.' }
        // A heading can name several sections. Only a section number picks one of them.
        const ref = c.section.trim().toLowerCase()
        if (!/^\d+$/.test(ref)) {
          const headings = this.nb.brief.sections.map((x) => x.heading.trim().toLowerCase())
          const exact = headings.filter((h) => h === ref).length
          if ((exact || headings.filter((h) => h.includes(ref)).length) > 1) {
            return { ok: false, error: `Several Brief sections match “${clip(c.section, 60)}”. Use the section number from read_brief outline.` }
          }
        }
        // Bind the edit to this exact section and its current text; it is refused if either changes.
        change = { op: 'edit_brief', section: hit.section.heading, index: hit.index, base: sectionVersion(hit.section), mode: c.mode, text: c.text }
        break
      }
      case 'add_matrix_column': {
        if (!this.nb.matrix) return { ok: false, error: 'The Matrix has not been generated.' }
        if (this.nb.column(c.label)) return { ok: false, error: 'A Matrix column with this label exists.' }
        change = { op: 'add_matrix_column', label: c.label, question: c.question }
        break
      }
    }
    const signature = JSON.stringify(change)
    if (this.proposals.some((p) => JSON.stringify(p.change) === signature)) return { ok: false, error: 'Already proposed.' }
    const proposal: ChatProposal = { id: `c${this.proposals.length + 1}-${Math.random().toString(36).slice(2, 8)}`, change, summary: describeChange(change), status: 'pending' }
    this.proposals.push(proposal)
    return { ok: true, id: proposal.id, summary: proposal.summary }
  }

  /** "Searched papers ×2", for the line under a reply. */
  activity() {
    return [...this.counts].map(([name, n]) => (TOOL_LABELS[name] ?? name) + (n > 1 ? ` ×${n}` : ''))
  }
}

/** Errors whose message is safe to show the model. */
export class ToolError extends Error {}

// Optional fields are nullish, so models that omit them (non-strict transports) still validate.
function normalizeArgs(args: unknown) {
  return args && typeof args === 'object' && !Array.isArray(args) ? args : {}
}
