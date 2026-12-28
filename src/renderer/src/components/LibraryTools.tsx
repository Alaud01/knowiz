import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownWideNarrow, Download, ListChecks, SlidersHorizontal, X } from 'lucide-react'
import type { LibraryExport, LibraryQuery } from '@shared/library'
import type { Topic } from '@/lib/topics'

const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs font-medium hover:border-accent/60 disabled:opacity-50'
const field = 'w-full min-w-0 rounded-lg border border-line bg-bg px-2 py-2 text-[13px] text-ink'
const sorts = { saved: 'Favorites first', added: 'Recently added', year: 'Newest year', citations: 'Most cited', title: 'Title A–Z' }
const filters = [
  ['favorite', 'Favorites', { saved: 'Starred', unsaved: 'Unstarred' }],
  ['reading', 'Status', { unread: 'New', read: 'Opened' }],
  ['access', 'Full-text access', { local: 'Local PDF', indexed: 'Indexed PDF', linked: 'PDF link available', abstract: 'Abstract only', reference: 'Reference only' }],
  ['analysis', 'Analysis', { none: 'Not analyzed', abstract: 'Abstract analyzed', pdf: 'PDF analyzed' }],
  ['source', 'Source', { openalex: 'OpenAlex', arxiv: 'arXiv', semanticscholar: 'Semantic Scholar', library: 'Manual import' }],
  ['notes', 'Notes', { yes: 'Has notes', no: 'No notes' }],
] as const

export const initialQuery: LibraryQuery = { filter: 'all', topic: '', offset: 0, search: '' }

export function hasFilters({ search, topic, filter, sort: _sort, offset: _offset, ...rest }: LibraryQuery) {
  return !!(search.trim() || topic || filter !== 'all' || Object.values(rest).some(Boolean))
}

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}
      onMouseDown={e => { backdrop.current = e.target === e.currentTarget }}
      onClick={e => { if (backdrop.current && e.target === e.currentTarget) close() }}
      className="no-drag m-auto max-h-[90vh] w-[490px] max-w-[95vw] overflow-y-auto rounded-2xl border border-line bg-panel text-ink shadow-xl backdrop:bg-black/25">
      <div className="p-6">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-serif text-xl">{title}</h2>
          <button aria-label="Close" className="rounded-md p-1 hover:bg-raised" onClick={close}><X size={17} /></button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

type Props = {
  query: LibraryQuery
  update: (query: LibraryQuery) => void
  topics: Topic[]
  total?: number
  selecting: boolean
  toggleSelection: () => void
  selected: Set<string>
  select: (ids: Set<string>) => void
  pageIds: string[]
  busy: boolean
  markSelected: (opened: boolean) => void
  onExport: (options: LibraryExport) => void
}

export function LibraryTools({ query, update, topics, total, selected, select, selecting, toggleSelection, pageIds, busy, markSelected, onExport }: Props) {
  const [panel, setPanel] = useState<'filters' | 'export' | null>(null)
  const [format, setFormat] = useState<LibraryExport['format']>('csv')
  const topicName = topics.find(t => t.meta.id === query.topic)?.meta.topic
  const reset = { ...initialQuery, search: query.search, sort: query.sort }
  const chips: [string, Partial<LibraryQuery>][] = []
  for (const [key, , values] of filters) {
    const value = query[key]
    if (value) chips.push([(values as Record<string, string>)[value], { [key]: undefined }])
  }
  if (query.topic) chips.push([query.topic === ':unassigned' ? 'Unassigned' : topicName || 'Topic', { topic: '' }])
  if (query.filter === 'recent') chips.push(['Last 7 days', { filter: 'all' }])
  if (query.from || query.to) chips.push([query.from && query.to ? query.from + '–' + query.to : query.from ? 'From ' + query.from : 'Through ' + query.to, { from: undefined, to: undefined }])
  const filtered = hasFilters(query)
  const wholePage = pageIds.length > 0 && pageIds.every(id => selected.has(id))
  const close = () => setPanel(null)
  return <>
    <button className={button} onClick={() => setPanel('filters')}><SlidersHorizontal size={14} />Filters{chips.length ? ' · ' + chips.length : ''}</button>
    <label className="flex items-center gap-1 rounded-lg border border-line px-2 text-xs">
      <ArrowDownWideNarrow size={14} />
      <select aria-label="Sort papers" value={query.sort ?? 'saved'} className="bg-bg py-2" onChange={e => update({ ...query, sort: e.target.value as LibraryQuery['sort'] })}>
        {Object.entries(sorts).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    <button className={button} aria-pressed={selecting} onClick={toggleSelection}>
      <ListChecks size={14} />{selecting ? 'Done' : 'Select'}
    </button>
    <button className={button} disabled={busy || total === undefined} onClick={() => setPanel('export')}><Download size={14} />Export</button>
    {chips.length > 0 && <div className="flex w-full flex-wrap items-center gap-1.5 text-xs">
      {chips.map(([name, patch], i) => <button key={i} aria-label={'Remove ' + name} onClick={() => update({ ...query, ...patch })}
        className="inline-flex max-w-56 items-center gap-1 rounded-full bg-raised px-2.5 py-1 text-dim hover:text-ink">
        <span className="truncate">{name}</span><X size={12} className="shrink-0" />
      </button>)}
      <button className="px-1 text-accent hover:underline" onClick={() => update(reset)}>Clear filters</button>
    </div>}
    {(selecting || selected.size > 0) && <div className="flex w-full flex-wrap items-center gap-3 text-xs">
      <span className="font-medium">{selected.size} selected</span>
      {selecting && <button disabled={!pageIds.length || busy} className="text-accent hover:underline" onClick={() => {
        const next = new Set(selected)
        for (const id of pageIds) wholePage ? next.delete(id) : next.add(id)
        select(next)
      }}>{wholePage ? 'Deselect page' : 'Select page'}</button>}
      {!!selected.size && <>
        <button className="text-accent hover:underline" onClick={() => markSelected(true)}>Mark as opened</button>
        <button className="text-accent hover:underline" onClick={() => markSelected(false)}>Mark as new</button>
        <button className="text-accent hover:underline" onClick={() => select(new Set())}>Clear selection</button>
      </>}
    </div>}
    {panel === 'filters' && <Modal title="Filter papers" close={close}>
      <FilterForm query={query} topics={topics} apply={next => { update(next); close() }} reset={reset} />
    </Modal>}
    {panel === 'export' && <Modal title="Export papers" close={close}>
      <form className="space-y-4 text-[13px]" onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const options = { query, format, topics: format === 'csv' && form.has('topics'), notes: form.has('notes'), findings: form.has('findings') }
        const scope = form.get('scope')
        close()
        onExport(scope === 'selected' ? { ...options, scope, ids: [...selected] } :
          { ...options, scope: scope === 'all' ? 'all' : 'filtered' })
      }}>
        <label className="grid gap-1.5">Papers
          <select name="scope" className={field} defaultValue={selected.size ? 'selected' : filtered ? 'filtered' : 'all'}>
            <option value="all">Entire Library</option>
            <option value="filtered">Current results{total !== undefined ? ' (' + total + ')' : ''} · all pages</option>
            <option value="selected" disabled={!selected.size}>Selected papers ({selected.size}) · across filters</option>
          </select>
        </label>
        <label className="grid gap-1.5">Format
          <select name="format" className={field} value={format} onChange={e => setFormat(e.target.value as LibraryExport['format'])}>
            <option value="csv">CSV · Spreadsheets</option>
            <option value="bib">BibTeX · LaTeX</option>
            <option value="ris">RIS · Zotero, EndNote, Mendeley</option>
          </select>
        </label>
        {format === 'csv' && <label className="flex items-center gap-2"><input type="checkbox" name="topics" />Include research topic names</label>}
        <label className="flex items-center gap-2"><input type="checkbox" name="notes" />Include private notes</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="findings" />Include saved summaries and findings</label>
        <p className="text-xs leading-relaxed text-faint">Includes references and available abstracts. {format === 'csv' && 'CSV also includes opened status.'} Findings can include results from all linked topics and PDF analysis. PDF files are excluded.</p>
        <button disabled={busy} className={button + ' w-full bg-ink text-bg'}>Choose destination…</button>
      </form>
    </Modal>}
  </>
}

function FilterForm({ query, topics, reset, apply }: { query: LibraryQuery; topics: Topic[]; reset: LibraryQuery; apply: (q: LibraryQuery) => void }) {
  const [draft, setDraft] = useState(query)
  const invalid = !!(draft.from && draft.to && draft.to >= 1000 && draft.from > draft.to)
  return <form onSubmit={e => { e.preventDefault(); if (!invalid) apply(draft) }} className="grid grid-cols-2 gap-4 text-xs">
    {filters.map(([key, name, options]) => <label key={key} className="grid min-w-0 gap-1.5">{name}
      <select className={field} value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value || undefined })}>
        <option value="">Any</option>
        {Object.entries(options).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select>
    </label>)}
    <label className="col-span-2 grid min-w-0 gap-1.5">Research topic
      <select className={field} value={draft.topic} onChange={e => setDraft({ ...draft, topic: e.target.value })}>
        <option value="">All topics</option>
        <option value=":unassigned">Unassigned</option>
        {topics.map(t => <option key={t.meta.id} value={t.meta.id}>{t.meta.topic}</option>)}
      </select>
    </label>
    {(['from', 'to'] as const).map(key => <label key={key} className="grid min-w-0 gap-1.5">Publication year {key}
      <input className={field} type="number" min={1000} max={9999} placeholder={key === 'from' ? 'Earliest' : 'Latest'}
        value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value ? Number(e.target.value) : undefined })} />
    </label>)}
    {invalid && <p role="alert" className="col-span-2 text-bad">The start year must come before or equal the end year.</p>}
    <label className="col-span-2 flex items-center gap-2"><input type="checkbox" checked={draft.filter === 'recent'} onChange={e => setDraft({ ...draft, filter: e.target.checked ? 'recent' : 'all' })} />Added in the last 7 days</label>
    <div className="col-span-2 flex items-center justify-between border-t border-line pt-4">
      <button type="button" className="text-accent hover:underline" onClick={() => setDraft(reset)}>Reset filters</button>
      <button disabled={invalid} className={button + ' bg-ink text-bg'}>Apply filters</button>
    </div>
  </form>
}
