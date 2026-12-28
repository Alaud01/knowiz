import type { AtlasChatMessage, AtlasResult, BriefResult, ChatContext, GraphNode, MatrixColumn, Paper, PaperInsight } from '@shared/types'

// One notebook (topic) as the chat tools see it. Built per turn from the data the
// renderer already holds; it never reaches outside this topic.

const STOP = new Set(('a an and are as at be by can do does for from has have how in into is it its of on or our that the their them then there these this those to was we were what when where which while who why will with within without you your ' +
  'paper papers study studies show shows about compare between using used use based').split(' '))

/** Lower-cased word tokens with light suffix stemming, minus stop words. */
export function tokens(text: string): string[] {
  const out: string[] = []
  for (const raw of text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (raw.length < 2 || STOP.has(raw)) continue
    out.push(stem(raw))
  }
  return out
}

function stem(w: string) {
  if (w.length <= 4 || /\d/.test(w)) return w
  for (const suffix of ['ations', 'ation', 'ments', 'ment', 'ings', 'ing', 'ies', 'ers', 'er', 'ed', 'es', 'ly', 's']) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) return suffix === 'ies' ? w.slice(0, -3) + 'y' : w.slice(0, -suffix.length)
  }
  return w
}

function trigrams(text: string) {
  const grams = new Map<string, number>()
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const w = ` ${word} `
    for (let i = 0; i + 3 <= w.length; i++) grams.set(w.slice(i, i + 3), (grams.get(w.slice(i, i + 3)) ?? 0) + 1)
  }
  return grams
}

function cosine(a: Map<string, number>, b: Map<string, number>) {
  let dot = 0
  let na = 0
  let nb = 0
  for (const [k, v] of a) {
    na += v * v
    const o = b.get(k)
    if (o) dot += v * o
  }
  for (const v of b.values()) nb += v * v
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** Remove control characters and clip to `max` characters, marking the cut. */
export function clip(text: unknown, max: number): string {
  const s = String(text ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
  return s.length > max ? s.slice(0, Math.max(0, max - 1)).trimEnd() + '…' : s
}

/**
 * Hybrid lexical ranking: BM25 over weighted fields plus character-trigram similarity, which
 * catches spelling and morphology variants (e.g. "transformer" vs "Transformers", "RLHF" vs "RL-HF").
 * There is no local embedding model, so this is the closest local stand-in for semantic relevance.
 */
export class SearchIndex<T> {
  private docs: { item: T; tf: Map<string, number>; len: number; grams: Map<string, number> }[] = []
  private df = new Map<string, number>()
  private avg = 1

  constructor(items: T[], fields: (item: T) => [text: string, weight: number][]) {
    for (const item of items) {
      const tf = new Map<string, number>()
      let len = 0
      const all: string[] = []
      for (const [text, weight] of fields(item)) {
        if (!text) continue
        all.push(text.slice(0, 4000))
        for (const t of tokens(text)) {
          tf.set(t, (tf.get(t) ?? 0) + weight)
          len += weight
        }
      }
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1)
      this.docs.push({ item, tf, len, grams: trigrams(all.join(' ').slice(0, 6000)) })
    }
    this.avg = this.docs.reduce((n, d) => n + d.len, 0) / Math.max(1, this.docs.length) || 1
  }

  search(query: string, filter?: (item: T) => boolean): { item: T; score: number }[] {
    const q = [...new Set(tokens(query))]
    const qGrams = trigrams(query)
    const n = this.docs.length
    const out: { item: T; score: number }[] = []
    for (const d of this.docs) {
      if (filter && !filter(d.item)) continue
      let bm25 = 0
      for (const t of q) {
        const f = d.tf.get(t)
        if (!f) continue
        const idf = Math.log(1 + (n - (this.df.get(t) ?? 0) + 0.5) / ((this.df.get(t) ?? 0) + 0.5))
        bm25 += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.len / this.avg)))
      }
      const fuzzy = cosine(qGrams, d.grams)
      const score = bm25 + 4 * fuzzy
      if (bm25 > 0 || fuzzy > 0.18) out.push({ item: d.item, score })
    }
    return out.sort((a, b) => b.score - a.score)
  }
}

export interface NotebookPaper {
  key: string
  paper: Paper
  insight?: PaperInsight
  removed: boolean
}

export type BriefView = Omit<BriefResult, 'corpus'>

export class Notebook {
  readonly topic: string
  readonly papers: NotebookPaper[]
  readonly byKey = new Map<string, NotebookPaper>()
  readonly keyOf = new Map<string, string>()
  readonly atlas: AtlasResult | null
  readonly brief: BriefView | null
  readonly matrix: { columns: MatrixColumn[]; cells: Record<string, Record<string, string>> } | null
  readonly history: AtlasChatMessage[]
  readonly context: ChatContext | undefined
  private index?: SearchIndex<NotebookPaper>

  constructor(map: AtlasResult, context?: ChatContext) {
    this.context = context
    this.topic = map.corpus.topic
    const removed = new Set(map.removed ?? [])
    // Keys follow corpus order, which is append-only, so [P#] citations stay stable.
    this.papers = map.corpus.papers.map((paper, i) => ({ key: `P${i + 1}`, paper, insight: map.corpus.insights?.[paper.id], removed: removed.has(paper.id) }))
    for (const p of this.papers) {
      this.byKey.set(p.key, p)
      this.keyOf.set(p.paper.id, p.key)
    }
    this.atlas = context?.hasAtlas === false ? null : map
    this.brief = context?.notebook?.brief ?? null
    const m = context?.notebook?.matrix
    this.matrix = m && Array.isArray(m.columns) ? { columns: m.columns, cells: m.cells ?? {} } : null
    this.history = map.chat ?? []
  }

  get search() {
    this.index ??= new SearchIndex(this.papers, (p) => {
      const i = p.insight
      const cells = this.matrix ? Object.values(this.matrix.cells[p.paper.id] ?? {}).join(' ') : ''
      return [
        [p.paper.title, 3],
        [p.paper.abstract, 1],
        [i ? [i.tldr, i.problem, i.studyType].join(' ') : '', 1.5],
        [i ? [...i.methods, ...i.algorithms, ...i.datasets, ...i.metrics].join(' ') : '', 2],
        [i ? [...i.findings, ...i.limitations].join(' ') : '', 1],
        [p.paper.concepts.join(' '), 1],
        [cells, 0.5],
        [p.paper.authors.slice(0, 12).map((a) => a.name).join(' ') + ' ' + (p.paper.venue ?? ''), 0.5],
      ]
    })
    return this.index
  }

  /** A paper key ("P3", "p3"), or null. */
  paper(ref: string): NotebookPaper | null {
    const k = ref.trim().toUpperCase().replace(/^\[|\]$/g, '')
    return this.byKey.get(k) ?? null
  }

  /** Resolve a paper key, node id or exact node label to an Atlas node id. */
  node(ref: string): GraphNode | null {
    if (!this.atlas) return null
    const r = ref.trim()
    const p = this.paper(r)
    const id = p ? p.paper.id : r
    return this.atlas.nodes.find((n) => n.id === id) ?? this.atlas.nodes.find((n) => n.label.toLowerCase() === r.toLowerCase()) ?? null
  }

  /** "P3" for a paper id, else the node id, so models only ever see stable keys. */
  ref(id: string) {
    return this.keyOf.get(id) ?? id
  }

  section(ref: string) {
    const sections = this.brief?.sections ?? []
    const r = ref.trim().toLowerCase()
    const n = Number(r)
    if (Number.isInteger(n) && n >= 1 && n <= sections.length) return { index: n - 1, section: sections[n - 1] }
    const index = sections.findIndex((s) => s.heading.trim().toLowerCase() === r)
    const loose = index >= 0 ? index : sections.findIndex((s) => s.heading.toLowerCase().includes(r))
    return loose >= 0 && r ? { index: loose, section: sections[loose] } : null
  }

  column(ref: string): MatrixColumn | null {
    const r = ref.trim().toLowerCase()
    return this.matrix?.columns.find((c) => c.id.toLowerCase() === r || c.label.toLowerCase() === r) ?? null
  }

  /** Map stored paper ids in a Brief structure to keys. */
  keys(ids: string[] | undefined) {
    return (ids ?? []).map((id) => this.keyOf.get(id)).filter((k): k is string => !!k)
  }
}
