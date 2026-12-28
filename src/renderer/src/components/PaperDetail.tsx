import { createContext, useContext } from 'react'
import { PaperAccess } from './PaperAccess'
import { ExternalLink, FileText, Quote } from 'lucide-react'
import type { Paper, PaperInsight } from '@shared/types'
import { api } from '@/lib/api'

const SOURCE_BADGE: Record<Paper['source'], string> = { openalex: 'OpenAlex', arxiv: 'arXiv', semanticscholar: 'Semantic Scholar', library: 'Library' }

export const LibraryContext = createContext<((paper: Paper) => void) | null>(null)

export function authorLine(p: Paper, n = 3) {
  return p.authors.slice(0, n).map((a) => a.name).join(', ') + (p.authors.length > n ? ' et al.' : '')
}

function Field({ label, items }: { label: string; items: string[] }) {
  if (!items.length) return null
  return (
    <div>
      <div className="mb-1 label">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((x) => (
          <span key={x} className="rounded-md bg-raised px-2 py-0.5 text-xs text-dim">
            {x}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Full detail of a single paper; used by all three prototypes. */
export function PaperDetail({ paper, insight, compact, download, sourceLabel }: { sourceLabel?: string; download?: (url: string) => void; paper: Paper; insight?: PaperInsight; compact?: boolean }) {
  const inLibrary = useContext(LibraryContext)
  return (
    <div className="selectable space-y-4">
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 whitespace-nowrap text-xs text-faint">
          <span className="rounded bg-raised px-1.5 py-0.5 font-medium">{sourceLabel ?? SOURCE_BADGE[paper.source]}</span>
          <span>{paper.year ?? 'n.d.'}</span>
          {paper.venue && <span className="truncate" title={paper.venue}>· {paper.venue}</span>}
          <span className="ml-auto inline-flex items-center gap-1">
            <Quote size={11} /> {paper.citationCount.toLocaleString()}
          </span>
        </div>
        <h3 className="font-serif text-[18px] leading-snug text-balance">{paper.title}</h3>
        <div className="mt-1 text-xs text-dim">{authorLine(paper, 6)}</div>
      </div>

      {insight && (
        <div className="rounded-lg border border-accent/25 bg-accent/5 p-3 text-[13px] leading-relaxed">
          <div className="mb-1 text-[12.5px] font-medium text-accent">TL;DR · {insight.studyType}</div>
          {insight.tldr}
        </div>
      )}

      {insight && (
        <div className="space-y-3">
          <Field label="Methods" items={insight.methods} />
          <Field label="Algorithms & models" items={insight.algorithms} />
          <Field label="Datasets" items={insight.datasets} />
          <Field label="Metrics" items={insight.metrics} />
          {insight.findings.length > 0 && (
            <div>
              <div className="mb-1 label">Findings</div>
              <ul className="list-disc space-y-1 pl-4 text-[13px] text-dim">
                {insight.findings.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          {insight.limitations.length > 0 && (
            <div>
              <div className="mb-1 label">Limitations</div>
              <ul className="list-disc space-y-1 pl-4 text-[13px] text-dim">
                {insight.limitations.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {insight?.evidence?.map((ref, index) => (
        <blockquote key={index} className="border-l-2 border-accent/50 pl-3 text-xs leading-relaxed text-dim">“{ref.quote}” · PDF p. {ref.page}</blockquote>
      ))}
      {!compact && paper.abstract && (
        <details className="group">
          <summary className="cursor-pointer text-xs text-faint hover:text-dim">Abstract</summary>
          <p className="mt-2 text-[13px] leading-relaxed text-dim">{paper.abstract}</p>
        </details>
      )}

      <div className="flex flex-wrap gap-2 text-xs font-medium">
        {paper.url && (
          <button onClick={() => api.openExternal(paper.url!)} className="inline-flex items-center gap-1.5 rounded-lg border border-accent bg-accent px-3 py-1.5 text-xs text-accent-ink hover:opacity-90">
            <ExternalLink size={12} /> Open source
          </button>
        )}
        {paper.pdfUrl && (
          <button onClick={() => api.openExternal(paper.pdfUrl!)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs hover:border-accent/50">
            <FileText size={12} /> View PDF
          </button>
        )}
        {inLibrary && <button className="rounded-lg border border-line px-2.5 py-1.5 text-xs hover:border-accent/50" onClick={() => inLibrary(paper)}>View in Library</button>}
        <PaperAccess download={download} key={paper.doi} doi={paper.doi} />
      </div>
    </div>
  )
}
