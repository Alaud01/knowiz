import { fitColumns, formatCell } from '@/lib/matrixLayout'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Download, Loader2, Plus, Search, X } from 'lucide-react'
import type { MatrixColumn, MatrixResult, Paper } from '@shared/types'
import { api } from '@/lib/api'
import { useStable } from '@/lib/useStable'
import type { Topic } from '@/lib/topics'
import { PaperDetail, authorLine } from '@/components/PaperDetail'
import { ViewTools } from '@/components/ViewTools'
import { ResizablePanel } from '@/components/ResizablePanel'
import { csvField } from '@shared/csv'
import { SUGGESTED_COLUMNS } from '@shared/preferences'

type Sort = 'relevance' | 'year' | 'citations'

function toCsv(result: MatrixResult) {
  const head = ['Title', 'Authors', 'Year', 'Citations', 'Venue', 'URL', ...result.columns.map((c) => c.label)]
  const rows = result.corpus.papers.map((p) => [p.title, authorLine(p, 6), p.year, p.citationCount, p.venue, p.url, ...result.columns.map((c) => result.cells[p.id]?.[c.id] ?? '')])
  return [head, ...rows].map((r) => r.map(csvField).join(',')).join('\n')
}

export function Matrix({ topic, result }: { topic: Topic; result: MatrixResult }) {
  return (
    <MatrixView
      topic={topic}
      result={result}
      busy={topic.jobs.edit ? topic.progress.edit?.message ?? 'Working…' : null}
      error={topic.errors.edit ?? null}
      onCancel={() => topic.cancel('edit')}
      onAddColumn={(label, q) => topic.editMatrix(id => api.matrixAddColumn(id, result, label, q))}
      onSnowball={(pid, dir) => topic.editMatrix(id => api.matrixSnowball(id, result, pid, dir))}
      onRemoveColumn={colId => topic.update('matrix', { ...result, columns: result.columns.filter(c => c.id !== colId) })}
    />
  )
}

function MatrixView(props: {
  topic: Topic
  result: MatrixResult
  busy: string | null
  error: string | null
  onCancel: () => void
  onAddColumn: (label: string, question: string) => void
  onSnowball: (paperId: string, dir: 'references' | 'citations') => void
  onRemoveColumn: (id: string) => void
}) {
  const { result, topic } = props
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<Sort>('relevance')
  const [type, setType] = useState<string | null>(null)
  const open = result.corpus.papers.find(p => p.id === topic.paperId)
  const setOpen = (paper: Paper | null) => topic.selectPaper(paper?.id ?? null)
  const [adding, setAdding] = useState(false)
  const [hidden, setHidden] = useState<Set<string>>(new Set(['problem', 'metrics']))

  const types = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of result.corpus.papers) {
      const t = result.corpus.insights[p.id]?.studyType
      if (t) m.set(t, (m.get(t) ?? 0) + 1)
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [result])

  const rows = useMemo(() => {
    const q = filter.toLowerCase()
    let ps = result.corpus.papers.filter((p) => {
      if (type && result.corpus.insights[p.id]?.studyType !== type) return false
      if (!q) return true
      return (p.title + ' ' + Object.values(result.cells[p.id] ?? {}).join(' ')).toLowerCase().includes(q)
    })
    if (sort === 'year') ps = [...ps].sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
    if (sort === 'citations') ps = [...ps].sort((a, b) => b.citationCount - a.citationCount)
    return ps
  }, [result, filter, sort, type])

  useLayoutEffect(() => {
    topic.chatSelection.matrix = () => ({
      displayedRows: rows.map(p => 'P' + (result.corpus.papers.indexOf(p) + 1)),
      displayedColumns: result.columns.filter(c => !hidden.has(c.id)).map(c => c.label),
      sort,
    })
    return () => { delete topic.chatSelection.matrix }
  }, [topic, result, rows, hidden, sort])

  const cols = useMemo(() => result.columns.filter((c) => !hidden.has(c.id)), [result.columns, hidden])
  const openPaper = useStable((paper: Paper) => setOpen(paper))
  const scroll = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = scroll.current!
    const update = () => setWidth(element.clientWidth)
    const observer = new ResizeObserver(update)
    observer.observe(element)
    update()
    return () => observer.disconnect()
  }, [])
  const widths = useMemo(() => fitColumns(width, cols.map(c => c.id)), [width, cols])
  const tableStyle = useMemo(
    () => ({ width: widths.reduce((sum, w) => sum + w, 0), marginRight: 'var(--drawer-space, 0px)' }),
    [widths],
  )

  return (
    <div className="relative flex h-full flex-col">
      <ViewTools label="Table tools">
        <div className="label">{rows.length} of {result.corpus.papers.length} papers</div>
        <div className="no-drag flex w-full min-w-0 shrink items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5">
          <Search size={14} className="text-faint" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter rows…" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint" />
        </div>
        <select aria-label="Sort papers" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="no-drag w-full rounded-lg border border-line bg-panel px-2 py-1.5 text-xs outline-none">
          <option value="relevance">Sort: relevance</option>
          <option value="year">Sort: newest</option>
          <option value="citations">Sort: most cited</option>
        </select>
        <select aria-label="Study type" value={type ?? ''} onChange={e => setType(e.target.value || null)} className="w-full rounded-lg border border-line bg-panel px-2 py-1.5 text-xs">
          <option value="">All study types</option>
          {types.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
        </select>
        <div>
          <div className="mb-2 label">Columns</div>
          {result.columns.filter(c => c.builtIn).map(c => (
            <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-raised">
              <input type="checkbox" checked={!hidden.has(c.id)} className="accent-accent"
                onChange={() => setHidden(h => h.has(c.id) ? new Set([...h].filter(x => x !== c.id)) : new Set([...h, c.id]))} />
              {c.label}
            </label>
          ))}
        </div>
      </ViewTools>
      <ViewTools icon={Plus} label="Add column" onClick={() => !props.busy && setAdding(true)} />
      <ViewTools icon={Download} label="CSV" onClick={() => api.exportFile('evidence-matrix.csv', toCsv(result))} />

      {/* Above the table, where neither the chat nor an open paper can cover it. */}
      {(props.busy || filter || type) && (
        <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line py-1.5 pr-[calc(var(--drawer-space,0px)+0.875rem)] pl-3.5 text-xs">
          {(filter || type) && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2">
              <span className="font-medium">{rows.length} of {result.corpus.papers.length} papers</span>
              <span className="max-w-[min(15rem,100%)] truncate text-faint">{[type, filter && `“${filter}”`].filter(Boolean).join(' · ')}</span>
              <button onClick={() => { setType(null); setFilter('') }} className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 font-medium text-accent hover:bg-raised">
                Clear filters <X size={12} />
              </button>
            </div>
          )}
          {props.busy && (
            <div role="status" className="flex items-center gap-2">
              <Loader2 size={14} className="animate-spin text-accent" /> {props.busy}
              <button onClick={props.onCancel} className="rounded-md px-1.5 py-1 text-dim hover:bg-raised hover:text-ink">Cancel</button>
            </div>
          )}
        </div>
      )}
      {props.error && <div className="border-b border-bad/30 bg-bad/10 py-2 pr-[calc(var(--drawer-space,0px)+1.25rem)] pl-5 text-xs text-bad">{props.error}</div>}

      <div ref={scroll} className="min-h-0 flex-1 overflow-auto matrix-scroll pb-20">
        {/* The margin lets the last columns scroll clear of an open paper. */}
        <table style={tableStyle} className="selectable table-fixed border-separate [overflow-wrap:anywhere] border-spacing-0 text-left text-[13px]">
          <colgroup>{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead className="sticky top-0 z-10 bg-panel">
            <tr>
              <th className="sticky left-0 z-10 border-r border-b border-line bg-panel px-3.5 py-2.5 label">Paper</th>
              {cols.map((c) => (
                <th key={c.id} className="group border-b border-line px-3.5 py-2.5 align-top label">
                  <div className="flex items-start gap-1">
                    <span className={c.builtIn ? '' : 'text-accent'} title={c.question || undefined}>
                      {c.label}
                    </span>
                    {!c.builtIn && (
                      <button onClick={() => props.onRemoveColumn(c.id)} className="ml-auto opacity-0 group-hover:opacity-100">
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <Row key={p.id} paper={p} cells={result.cells[p.id]} columns={cols} selected={open?.id === p.id} onOpen={openPaper} />
            ))}
          </tbody>
        </table>
      </div>

      {!rows.length && <button className="absolute left-1/2 top-1/2 -translate-x-1/2 rounded-lg border border-line bg-panel p-4 text-sm"
        onClick={() => { setFilter(''); setType(null) }}>No matching papers · Clear filters</button>}
      {adding && (
        <AddColumn
          onClose={() => setAdding(false)}
          onAdd={(l, q) => {
            setAdding(false)
            props.onAddColumn(l, q)
          }}
        />
      )}

      {open && (
        <ResizablePanel
          as="div"
          id="matrix-paper"
          edge="left"
          maxViewport={0.6}
          defaultWidth={420}
          min={340}
          max={720}
          placement="drawer"
          className="bg-sidebar shadow-xl shadow-ink/10"
          scrollClassName="p-6"
        >
          <button aria-label="Close paper" onClick={() => setOpen(null)} className="absolute top-3 right-4 rounded-md bg-sidebar p-1 text-faint hover:text-ink">
            <X size={16} />
          </button>
          <div className="mt-6">
            <PaperDetail paper={open} insight={result.corpus.insights[open.id]} />
          </div>
          {result.columns.some((c) => !c.builtIn) && (
            <div className="mt-6 space-y-3">
              {result.columns
                .filter((c) => !c.builtIn)
                .map((c) => (
                  <div key={c.id}>
                    <div className="text-[12.5px] font-medium text-accent">{c.label}</div>
                    <div className="mt-1 text-[13px] text-dim">{result.cells[open.id]?.[c.id]}</div>
                  </div>
                ))}
            </div>
          )}
          <div className="mt-8 rounded-xl border border-line p-4">
            <div className="text-sm font-semibold">Snowball from this paper</div>
            <p className="mt-1 text-xs text-faint">Pull connected papers into the matrix and extract the same fields for them.</p>
            <div className="mt-3 flex gap-2">
              <button
                disabled={!open.openAlexId || !!props.busy}
                onClick={() => props.onSnowball(open.id, 'references')}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs hover:border-accent/50 disabled:opacity-40"
              >
                <ArrowDownToLine size={13} /> What it cites
              </button>
              <button
                disabled={!open.openAlexId || !!props.busy}
                onClick={() => props.onSnowball(open.id, 'citations')}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs hover:border-accent/50 disabled:opacity-40"
              >
                <ArrowUpFromLine size={13} /> Who cites it
              </button>
            </div>
            {!open.openAlexId && <p className="mt-2 text-xs text-faint">Only available for OpenAlex-indexed papers.</p>}
          </div>
        </ResizablePanel>
      )}
    </div>
  )
}

/** Memoized: a full notebook has 200 rows, and progress or chat updates must not redraw them. */
const Row = memo(function Row({ paper: p, cells, columns, selected, onOpen }: {
  paper: Paper
  cells?: Record<string, string>
  columns: MatrixColumn[]
  selected: boolean
  onOpen: (paper: Paper) => void
}) {
  return (
    <tr onClick={() => onOpen(p)} className={`group cursor-pointer align-top ${selected ? 'bg-accent/8' : 'hover:bg-raised/60'}`}>
      <td className="sticky left-0 border-r border-b border-line bg-bg px-3.5 py-2.5 group-hover:bg-raised">
        <div className="line-clamp-3 leading-snug font-[540] text-balance hyphens-none">{p.title}</div>
        <div className="mt-1 text-xs text-faint">
          <span className="block truncate" title={authorLine(p, 2)}>{authorLine(p, 1)}</span>
          <span className="whitespace-nowrap">{p.year ?? 'n.d.'} · {p.citationCount.toLocaleString()} cites</span>
        </div>
      </td>
      {columns.map((c) => (
        <td key={c.id} className="border-b border-line px-3.5 py-2.5 text-dim">
          <div className="line-clamp-5 leading-[1.5] whitespace-pre-line">{formatCell(c.id, cells?.[c.id])}</div>
        </td>
      ))}
    </tr>
  )
})

function AddColumn({ onClose, onAdd }: { onClose: () => void; onAdd: (label: string, question: string) => void }) {
  const [label, setLabel] = useState('')
  const [question, setQuestion] = useState('')
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-ink/15 backdrop-blur-[2px]" onClick={onClose}>
      <div className="w-[480px] rounded-2xl border border-line bg-panel p-6 shadow-xl shadow-ink/10" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-serif text-xl">Ask every paper a question</h3>
        <p className="mt-1 text-sm text-dim">The answer for each paper becomes a new column.</p>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {SUGGESTED_COLUMNS.map((s) => (
            <button
              key={s.label}
              onClick={() => {
                setLabel(s.label)
                setQuestion(s.question)
              }}
              className="rounded-full border border-line px-2.5 py-1 text-xs text-dim hover:border-accent/50 hover:text-ink"
            >
              {s.label}
            </button>
          ))}
        </div>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Column name" className="mt-4 w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent/60" />
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={3}
          placeholder="e.g. Which baseline does it compare against, and by how much does it win?"
          className="mt-2 w-full resize-none rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent/60"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-dim hover:text-ink">
            Cancel
          </button>
          <button
            disabled={!question.trim()}
            onClick={() => onAdd(label.trim() || question.trim().slice(0, 24), question.trim())}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink disabled:opacity-40"
          >
            Add column
          </button>
        </div>
      </div>
    </div>
  )
}
