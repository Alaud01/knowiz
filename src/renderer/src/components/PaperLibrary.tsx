import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FileText, Plus, Search, Star, X } from 'lucide-react'
import type { LibraryItem, LibraryPage, LibraryQuery } from '@shared/library'
import type { Paper, ProviderId } from '@shared/types'
import type { Topic } from '@/lib/topics'
import { api, newRunId } from '@/lib/api'
import { hasFilters, initialQuery, LibraryTools } from './LibraryTools'
import { ResizablePanel } from './ResizablePanel'
import { PaperDetail } from './PaperDetail'

const lib = api.library
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:border-accent/60 disabled:cursor-not-allowed disabled:text-dim disabled:bg-raised'
const input = 'min-w-0 rounded-lg border border-line bg-bg px-3 py-2 text-xs'
const size = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MB'
const message = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method '[^']+': Error: )?/, '')

async function ingest(bytes: ArrayBuffer, filename: string, target?: string, download = false) {
  const { parsePdf } = await import('@/lib/pdf')
  const parsed = await parsePdf(bytes, filename)
  const candidate = !target && /(?:doi:\s*|doi\.org\/)(10\.\d{4,9}\/[-._;()/:a-z0-9]+)/i.exec(parsed.pages[0]?.slice(0, 2500))?.[1].replace(/[.;]+$/, '')
  const doi = candidate && confirm(`Use DOI ${candidate} for “${filename}”? If already in your Library, the PDF will be attached to that paper. Cancel to import without this DOI.`) ? candidate : undefined
  return lib.importPdf({ ...parsed, doi, target, origin: download ? 'download' : 'import' })
}

export function PaperLibrary({ initial, topics, open, provider }: {
  initial: Paper | true; topics: Topic[]; open: (topic: Topic) => void; provider: ProviderId
}) {
  const [query, setQuery] = useState<LibraryQuery>(initialQuery)
  const [selected, setSelected] = useState(new Set<string>())
  const [selecting, setSelecting] = useState(false)
  const [notice, setNotice] = useState('')
  const select = (ids: Set<string>) => {
    if (ids.size > 10000) return setError('Select up to 10,000 papers or export all filtered results.')
    setSelected(ids)
  }
  const [results, setResults] = useState<{ query: LibraryQuery; page: LibraryPage }>()
  const page = results?.query === query ? results.page : undefined
  const [item, setItem] = useState<LibraryItem>()
  const [adding, setAdding] = useState(false)
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [revision, refresh] = useState(0)
  const [run, setRun] = useState('')
  const locked = useRef(false)
  const selectionRequest = useRef(0)
  const picker = useRef<HTMLInputElement>(null)
  const attach = useRef<string | undefined>(undefined)
  const filter = (patch: Partial<LibraryQuery>) => setQuery(q => ({ ...q, offset: 0, ...patch }))

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      lib.list(query).then(p => {
        if (!live) return
        if (!p.rows.length && query.offset) filter({})
        else setResults({ query, page: p })
      }).catch(e => { if (live) setError(message(e)) })
    }, query.search ? 180 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [query, revision])

  useEffect(() => {
    if (initial === true) return
    void act('Finding paper…', async () => {
      await lib.list({ ...query, offset: 0 })
      return lib.find(initial)
    })
  }, [initial])

  // Keep the current page stable while browsing, even under the New filter.
  // Only change the badges. Reapply status filters when leaving details.
  async function markOpened(ids: string[], opened: boolean, bulk = false) {
    try {
      await lib.setOpened(ids, opened)
      const changed = new Set(ids)
      setItem(current => current && changed.has(current.id) ? { ...current, read: opened } : current)
      setResults(current => {
        if (!current) return current
        const rows = current.page.rows.map(row => changed.has(row.id) ? { ...row, read: Number(opened) } : row)
        return { ...current, page: { ...current.page, rows } }
      })
      if (bulk && query.reading) refresh(n => n + 1)
    } catch (e) {
      setError(message(e))
    }
  }

  // Opening a paper never locks the list or inserts a progress row.
  async function openPaper(id: string) {
    if (locked.current) return
    const request = ++selectionRequest.current
    try {
      const next = await lib.item(id)
      if (request !== selectionRequest.current) return
      setError('')
      setItem(next)
      if (!next.read) void markOpened([id], true)
      setAdding(false)
    } catch (e) {
      if (request === selectionRequest.current) setError(message(e))
    }
  }

  async function act(label: string, task: () => Promise<LibraryItem | void | null>) {
    if (locked.current) return
    selectionRequest.current++
    locked.current = true
    setNotice('')
    setBusy(label)
    setError('')
    try {
      const next = await task()
      if (next === null && item && selected.has(item.id)) {
        const remaining = new Set(selected)
        remaining.delete(item.id)
        setSelected(remaining)
      }
      if (next !== undefined) setItem(next ?? undefined)
      if (next) {
        setAdding(false)
        if (next.id !== item?.id && !next.read) void markOpened([next.id], true)
      }
    } catch (e) {
      setError(message(e))
    } finally {
      locked.current = false
      setBusy('')
      refresh(n => n + 1)
    }
  }

  function choose(target?: string) {
    attach.current = target
    if (picker.current) {
      picker.current.multiple = !target
      picker.current.click()
    }
  }

  function files(items: File[], target?: string) {
    if (!items.length) return
    void act('Importing…', async () => {
      const errors: string[] = []
      let last: LibraryItem | undefined
      for (const [i, file] of items.entries()) {
        setBusy(`Importing ${i + 1} of ${items.length}…`)
        try {
          if (file.size > 32 * 1024 * 1024) throw new Error('PDF exceeds 32 MB.')
          last = await ingest(await file.arrayBuffer(), file.name, target)
        } catch (e) { errors.push(file.name + ' · ' + message(e)) }
      }
      setError(errors.join(' · '))
      return last
    })
  }

  return (
    <div className="flex min-h-0 flex-1" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); files(Array.from(e.dataTransfer.files)) }}>
      <input ref={picker} type="file" hidden accept="application/pdf,.pdf" onChange={e => { files(Array.from(e.target.files ?? []), attach.current); e.target.value = '' }} />
      <section className="@container mx-auto flex min-w-0 max-w-[1100px] flex-1 flex-col px-7 py-5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-serif text-3xl">Library</h1>
          <button className={button} disabled={!!busy} onClick={() => setAdding(!adding)}><Plus size={14} /> Add papers</button>
        </div>
        {adding && <div className="mt-4 space-y-3 rounded-xl border border-line bg-panel p-4">
          <button className="w-full rounded-lg border border-dashed border-line py-5 text-sm hover:border-accent" onClick={() => choose()}>Drop PDFs here or browse files · up to 32 MB each</button>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void act('Looking up paper…', async () => {
            const record = await lib.link(link.trim())
            setLink('')
            return record
          }) }}>
            <input className={input + ' flex-1'} required value={link} maxLength={4096} placeholder="DOI, arXiv or public HTTPS link" onChange={e => setLink(e.target.value)} />
            <button className={button} disabled={!!busy}>Import</button>
          </form>
          <p className="text-xs text-faint">PDFs stay on this device. DOI and arXiv lookups contact OpenAlex. Only paste public links.</p>
        </div>}
        <fieldset disabled={!!busy} className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
          <label className="flex min-w-36 flex-1 items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs focus-within:border-accent @max-[620px]:basis-full"><Search size={14} />
            <input className="min-w-0 flex-1 outline-none" aria-label="Search Library" placeholder="Title, author, DOI or keyword" maxLength={300} value={query.search} onChange={e => filter({ search: e.target.value })} />
          </label>
          <LibraryTools query={query} update={next => setQuery({ ...next, offset: 0 })} topics={topics} busy={!!busy}
            total={page?.total} selected={selected} select={select} selecting={selecting} toggleSelection={() => setSelecting(!selecting)} pageIds={page?.rows.map(row => row.id) ?? []}
            markSelected={opened => void markOpened([...selected], opened, true)}
            onExport={options => act('Exporting…', async () => {
              const count = await lib.export(options)
              if (count !== null) setNotice('Exported ' + count + (count === 1 ? ' paper' : ' papers') + ' · ' + ({ bib: 'BibTeX', ris: 'RIS', csv: 'CSV' })[options.format])
            })} />
        </fieldset>
        {notice && <button className="mt-2 text-left text-xs text-good" onClick={() => setNotice('')}><span role="status">{notice}</span> ×</button>}
        {busy && <p role="status" className="mt-2 text-xs text-dim">{busy} {run && <button className="underline" onClick={() => api.cancel(run)}>Cancel</button>}</p>}
        {error && <button role="alert" className="mt-2 max-h-24 overflow-auto text-left text-xs text-bad" onClick={() => setError('')}>{error} ×</button>}
        <div key={query.offset} className="mt-3 min-h-0 flex-1 divide-y divide-line overflow-y-auto fade-scroll-top pr-2">
          {page?.rows.map(row => (
            <div key={row.id} className={'flex items-start gap-2 px-2 py-3 hover:bg-raised ' + (item?.id === row.id ? 'bg-panel' : '')}>
              {selecting && <input type="checkbox" className="mt-1.5" aria-label={'Select ' + row.title} disabled={!!busy} checked={selected.has(row.id)} onChange={e => {
                const ids = new Set(selected)
                if (e.target.checked) ids.add(row.id)
                else ids.delete(row.id)
                select(ids)
              }} />}
              <button disabled={!!busy} className="rounded-md p-1 text-accent hover:bg-panel" aria-label={row.saved ? 'Unsave' : 'Save'} onClick={() => act('Saving…', async () => {
                const next = await lib.edit(row.id, { saved: !row.saved })
                if (row.id === item?.id) return next
              })}><Star size={15} fill={row.saved ? 'currentColor' : 'none'} /></button>
              <button disabled={!!busy} className="min-w-0 flex-1 text-left" aria-current={item?.id === row.id || undefined} onClick={() => void openPaper(row.id)}>
                <div className="break-words font-serif text-[16px] leading-snug text-pretty">{row.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint">
                  {(row.authors || row.year) && <span className="max-w-full truncate text-dim">{[row.authors, row.year].filter(Boolean).join(' · ')}</span>}
                  <span className="inline-flex items-center gap-1">
                    <FileText size={12} />
                    {row.indexed ? 'Indexed PDF' : row.files ? 'Local PDF' : row.hasLink ? 'PDF link' : 'Reference'}
                  </span>
                  <span>{row.analyzed === 2 ? 'PDF analysis' : row.analyzed ? 'Abstract analyzed' : 'Not analyzed'}</span>
                  {!!row.topics && <span>{row.topics} {row.topics === 1 ? 'topic' : 'topics'}</span>}
                  <span className={`inline-flex items-center gap-1 font-medium text-accent ${row.read ? 'invisible' : ''}`}>
                    <span className="size-1.5 rounded-full bg-accent" />New
                  </span>
                </div>
              </button>
            </div>
          ))}
          {page && !page.total && <p className="py-12 text-center text-sm text-dim">{hasFilters(query) ? 'No matching papers.' : 'Drop a PDF, add a link or start a research topic to build your Library.'}</p>}
        </div>
        {page && <footer className="flex flex-wrap items-center gap-3 border-t border-line pt-3 text-xs text-dim">
          <span>{page.total ? `${query.offset + 1}–${query.offset + page.rows.length} of ${page.total}` : '0 papers'}</span>
          {page.total > 40 && <>
            <button disabled={!!busy || !query.offset} onClick={() => filter({ offset: query.offset - 40 })}>Previous</button>
            <button disabled={!!busy || query.offset + 40 >= page.total} onClick={() => filter({ offset: query.offset + 40 })}>Next</button>
          </>}
          <details className="ml-auto">
            <summary className="cursor-pointer">Storage · {size(page.bytes)}</summary>
            <p className="my-2">{page.fileCount} PDFs · {size(page.textBytes)} extracted text</p>
            <button disabled={!!busy} className="underline" onClick={() => {
              if (confirm('Clear all extracted text? PDFs and analysis will remain. Re-index PDFs before analyzing again.'))
                void act('Clearing…', async () => { await lib.clearIndex(); if (item) return lib.item(item.id) })
            }}>Clear text index</button>
          </details>
        </footer>}
      </section>
      {item && <ResizablePanel
        id="library-paper"
        edge="left"
        defaultWidth={viewport => Math.min(576, Math.round(viewport * 0.44))}
        min={340}
        max={720}
        maxViewport={0.55}
        className="bg-panel"
      >
        <div key={item.id} className="min-h-0 flex-1 overflow-y-auto fade-scroll-top overscroll-contain px-5 pt-4 pb-8">
          <div className="mb-3 flex justify-between label">
            <span>Paper details</span>
            <button aria-label="Close paper" disabled={!!busy} onClick={() => {
              selectionRequest.current++
              setItem(undefined)
              if (query.reading) refresh(n => n + 1)
            }}><X size={16} /></button>
          </div>
          <LibraryDetail {...{ item, topics, provider, act, choose, open, setRun, busy }} toggleStatus={() => void markOpened([item.id], !item.read)} />
        </div>
      </ResizablePanel>}
    </div>
  )
}

type Action = (label: string, task: () => Promise<LibraryItem | void | null>) => Promise<void>
function LibraryDetail({ item, topics, provider, act, choose, open, setRun, busy, toggleStatus }: {
  toggleStatus: () => void
  item: LibraryItem; topics: Topic[]; provider: ProviderId; act: Action; choose: (id: string) => void
  open: (topic: Topic) => void; setRun: (id: string) => void; busy: string
}) {
  const { id, paper, files, analysis } = item
  const [question, setQuestion] = useState('What are the main methods, results and limitations?')
  const [title, setTitle] = useState(paper.title)
  const [notes, setNotes] = useState(item.notes)
  const [topicId, setTopicId] = useState('')
  const [version, setVersion] = useState('')
  const file = files.find(f => f.hash === version) ?? files[0]
  const [showAll, setShowAll] = useState(false)
  const topic = topics.find(t => t.meta.id === topicId)
  const match = (t: Topic) => item.topics.some(r => r.id === t.meta.id || t.legacy.some(m => m.id === r.id))
  const linked = topics.filter(match)
  const download = (url: string) => act('Downloading PDF…', async () => {
    if (!confirm('Download this PDF into your local Library from ' + new URL(url).hostname + '?')) return
    return ingest(await lib.download(url), paper.title, id, true)
  })
  const analyze = async () => {
    const run = newRunId()
    setRun(run)
    try { return await lib.analyze(run, id, file.hash, question, provider) }
    finally { setRun('') }
  }
  return (
    <div className="space-y-3.5 text-xs">
      <PaperDetail paper={paper} insight={analysis?.insight} download={download} />
      {analysis && <p className="text-dim">PDF passages · {analysis.provider} · {analysis.question} · Version {analysis.hash.slice(0, 8)}</p>}
      <fieldset disabled={!!busy} className="flex flex-wrap gap-2">
        <button className={button} aria-pressed={item.saved} onClick={() => act('Saving…', () => lib.edit(id, { saved: !item.saved }))}><Star size={14} fill={item.saved ? 'currentColor' : 'none'} />{item.saved ? 'Saved' : 'Save paper'}</button>
        <button className={button} onClick={toggleStatus} title={item.read ? 'Mark unread so this paper shows as New again' : 'Remove the New badge'}>{item.read ? 'Mark as new' : 'Mark as opened'}</button>
        <button className={button} onClick={() => choose(id)}>Attach PDF</button>
        {paper.pdfUrl && <button className={button} onClick={() => download(paper.pdfUrl!)}>Download PDF</button>}
      </fieldset>
      {file && <fieldset disabled={!!busy} className="space-y-3 rounded-xl border border-line p-3">
        <legend className="label px-1">Document</legend>
        <select className={input + ' w-full'} aria-label="PDF version" value={file.hash} onChange={e => setVersion(e.target.value)}>
          {files.map(f => <option key={f.hash} value={f.hash}>{f.origin === 'download' ? 'Downloaded' : 'Imported'} · {f.hash.slice(0, 8)} · {f.pages} pages · {size(f.bytes)}</option>)}
        </select>
        {file.missing ? <p>Missing PDF. Attach the original again.</p> : <>
          <button className={button} onClick={() => act('Opening PDF…', () => lib.open(file.hash))}><FileText size={14} /> Read PDF</button>
          {file.indexed ? <>
            <textarea className={input + ' w-full'} aria-label="Question about this PDF" maxLength={1000} value={question} onChange={e => setQuestion(e.target.value)} />
            <button className={button + ' bg-ink text-bg'} disabled={!question.trim()} onClick={() => act('Analyzing selected passages…', analyze)}>{provider === 'demo' ? 'Extract locally · Demo' : 'Analyze PDF · ' + provider}</button>
            <p className="text-faint">Uses selected passages. Replaces the previous Library analysis for this paper. Saved topics keep their own results.</p>
          </> : <div>No indexed text. Scans require OCR before import. <button className="underline" onClick={() => act('Indexing…', async () => ingest(await lib.file(file.hash), paper.title, id))}>Re-index PDF</button></div>}
        </>}
      </fieldset>}
      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="label">Research topics</h3>
        {linked.slice(0, showAll ? undefined : 4).map(t => <button key={t.meta.id} className="flex w-full items-center justify-between gap-2 py-0.5 text-left text-[13px] leading-snug text-accent hover:underline" onClick={() => open(t)}>{t.meta.topic}<ChevronDown size={13} className="shrink-0 -rotate-90 text-faint" /></button>)}
        {linked.length > 4 && <button className="inline-flex items-center gap-1 font-medium text-accent hover:underline" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          <ChevronDown size={13} className={showAll ? 'rotate-180' : ''} />{showAll ? 'Show fewer' : `Show ${linked.length - 4} more ${linked.length === 5 ? 'topic' : 'topics'}`}
        </button>}
        <div className="flex flex-wrap gap-2">
          <select className={input + ' flex-1'} aria-label="Add to topic" value={topicId} onChange={e => setTopicId(e.target.value)}>
            <option value="">Select a topic</option>
            {topics.map(t => <option key={t.meta.id} value={t.meta.id}>{t.meta.topic}</option>)}
          </select>
          <button className={button} disabled={!!busy || !topic || topic.busy || (match(topic) && !analysis)} onClick={() => {
            if (topic && confirm('Update this topic and regenerate its views? Paper metadata, abstract and any Library analysis including quotes can be sent to the selected provider now and in future topic requests. Charges may apply.'))
              void act('Updating topic…', async () => { await topic.include(paper, analysis?.insight); open(topic) })
          }}>{topic && match(topic) ? 'Apply analysis' : 'Add to topic'}</button>
        </div>
      </div>
      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="label">Local details</h3>
        <input className={input + ' w-full'} aria-label="Paper title" value={title} maxLength={4096} onChange={e => setTitle(e.target.value)} />
        <textarea className={input + ' w-full'} placeholder="Private notes" maxLength={20000} value={notes} onChange={e => setNotes(e.target.value)} />
        <button className={button} disabled={!!busy || !title.trim() || (title === paper.title && notes === item.notes)} onClick={() => act('Saving…', () => lib.edit(id, { title, notes }))}>Save details</button>
      </div>
      <button className="text-bad" disabled={!!busy} onClick={() => {
        if (confirm(`Remove this paper, its notes, analysis and ${files.length} managed PDFs? Original files and ${item.topics.length} saved topic snapshots remain.`))
          void act('Removing…', async () => { await lib.remove(id); return null })
      }}>Remove from Library</button>
    </div>
  )
}
