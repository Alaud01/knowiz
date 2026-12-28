import type { Paper } from '@shared/types'
import { getJson } from './http'

// Semantic Scholar Graph API. Keyless access is rate-limited, so callers treat failures as non-fatal.

interface S2Paper {
  paperId: string
  title: string
  abstract: string | null
  year: number | null
  venue: string | null
  url: string | null
  citationCount: number | null
  authors: { authorId: string | null; name: string }[]
  externalIds: { DOI?: string; ArXiv?: string } | null
  openAccessPdf: { url: string } | null
  fieldsOfStudy: string[] | null
}

export async function searchSemanticScholar(q: string, limit: number, signal?: AbortSignal, since?: string): Promise<Paper[]> {
  const qs = new URLSearchParams({
    query: q,
    limit: String(Math.min(limit, 50)),
    fields: 'title,abstract,year,venue,url,citationCount,authors,externalIds,openAccessPdf,fieldsOfStudy',
    ...(since ? { publicationDateOrYear: `${since}:` } : {}),
  })
  const data = await getJson<{ data?: S2Paper[] }>(`https://api.semanticscholar.org/graph/v1/paper/search?${qs}`, signal)
  return (data.data ?? [])
    .filter((p) => p.title && p.abstract)
    .map((p) => ({
      id: `s2:${p.paperId}`,
      openAlexId: null,
      title: p.title,
      abstract: p.abstract ?? '',
      year: p.year,
      venue: p.venue || null,
      url: p.url,
      pdfUrl: p.openAccessPdf?.url || null,
      doi: p.externalIds?.DOI ?? null,
      citationCount: p.citationCount ?? 0,
      authors: p.authors.slice(0, 12).map((a) => ({ id: a.authorId ? `s2a:${a.authorId}` : `name:${a.name.toLowerCase()}`, name: a.name })),
      concepts: p.fieldsOfStudy ?? [],
      source: 'semanticscholar' as const,
      references: [],
    }))
}
