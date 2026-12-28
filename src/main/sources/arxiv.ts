import { XMLParser } from 'fast-xml-parser'
import type { Paper } from '@shared/types'
import { getText } from './http'

// arXiv Atom API: preprints, strongest for CS / physics / math / q-bio.

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' })
const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x])
const CATEGORIES: Record<string, string> = {
  'cs.AI': 'Artificial intelligence', 'cs.CL': 'Natural language processing', 'cs.LG': 'Machine learning',
  'cs.CV': 'Computer vision', 'cs.IR': 'Information retrieval', 'cs.RO': 'Robotics', 'cs.CR': 'Security',
  'cs.NE': 'Neural and evolutionary computing', 'cs.HC': 'Human-computer interaction', 'cs.SE': 'Software engineering',
  'cs.DC': 'Distributed computing', 'cs.DB': 'Databases', 'cs.SI': 'Social networks', 'stat.ML': 'Machine learning',
  'q-bio.BM': 'Biomolecules', 'q-bio.QM': 'Quantitative methods', 'q-bio.NC': 'Neuroscience', 'eess.IV': 'Image processing',
  'eess.SP': 'Signal processing', 'eess.AS': 'Audio and speech', 'physics.chem-ph': 'Chemical physics', 'quant-ph': 'Quantum physics',
}
const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim()

/**
 * With `since` (YYYY-MM-DD), older submissions are dropped. `order` picks which ones arXiv returns
 * first: the newest (updates to a followed topic) or the best matches in that period.
 */
export async function searchArxiv(q: string, limit: number, signal?: AbortSignal, since?: string, order: 'newest' | 'relevance' = 'newest'): Promise<Paper[]> {
  const STOP = new Set(['a', 'an', 'and', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'using', 'via', 'with'])
  const words = q.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((t) => t && !STOP.has(t)).slice(0, 6)
  const terms = words.map((t) => `all:${t}`)
  // Not an empty result: an update must not read this as "nothing new" when other sources fail.
  if (!terms.length) throw new Error('needs search words in Latin letters or digits')
  if (since && order === 'relevance') terms.push(`submittedDate:[${since.replaceAll('-', '')}0000 TO 299912312359]`)
  const qs = new URLSearchParams({
    search_query: terms.join(' AND '),
    start: '0',
    max_results: String(Math.min(limit, 50)),
    ...(since && order === 'newest' ? { sortBy: 'submittedDate', sortOrder: 'descending' } : { sortBy: 'relevance' }),
  })
  const xml = await getText(`https://export.arxiv.org/api/query?${qs}`, signal, 1, 40_000)
  const feed = parser.parse(xml)?.feed
  const cutoff = since ? Date.parse(since) : -Infinity
  return arr<any>(feed?.entry).filter((e) => !since || Date.parse(e.published) >= cutoff).map((e): Paper => {
    const absUrl = clean(e.id)
    const arxivId = absUrl.split('/abs/')[1]?.replace(/v\d+$/, '') ?? absUrl
    const links = arr<any>(e.link)
    const cats = [...new Set(arr<any>(e.category).map((c) => CATEGORIES[c.term as string]).filter(Boolean))]
    return {
      id: `arxiv:${arxivId}`,
      openAlexId: null,
      title: clean(e.title),
      abstract: clean(e.summary),
      year: e.published ? new Date(e.published).getFullYear() : null,
      venue: 'arXiv',
      url: absUrl,
      pdfUrl: links.find((l) => l.title === 'pdf')?.href ?? null,
      doi: e['arxiv:doi'] ? clean(e['arxiv:doi']['#text'] ?? e['arxiv:doi']) : null,
      citationCount: 0,
      authors: arr<any>(e.author).map((a) => ({ id: `name:${clean(a.name).toLowerCase()}`, name: clean(a.name) })),
      concepts: cats,
      source: 'arxiv',
      references: [],
    }
  })
}
