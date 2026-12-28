import { useContext, useEffect, useMemo, useState } from 'react'
import { Bell, CircleAlert, ExternalLink, Loader2, Mail, Pencil, Play, Plus, Repeat, X } from 'lucide-react'
import Markdown from 'react-markdown'
import { cadence, type UpdateEdition, type UpdatePaper } from '@shared/follow'
import type { Topic } from '@/lib/topics'
import { api } from '@/lib/api'
import { fmtDate, fmtTime, message, useEditions, useFollows, whenLabel, windowLabel } from '@/lib/follows'
import { authorLine, PaperDetail } from './PaperDetail'
import { btn, btnPrimary, btnSmall, FollowContext, toast, type FollowTarget } from './Follow'
import { ResizablePanel } from './ResizablePanel'

const kindLabel = (e: Pick<UpdateEdition, 'kind'>) => (e.kind === 'summary' ? 'Summary of changes' : 'New papers')
const inTopic = (topic: Topic, p: UpdatePaper) =>
  !!p.added || !!topic.corpus?.papers.some((x) => x.id === p.paper.id || (!!x.doi && x.doi.toLowerCase() === p.paper.doi?.toLowerCase()))

function Cite({ label, onClick }: { label: string; onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className="mx-0.5 inline-grid h-[18px] min-w-[22px] -translate-y-px place-items-center rounded-[5px] bg-raised px-1 align-middle font-sans text-[10.5px] font-semibold text-accent hover:bg-accent hover:text-accent-ink"
    >
      {label}
    </button>
  )
}

/** Markdown with [N1] citations turned into chips that jump to the paper. */
function CitedText({ text, onCite }: { text: string; onCite: (key: string) => void }) {
  const md = text.replace(/\[((?:N\d+)(?:\s*[,;]\s*N\d+)*)\]/g, (_m, keys: string) =>
    keys
      .split(/\s*[,;]\s*/)
      .map((k) => `[${k}](#cite-${k})`)
      .join(''),
  )
  return (
    <Markdown
      components={{
        p: ({ children }) => <p className="mb-3.5 font-serif text-[16px] leading-[1.8] [&_strong]:font-sans [&_strong]:text-[14.5px] [&_strong]:font-semibold">{children}</p>,
        a: ({ href, children }) =>
          href?.startsWith('#cite-') ? <Cite label={href.slice(6)} onClick={() => onCite(href.slice(6))} /> : <span>{children}</span>,
      }}
    >
      {md}
    </Markdown>
  )
}

export function Updates({ topic }: { topic: Topic }) {
  const id = topic.meta.id
  const { follows, summaries } = useFollows()
  const { edit } = useContext(FollowContext)
  const follow = follows[id]
  const editions = useEditions(id)
  const target: FollowTarget = { id, topic: topic.meta.topic, since: topic.meta.createdAt }
  const selected = editions?.find((e) => e.id === topic.updates) ?? editions?.[0]
  const [error, setError] = useState('')

  useEffect(() => {
    if (selected?.unread) void api.follows.markRead(id, selected.id)
  }, [id, selected?.id, selected?.unread])

  const runNow = async () => {
    setError('')
    try {
      topic.showUpdates(await api.follows.runNow(id))
    } catch (e) {
      setError(message(e))
    }
  }
  const editButton = (label = 'Edit') => (
    <button className={btnSmall} onClick={(e) => edit(target, e.currentTarget)}>
      {label === 'Edit' ? <Pencil size={13} /> : <Bell size={13} />} {label}
    </button>
  )

  if (!editions) return <div className="grid h-full place-items-center text-sm text-dim">Loading updates…</div>
  if (!follow && !editions.length) {
    return (
      <div className="mx-auto max-w-[520px] px-8 py-[12vh]">
        <Bell size={18} className="text-accent" />
        <h2 className="mt-3 mb-2 font-serif text-2xl">No updates yet</h2>
        <p className="text-sm leading-relaxed text-dim">
          Knowiz can rerun this topic’s paper search every week or month. Each update lists the new papers and shows what they change in your Brief and Matrix.
        </p>
        <button className={btnPrimary + ' mt-3.5'} onClick={(e) => edit(target, e.currentTarget)}>
          <Bell size={14} /> Set up updates
        </button>
      </div>
    )
  }

  const next = follow && (follow.retryAt ?? follow.nextRunAt)
  return (
    <div className="flex h-full min-h-0">
      <aside className="w-[270px] shrink-0 overflow-y-auto fade-scroll-top border-r border-line bg-sidebar px-3 py-4">
        <div className="mb-3.5 rounded-xl border border-line bg-panel p-3">
          {follow ? (
            <>
              <div className="group-caption">{summaries[id]?.running ? 'Running now' : follow.paused ? 'Paused' : follow.retryAt ? 'Retrying' : 'Next update'}</div>
              <div className="mt-0.5 font-[550]">{follow.paused || !next ? '—' : `${fmtDate(next)} · ${fmtTime(next)}`}</div>
              <div className="mt-0.5 text-xs text-dim">
                {follow.schedule.kind === 'summary' ? 'Summary of changes' : 'New papers'} · {cadence(follow.schedule)}
              </div>
              {follow.lastError && <div className="mt-1.5 text-xs leading-snug text-bad">Last attempt failed: {follow.lastError}</div>}
              <div className="mt-2.5 flex gap-1.5">
                <button className={btnSmall} disabled={summaries[id]?.running} onClick={runNow}>
                  <Play size={13} /> Run now
                </button>
                {editButton()}
              </div>
            </>
          ) : (
            <>
              <div className="group-caption">Updates are off</div>
              <div className="mt-0.5 text-xs text-dim">Past updates stay here.</div>
              <div className="mt-2.5">{editButton('Set up updates')}</div>
            </>
          )}
          {error && <div className="mt-2 text-xs text-bad">{error}</div>}
        </div>
        <div className="group-caption px-2.5 pb-1.5">Past updates</div>
        {editions.map((e) => (
          <button
            key={e.id}
            aria-pressed={e === selected}
            onClick={() => topic.showUpdates(e.id)}
            className="flex w-full flex-col gap-0.5 rounded-[9px] px-2.5 py-2 text-left hover:bg-raised aria-pressed:bg-sidebar-selected"
          >
            <span className="flex items-center gap-1.5 text-[13px] font-[550]">
              {e.unread && <span className="size-[7px] rounded-full bg-accent" />}
              {windowLabel(e)}
            </span>
            <span className="text-xs text-dim">
              {e.status === 'running'
                ? 'Running…'
                : e.status === 'failed'
                  ? e.error === 'Cancelled' ? 'Cancelled' : 'Failed'
                  : e.papers.length
                    ? `${e.papers.length} new paper${e.papers.length > 1 ? 's' : ''}`
                    : 'No new papers'}{' '}
              · {whenLabel(e.finishedAt ?? e.startedAt)}
            </span>
          </button>
        ))}
      </aside>
      <div className="min-w-0 flex-1 overflow-y-auto fade-scroll-top centered-scroll">{selected && <Edition key={selected.id} topic={topic} edition={selected} onRetry={follow ? runNow : undefined} />}</div>
    </div>
  )
}

function Edition({ topic, edition: e, onRetry }: { topic: Topic; edition: UpdateEdition; onRetry?: () => void }) {
  const id = topic.meta.id
  const [open, setOpen] = useState<UpdatePaper | null>(null)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const byKey = useMemo(() => new Map(e.papers.map((p) => [p.key, p])), [e])
  const changes = e.papers.filter((p) => p.challenges).length
  const fresh = e.papers.filter((p) => !inTopic(topic, p))

  const jump = (key: string) => document.getElementById(`update-${e.id}-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const add = async (papers: UpdatePaper[], label: string, after?: () => Promise<void>) => {
    setError('')
    setWorking(label)
    try {
      const wanted = papers.filter((p) => !inTopic(topic, p))
      if (wanted.length) await topic.includeAll(wanted.map((p) => ({ paper: p.paper, insight: p.insight })))
      // A legacy topic gets a new id when first rebuilt; its updates move with it.
      await api.follows.markAdded(topic.meta.id, e.id, papers.map((p) => p.key))
      await after?.()
      toast(wanted.length ? `Added ${wanted.length} paper${wanted.length > 1 ? 's' : ''} and rebuilt Atlas, Brief and Matrix` : 'Already in this topic')
    } catch (err) {
      setError(message(err))
    } finally {
      setWorking('')
    }
  }

  const title =
    e.trigger === 'manual'
      ? `Update on ${new Date(e.windowEnd).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
      : `${e.kind === 'summary' ? 'What changed in ' : e.windowEnd - e.windowStart > 25 * 864e5 ? 'New in ' : 'Week of '}${windowLabel(e)}`
  const head = (
    <>
      <div className="text-[13px] font-medium text-accent">
        {kindLabel(e)} · {whenLabel(e.finishedAt ?? e.startedAt)}
      </div>
      <h1 className="mt-1.5 mb-1 font-serif text-[28px] leading-tight">{title}</h1>
      {e.status === 'done' && (
        <div className="text-xs text-faint">
          {e.searched} candidate{e.searched === 1 ? '' : 's'} checked · {e.papers.length} new{changes ? ` · ${changes} may change your Brief` : ''} · papers published since {fmtDate(e.windowStart)}
        </div>
      )}
    </>
  )

  if (e.status === 'running') {
    return (
      <div className="mx-auto max-w-[760px] px-10 pt-7 pb-20">
        {head}
        <div className="mt-4 flex items-center gap-2 text-sm text-dim">
          <Loader2 size={14} className="animate-spin" /> Searching for papers published since {fmtDate(e.windowStart)}…
        </div>
        {[70, 100, 85, 60].map((w) => (
          <div key={w} className="shimmer my-2.5 h-3 rounded-md bg-raised" style={{ width: `${w}%` }} />
        ))}
      </div>
    )
  }
  if (e.status === 'failed') {
    return (
      <div className="mx-auto max-w-[760px] px-10 pt-7 pb-20">
        {head}
        <div className="mt-5 flex items-start gap-2 rounded-xl border border-bad/30 bg-bad/5 p-4 text-sm">
          <CircleAlert size={16} className="mt-0.5 shrink-0 text-bad" />
          <div>
            <div className="font-medium">{e.error === 'Cancelled' ? 'This update was cancelled.' : 'This update could not finish.'}</div>
            {e.error !== 'Cancelled' && <div className="mt-1 text-dim">{e.error}</div>}
            <div className="mt-1 text-xs text-faint">Your topic was not changed. Scheduled updates retry automatically.</div>
            {onRetry && (
              <button className={btnSmall + ' mt-3'} onClick={onRetry}>
                <Repeat size={13} /> Try again
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="relative flex h-full">
      <div className="min-w-0 flex-1">
        <div className="selectable mx-auto max-w-[760px] px-10 pt-7 pb-20">
          {head}
          {e.notes.map((n) => (
            <p key={n} className="mt-2 text-xs text-faint">
              {n}
            </p>
          ))}
          {!e.papers.length ? (
            <p className="mt-6 text-dim">No new papers matched this topic. Your Brief and Matrix are still current.</p>
          ) : (
            <>
              {e.kind === 'summary' && e.summary.length > 0 && (
                <>
                  <div className="mt-6">
                    {e.summary.map((p, i) => (
                      <CitedText key={i} text={p} onCite={jump} />
                    ))}
                  </div>
                  <div className="group-caption mt-6 mb-1">Sources</div>
                </>
              )}
              <div className={e.kind === 'summary' && e.summary.length ? '' : 'mt-4'}>
                {e.papers.map((p) => {
                  const added = inTopic(topic, p)
                  return (
                    <div key={p.key} id={`update-${e.id}-${p.key}`} className="scroll-mt-6 border-t border-line py-4 first:border-t-0">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5">
                          <Cite label={p.key} onClick={() => setOpen(p)} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <button onClick={() => setOpen(p)} className="text-left text-[14.5px] leading-snug font-[550] hover:text-accent">
                            {p.paper.title}
                          </button>
                          <div className="mt-0.5 text-xs text-faint">
                            {authorLine(p.paper)} · {p.paper.venue ? `${p.paper.venue} · ` : ''}
                            {p.paper.year ?? 'n.d.'}
                          </div>
                          {e.kind === 'updates' && p.why && <div className="mt-2 text-[13.5px] leading-relaxed text-dim">{p.why}</div>}
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <span className={`rounded-[5px] px-1.5 py-0.5 text-[11.5px] font-[550] ${p.challenges ? 'bg-bad/10 text-bad' : 'bg-good/10 text-good'}`}>{p.tag}</span>
                            <span className="text-[11.5px] text-faint" title="How closely the title and abstract match this topic’s searches">
                              {p.relevance >= 0.6 ? 'Strong match' : p.relevance >= 0.4 ? 'Good match' : 'Related'} · {Math.round(p.relevance * 100)}%
                            </span>
                            <button className={btnSmall + ' ml-auto'} disabled={added || !!working || topic.busy} onClick={() => add([p], p.key)}>
                              {working === p.key ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} {added ? 'In topic' : 'Add to topic'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
              {fresh.length > 1 && (
                <button className={btnSmall + ' mt-1'} disabled={!!working || topic.busy} onClick={() => add(fresh, 'all')}>
                  {working === 'all' ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Add all {fresh.length} to topic
                </button>
              )}
              {e.suggestions
                .filter((s) => s.status !== 'dismissed')
                .map((s) => (
                  <div key={s.id} className="mt-6 rounded-2xl border border-line bg-panel px-[18px] py-4">
                    <div className="flex items-center gap-1.5 font-[550]">
                      <Pencil size={14} /> Suggested {s.target === 'brief' ? 'Brief' : 'Matrix'} change
                    </div>
                    <div className="mt-1.5 mb-3 text-sm leading-relaxed text-dim">
                      <CitedInline text={s.text} onCite={jump} />
                    </div>
                    {s.status === 'applied' ? (
                      <div className="text-xs text-good">Applied: the cited papers were added and the views rebuilt.</div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          className={btnPrimary + ' px-2.5 py-1 text-[12.5px]'}
                          disabled={!!working || topic.busy}
                          title="Adds the cited papers to this topic and rebuilds the Brief, Atlas and Matrix with them"
                          onClick={() =>
                            add(
                              s.paperKeys.flatMap((k) => byKey.get(k) ?? []),
                              s.id,
                              () => api.follows.setSuggestion(topic.meta.id, e.id, s.id, 'applied'),
                            )
                          }
                        >
                          {working === s.id && <Loader2 size={13} className="animate-spin" />} Apply to {s.target === 'brief' ? 'Brief' : 'Matrix'}
                        </button>
                        <button className={btnSmall} disabled={!!working} onClick={() => void api.follows.setSuggestion(id, e.id, s.id, 'dismissed')}>
                          Dismiss
                        </button>
                        <span className="text-xs text-faint">Adds {s.paperKeys.join(', ')} and rebuilds the views.</span>
                      </div>
                    )}
                  </div>
                ))}
            </>
          )}
          {error && (
            <p role="alert" className="mt-4 text-sm text-bad">
              {error}
            </p>
          )}
          <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {e.papers.length > 0 && (
              <button className={btn} onClick={() => api.follows.emailDraft(id, e.id).catch((err) => setError(message(err)))} title="Opens a draft in your mail app. Nothing is sent automatically.">
                <Mail size={14} /> Email draft
              </button>
            )}
            {topic.results.brief && (
              <button className={btn} onClick={() => topic.select('brief')}>
                Open Brief
              </button>
            )}
            <span className="ml-auto text-xs text-faint">Analyzed with {e.analyzedWith}</span>
          </div>
        </div>
      </div>
      {open && (
        <ResizablePanel as="div" id="update-paper" edge="left" maxViewport={0.6} defaultWidth={400} min={320} max={680} placement="drawer" className="bg-sidebar shadow-xl shadow-ink/10" scrollClassName="p-6">
          <button aria-label="Close paper" onClick={() => setOpen(null)} className="absolute top-3 right-4 rounded-md bg-sidebar p-1 text-faint hover:text-ink">
            <X size={16} />
          </button>
          <div className="mt-6 space-y-4">
            <PaperDetail paper={open.paper} insight={open.insight} />
            {open.paper.url && /^https?:/i.test(open.paper.url) && (
              <button className={btnSmall} onClick={() => api.openExternal(open.paper.url!)}>
                <ExternalLink size={13} /> Open source page
              </button>
            )}
          </div>
        </ResizablePanel>
      )}
    </div>
  )
}

function CitedInline({ text, onCite }: { text: string; onCite: (key: string) => void }) {
  const parts = text.split(/(\[N\d+\])/g)
  return (
    <>
      {parts.map((part, i) => {
        const m = /^\[(N\d+)\]$/.exec(part)
        return m ? <Cite key={i} label={m[1]} onClick={() => onCite(m[1])} /> : <span key={i}>{part}</span>
      })}
    </>
  )
}
