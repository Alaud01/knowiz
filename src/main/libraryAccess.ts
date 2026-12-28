import { createHash } from 'node:crypto'
import type { Paper, ResearchCorpus } from '../shared/types'
import type { EvidenceSource } from './chat/tools'

// Chat access to Library PDF text is bound to one saved notebook, as the main process stored
// it. The renderer only names the notebook; which papers (and so which Library documents)
// may be read is decided from the saved file, never from paper records the renderer sends.

export interface SavedNotebook {
  id: string
  topic: string
  papers: Paper[]
  quotes: Record<string, { page: number; quote: string }[]>
}

/** The saved notebook `id` from its file on disk, or null when it is missing or malformed. */
export function savedNotebook(file: unknown, id: string): SavedNotebook | null {
  if (!file || typeof file !== 'object') return null
  const { meta, result } = file as { meta?: { id?: unknown; topic?: unknown }; result?: { corpus?: { topic?: unknown; papers?: unknown; insights?: ResearchCorpus["insights"] } } }
  if (meta?.id !== id) return null
  const papers = result?.corpus?.papers
  if (!Array.isArray(papers)) return null
  const valid = papers.filter((p): p is Paper => !!p && typeof p === 'object' && typeof (p as Paper).id === 'string' && !!(p as Paper).id)
  const topic = typeof meta.topic === 'string' ? meta.topic : typeof result?.corpus?.topic === 'string' ? result.corpus.topic : ''
  const insights = result?.corpus?.insights
  const quotes = Object.fromEntries(valid.map(p => {
    const refs = insights?.[p.id]?.evidence
    return [p.id, Array.isArray(refs) ? refs.filter(r => r && Number.isInteger(r.page) && typeof r.quote === 'string')
      .slice(0, 4).map(({ page, quote }) => ({ page, quote: quote.slice(0, 400) })) : []]
  }))
  return { id, topic, papers: valid, quotes }
}

/**
 * Evidence limited to a saved notebook's papers. Each requested paper is matched by id to the
 * saved corpus and only the saved record (its DOI, OpenAlex id and title) is used to find
 * Library documents, so a forged paper record cannot reach another notebook's PDFs.
 * Results keep the indexes of the requested list.
 */
export function notebookEvidence(source: EvidenceSource, notebook: SavedNotebook): EvidenceSource {
  const byId = new Map(notebook.papers.map((p) => [p.id, p]))
  const resolve = (p: Paper | undefined) => (p && typeof p.id === 'string' ? byId.get(p.id) ?? null : null)
  const scope = (papers: Paper[]) => {
    const positions: number[] = []
    const allowed: Paper[] = []
    papers.forEach((p, i) => {
      const saved = resolve(p)
      if (saved) {
        positions.push(i)
        allowed.push(saved)
      }
    })
    return { positions, allowed }
  }
  return {
    quotes(paper) {
      const saved = resolve(paper)
      return saved ? notebook.quotes[saved.id] : []
    },
    async available(papers) {
      const { positions, allowed } = scope(papers)
      const out = papers.map(() => false)
      if (!allowed.length) return out
      const ok = await source.available(allowed)
      positions.forEach((i, j) => (out[i] = ok[j] === true))
      return out
    },
    async search(papers, query, limit) {
      const { positions, allowed } = scope(papers)
      if (!allowed.length) return []
      const hits = await source.search(allowed, query, limit)
      return hits.flatMap((h) => (positions[h.index] === undefined ? [] : [{ ...h, index: positions[h.index] }]))
    },
    async page(paper, page, document) {
      const saved = resolve(paper)
      return saved ? source.page(saved, page, document) : null
    },
  }
}

/**
 * Consent to send PDF text, asked once per provider and saved notebook and remembered until the
 * app quits. A declined or failed request asks again next time. Notebooks with the same title
 * never share an answer.
 */
export function pdfConsent(ask: (provider: string, topic: string) => Promise<boolean>) {
  const answers = new Map<string, Promise<boolean>>()
  /** `provider` identifies the provider and model account; `label` is shown to the user. */
  return (provider: string, label: string, notebook: SavedNotebook) => {
    // A save can replace the corpus under the same id. Bind approval to this snapshot.
    const key = createHash('sha256').update(JSON.stringify([provider, notebook.id, notebook.papers, notebook.quotes])).digest('hex')
    let answer = answers.get(key)
    if (!answer) {
      answer = Promise.resolve().then(() => ask(label, notebook.topic)).then((ok) => ok === true, () => false)
      answers.set(key, answer)
      void answer.then((ok) => { if (!ok && answers.get(key) === answer) answers.delete(key) })
    }
    return answer
  }
}
