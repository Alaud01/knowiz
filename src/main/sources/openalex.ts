import type { Paper } from '@shared/types'
import { getJson } from './http'

// OpenAlex: free, keyless, ~250M works with authors, concepts and citation links.
// Docs: https://docs.openalex.org

const BASE = 'https://api.openalex.org/works'
const SELECT = [
  'id', 'doi', 'display_name', 'publication_year', 'primary_location', 'best_oa_location',
  'cited_by_count', 'authorships', 'abstract_inverted_index', 'concepts', 'keywords', 'referenced_works',
].join(',')

interface OAWork {
  id: string
  doi: string | null
  display_name: string | null
  publication_year: number | null
  primary_location: { landing_page_url: string | null; source: { display_name: string } | null } | null
  best_oa_location: { pdf_url: string | null } | null
  cited_by_count: number
  authorships: { author: { id: string; display_name: string } }[]
  abstract_inverted_index: Record<string, number[]> | null
  concepts?: { display_name: string; score: number; level: number }[]
  keywords?: { display_name: string; score: number }[]
  referenced_works?: string[]
}

const shortId = (id: string) => id.replace('https://openalex.org/', '')

function rebuildAbstract(inv: Record<string, number[]> | null): string {
  if (!inv) return ''
  const words: string[] = []
  for (const [word, positions] of Object.entries(inv)) for (const p of positions) if (Number.isInteger(p) && p >= 0 && p < 50000) words[p] = word
  return words.filter(Boolean).join(' ')
}

export function toPaper(w: OAWork): Paper | null {
  if (!w.display_name) return null
  const concepts = [
    ...(w.keywords ?? []).filter((k) => k.score > 0.3).map((k) => k.display_name),
    ...(w.concepts ?? []).filter((c) => c.level >= 1 && c.score > 0.35).map((c) => c.display_name),
  ]
  return {
    id: shortId(w.id),
    openAlexId: shortId(w.id),
    title: w.display_name,
    abstract: rebuildAbstract(w.abstract_inverted_index),
    year: w.publication_year,
    venue: w.primary_location?.source?.display_name ?? null,
    url: w.primary_location?.landing_page_url ?? w.doi ?? w.id,
    pdfUrl: w.best_oa_location?.pdf_url ?? null,
    doi: w.doi ? w.doi.replace('https://doi.org/', '') : null,
    citationCount: w.cited_by_count,
    authors: w.authorships.slice(0, 12).map((a) => ({ id: shortId(a.author.id ?? a.author.display_name), name: a.author.display_name })),
    concepts: [...new Set(concepts)].slice(0, 8),
    source: 'openalex',
    references: (w.referenced_works ?? []).map(shortId),
  }
}

async function query(params: Record<string, string>, signal?: AbortSignal): Promise<Paper[]> {
  const qs = new URLSearchParams({ select: SELECT, ...params })
  const data = await getJson<{ results: OAWork[] }>(`${BASE}?${qs}`, signal)
  return data.results.map(toPaper).filter((p): p is Paper => p !== null)
}

/** `since` (YYYY-MM-DD) limits results to works published on or after that date. */
export function searchOpenAlex(q: string, limit: number, signal?: AbortSignal, since?: string) {
  const filter = since ? `has_abstract:true,from_publication_date:${since}` : 'has_abstract:true'
  return query({ search: q, 'per-page': String(Math.min(limit, 50)), filter }, signal)
}

// Ids reach here from saved topics. Commas and pipes would add filters of their own.
function workId(id: string) {
  const work = /^(?:https:\/\/openalex\.org\/)?(W\d{1,20})$/i.exec(id)?.[1]
  if (!work) throw new Error('This paper has no valid OpenAlex id.')
  return work
}

/** Works this paper cites. */
export async function referencesOf(openAlexId: string, limit: number, signal?: AbortSignal) {
  return query({ filter: `cited_by:${workId(openAlexId)}`, 'per-page': String(limit), sort: 'cited_by_count:desc' }, signal)
}

/** Works that cite this paper. */
export async function citationsOf(openAlexId: string, limit: number, signal?: AbortSignal) {
  return query({ filter: `cites:${workId(openAlexId)}`, 'per-page': String(limit), sort: 'cited_by_count:desc' }, signal)
}
