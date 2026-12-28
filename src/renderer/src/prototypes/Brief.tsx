import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { Download } from 'lucide-react'
import type { BriefResult, Paper } from '@shared/types'
import { api } from '@/lib/api'
import { briefDocument } from '@/lib/briefExport'
import type { Topic } from '@/lib/topics'
import { CiteChip } from '@/components/CiteChip'
import { CitedMarkdown, CitedText, citedKeys, withoutCitations } from '@/components/CitedMarkdown'
import { authorLine } from '@/components/PaperDetail'
import { ContentsRail } from '@/components/BriefContents'
import { ViewTools } from '@/components/ViewTools'
import { BriefPaper } from '@/components/BriefPaper'
import { FollowCard } from '@/components/Follow'

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')

export function Brief({ topic, result }: { topic: Topic; result: BriefResult }) {
  const open = result.corpus.papers.find(p => p.id === topic.paperId)
  const setOpen = useCallback((paper: Paper | null) => topic.selectPaper(paper?.id ?? null), [topic])
  const article = useRef<HTMLElement>(null)
  const papers = useMemo(() => new Map(result.corpus.papers.map((p) => [p.id, p])), [result])
  const keyOf = useMemo(() => Object.fromEntries(Object.entries(result.paperKeys).map(([k, id]) => [id, k])), [result])
  const byKey = useMemo(() => Object.fromEntries(Object.entries(result.paperKeys).map(([k, id]) => [k, papers.get(id)])), [result, papers])
  // Topics saved by older versions can name a paper that does not exist.
  const readingPath = useMemo(() => result.readingPath.filter((r) => papers.has(r.paperId)), [result, papers])
  const cited = useMemo(() => {
    // Reference list: papers actually cited anywhere in the brief, in key order.
    const texts = [result.title, result.dek, ...result.keyTakeaways, ...result.sections.flatMap((s) => [s.heading, s.body]), ...result.openProblems,
      ...result.timeline.map((t) => t.event), ...result.methodComparison.flatMap((m) => [m.approach, m.bestFor, m.tradeoffs]), ...readingPath.map((r) => r.why)]
    const keys = new Set(texts.flatMap((text) => [...citedKeys(text)]))
    const ids = new Set([...result.timeline, ...result.methodComparison].flatMap((x) => x.paperIds).concat(readingPath.map((r) => r.paperId)))
    return Object.entries(result.paperKeys)
      // Topics saved by older versions can name a paper that does not exist.
      .filter(([k, id]) => papers.has(id) && (keys.has(k) || ids.has(id)))
      .map(([k, id]) => ({ key: k, paper: papers.get(id)! }))
      .sort((a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1)))
  }, [result, papers, readingPath])

  const conflicts = topic.briefConflicts
  const chips = useCallback((ids: string[]) => ids.map((id) => <CiteChip key={id} paper={papers.get(id)} label={keyOf[id] ?? '?'} onOpen={() => setOpen(papers.get(id)!)} />), [papers, keyOf, setOpen])
  // Papers the text already cites are not repeated after it.
  const uncited = useCallback((text: string, ids: string[]) => {
    const keys = citedKeys(text)
    return ids.filter((id) => !keys.has(keyOf[id]))
  }, [keyOf])
  const years = result.corpus.papers.map((p) => p.year).filter(Boolean) as number[]

  const toc = useMemo(() => [
    { id: 'takeaways', label: 'Key takeaways' },
    ...result.sections.map((s, i) => ({ id: `section-${i}`, label: withoutCitations(s.heading).trim() || `Section ${i + 1}` })),
    { id: 'compare', label: 'Approaches compared' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'open', label: 'Open problems' },
    { id: 'reading', label: 'Reading path' },
    { id: 'refs', label: 'References' },
  ], [result.sections])

  useLayoutEffect(() => {
    topic.chatSelection.brief = () => {
      const root = article.current
      if (!root?.parentElement) return {}
      const bounds = root.parentElement.getBoundingClientRect()
      const visible = toc.filter(item => {
        const section = root.querySelector('#' + item.id)?.getBoundingClientRect()
        return section && section.bottom > bounds.top && section.top < bounds.bottom
      })
      return { visibleSections: visible.map(item => item.label) }
    }
    return () => { delete topic.chatSelection.brief }
  }, [topic, toc])

  const exportHtml = async () => {
    const css = [...document.styleSheets].map((s) => [...s.cssRules].map((r) => r.cssText).join('\n')).join('\n')
    const title = withoutCitations(result.title)
    const html = briefDocument({ title, theme: document.documentElement.className, css, body: article.current?.outerHTML ?? '' })
    await api.exportFile(`${slug(title).slice(0, 80) || 'brief'}.html`, html)
  }

  // The page itself only changes with its Brief. Progress, chat and selection updates reuse it.
  const takeaways = useMemo(() => (
    <section id="takeaways" className="mt-7 scroll-mt-14 rounded-2xl border border-line bg-panel px-6 py-5">
      <h2 className="label">Key takeaways</h2>
      <ul className="mt-3 space-y-2.5">
        {result.keyTakeaways.map((t, i) => (
          <li key={i} className="flex gap-3 text-[16px] leading-relaxed">
            <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-accent" />
            <CitedMarkdown markdown={t} papersByKey={byKey} onCite={setOpen} className="prose-brief text-pretty [&_p]:m-0" />
          </li>
        ))}
      </ul>
    </section>
  ), [result.keyTakeaways, byKey, setOpen])
  const body = useMemo(() => (
    <>
      {result.sections.map((s, i) => (
        <section key={i} id={`section-${i}`} className="mt-9 scroll-mt-14">
          <h2 className="font-serif text-[24px]"><CitedText text={s.heading} papersByKey={byKey} onCite={setOpen} /></h2>
          <CitedMarkdown markdown={s.body} papersByKey={byKey} onCite={setOpen} className="prose-brief mt-4 text-[16px] leading-[1.75] text-ink/90" />
        </section>
      ))}

      <section id="compare" className="mt-10 scroll-mt-14">
        <h2 className="font-serif text-[24px]">Approaches compared</h2>
        <div className="mt-4 overflow-hidden rounded-xl border border-line">
          <table className="w-full text-left text-[13.5px]">
            <thead className="bg-raised text-[12.5px] font-medium text-faint">
              <tr>
                <th className="px-4 py-2.5 font-medium">Approach</th>
                <th className="px-4 py-2.5 font-medium">Best for</th>
                <th className="px-4 py-2.5 font-medium">Trade-offs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {result.methodComparison.map((m) => (
                <tr key={m.approach} className="align-top">
                  <td className="px-4 py-3 font-semibold">
                    <CitedText text={m.approach} papersByKey={byKey} onCite={setOpen} />
                    <div className="mt-1">{chips(uncited(m.approach, m.paperIds))}</div>
                  </td>
                  <td className="px-4 py-3 text-dim"><CitedText text={m.bestFor} papersByKey={byKey} onCite={setOpen} /></td>
                  <td className="px-4 py-3 text-dim"><CitedText text={m.tradeoffs} papersByKey={byKey} onCite={setOpen} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section id="timeline" className="mt-10 scroll-mt-14">
        <h2 className="font-serif text-[24px]">Timeline</h2>
        <ol className="relative mt-5 ml-3 border-l border-line">
          {result.timeline.map((t, i) => (
            <li key={i} className="relative pb-6 pl-6">
              <span className="absolute top-1 -left-[5px] size-2.5 rounded-full bg-accent ring-4 ring-bg" />
              <div className="font-mono text-xs text-accent">{t.year}</div>
              <div className="mt-0.5 text-[15px] leading-snug">
                <CitedText text={t.event} papersByKey={byKey} onCite={setOpen} />{' '}
                {chips(uncited(t.event, t.paperIds))}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section id="open" className="mt-10 scroll-mt-14">
        <h2 className="font-serif text-[24px]">Open problems</h2>
        <ol className="mt-4 space-y-3">
          {result.openProblems.map((o, i) => (
            <li key={i} className="flex gap-3 text-[16px] leading-relaxed">
              <span className="font-sans text-sm font-semibold text-faint">{String(i + 1).padStart(2, '0')}</span>
              <span><CitedText text={o} papersByKey={byKey} onCite={setOpen} /></span>
            </li>
          ))}
        </ol>
      </section>

      <section id="reading" className="mt-10 scroll-mt-14">
        <h2 className="font-serif text-[24px]">Reading path</h2>
        <p className="mt-1 text-sm text-dim">If you read only a handful of papers, read these, in this order.</p>
        <div className="mt-4 space-y-2">
          {readingPath.map((r, i) => {
            const p = papers.get(r.paperId)!
            return (
              <button key={r.paperId} onClick={() => setOpen(p)} className="flex w-full gap-4 rounded-xl border border-line bg-panel p-4 text-left transition hover:border-accent/50">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent/15 text-sm font-semibold text-accent">{i + 1}</span>
                <span>
                  <span className="block font-medium leading-snug">{p.title}</span>
                  <span className="mt-0.5 block text-xs text-faint">
                    {authorLine(p)} · {p.year ?? 'n.d.'}
                  </span>
                  <span className="mt-1.5 block text-[13.5px] text-dim"><CitedText text={r.why} papersByKey={byKey} /></span>
                </span>
              </button>
            )
          })}
        </div>
      </section>

      <section id="refs" className="mt-10 scroll-mt-14">
        <h2 className="label">References</h2>
        <ol className="mt-3 space-y-2 text-[13px] text-dim">
          {cited.map(({ key, paper }) => (
            <li key={key} className="flex gap-3">
              <span className="w-6 shrink-0 text-right font-mono text-faint">{key.slice(1)}</span>
              <span>
                {authorLine(paper)} ({paper.year ?? 'n.d.'}). <button onClick={() => setOpen(paper)} className="text-left text-ink hover:text-accent">{paper.title}</button>
                {paper.venue ? <em>. {paper.venue}</em> : null}
                {paper.doi && <span className="text-faint"> · doi:{paper.doi}</span>}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  ), [result, byKey, papers, readingPath, cited, chips, uncited, setOpen])

  return (
    <div className="brief-reader relative flex h-full">
      {!open && <ContentsRail items={toc} article={article} papers={result.corpus.papers} onPaper={setOpen} />}

      <div className="min-w-0 flex-1 overflow-y-auto fade-scroll-top scroll-smooth centered-scroll">
        <ViewTools icon={Download} label="Export" onClick={exportHtml} />
        <article ref={article} className="reading-column pt-8 pb-24">
          <div className="text-[13px] font-medium text-accent">Literature brief</div>
          <h1 className="mt-2 font-serif text-[38px] leading-[1.2] text-balance"><CitedText text={result.title} papersByKey={byKey} onCite={setOpen} /></h1>
          <p className="mt-3 font-serif text-[18px] leading-relaxed text-dim italic"><CitedText text={result.dek} papersByKey={byKey} onCite={setOpen} /></p>
          <div className="mt-4 text-xs text-faint">
            Synthesised from {result.corpus.papers.length} papers{years.length ? `, ${Math.min(...years)}–${Math.max(...years)}` : ''}{result.corpus.queries.length > 0 && <> · searched “{result.corpus.queries.join('”, “')}”</>}
          </div>

          {conflicts.length > 0 && (
            <section role="alert" aria-label="Edits to review" className="no-export mt-6 rounded-2xl border border-bad/40 bg-panel px-5 py-4">
              <h2 className="text-[14px] font-semibold">
                {conflicts.length === 1 ? 'An edit you accepted needs review' : `${conflicts.length} edits you accepted need review`}
              </h2>
              <p className="mt-1 text-[13px] text-dim">The Brief was rebuilt and these edits could not be reapplied without overwriting new text. Restore or discard each one.</p>
              <ul className="mt-3 space-y-3">
                {conflicts.map((e) => (
                  <li key={e.id} className="rounded-xl border border-line bg-raised/40 px-3.5 py-2.5 text-[13px]">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">
                          {e.mode === 'append' ? 'Addition to' : 'Rewrite of'} “{e.heading}”
                        </div>
                        {e.reason && <div className="mt-0.5 text-xs text-faint">{e.reason}</div>}
                      </div>
                      <button type="button" disabled={topic.busy} onClick={() => void topic.discardBriefEdit(e.id)} className="shrink-0 rounded-md px-2 py-1 text-xs text-dim hover:bg-raised hover:text-ink disabled:opacity-50">
                        Discard
                      </button>
                      <button type="button" disabled={topic.busy} onClick={() => void topic.restoreBriefEdit(e.id)} className="shrink-0 rounded-md bg-accent px-2 py-1 text-xs text-accent-ink disabled:opacity-50">
                        {e.mode === 'append' ? 'Add again' : 'Use my edit'}
                      </button>
                    </div>
                    <div className="mt-1.5 line-clamp-4 text-xs whitespace-pre-wrap text-dim" title={e.text}>{e.text}</div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {takeaways}

          <FollowCard target={{ id: topic.meta.id, topic: topic.meta.topic, since: topic.meta.createdAt }} />

          {body}
        </article>
      </div>

      {open && (
        <BriefPaper paper={open} insight={result.corpus.insights[open.id]} onClose={() => setOpen(null)} />
      )}
    </div>
  )
}
