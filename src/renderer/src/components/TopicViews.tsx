import { Activity, useEffect, useState } from 'react'
import { BookOpen, ChevronDown, Loader2, MessageSquare, Network, Table2 } from 'lucide-react'
import { views, type Topic } from '@/lib/topics'
import type { PrototypeId, Settings } from '@shared/types'
import { TopicChat } from './AtlasChat'
import { ErrorBoundary } from './ErrorBoundary'
import { Updates } from './Updates'
import { Atlas } from '@/prototypes/Atlas'
import { Brief } from '@/prototypes/Brief'
import { Matrix } from '@/prototypes/Matrix'

const labels = { atlas: 'Atlas', brief: 'Brief', matrix: 'Matrix' }
const icons = { atlas: Network, brief: BookOpen, matrix: Table2 }

export function corpusLabel(topic: Topic) {
  if (topic.jobs.collect && !topic.corpus) return 'Gathering papers…'
  const years = topic.corpus?.papers.flatMap((p) => (p.year ? [p.year] : [])) ?? []
  const range = years.length ? [Math.min(...years), Math.max(...years)] : []
  const count = topic.meta.paperCount
  return [`${count} ${count === 1 ? 'paper' : 'papers'}`, [...new Set(range)].join('–')].filter(Boolean).join(' · ')
}

export function ViewDropdown({ topic }: { topic: Topic }) {
  const Icon = topic.chatFullscreen ? MessageSquare : icons[topic.active]
  const label = topic.updates ? 'Views' : topic.chatFullscreen ? 'Chat' : labels[topic.active]
  return (
    <div className="shrink-0">
      <button
        aria-label={`View: ${label}`}
        popoverTarget="view-picker"
        onClick={(event) => {
          const button = event.currentTarget
          const menu = button.popoverTargetElement as HTMLElement | null
          if (menu) menu.style.left = `min(${button.getBoundingClientRect().left}px, 100vw - 14rem)`
        }}
        className="no-drag flex items-center gap-2 rounded-lg bg-raised px-2.5 py-1.5 text-[13px] font-medium hover:bg-sidebar-selected/60"
      >
        <Icon size={14} /> {label}
        {topic.busy ? <Loader2 className="animate-spin" size={13} /> : <ChevronDown size={13} />}
      </button>
      <div
        popover="auto"
        id="view-picker"
        className="fixed inset-auto m-0 w-52 rounded-xl border border-line bg-panel p-1.5 text-ink shadow-lg"
        style={{ top: '2.75rem' }}
      >
        <ViewTabs topic={topic} />
      </div>
    </div>
  )
}

function ViewTabs({ topic }: { topic: Topic }) {
  return (
    <nav aria-label="Topic views" className="space-y-1">
      {views.map((v, i) => {
        const Icon = icons[v]
        const busy = !!topic.jobs[v] || !!topic.jobs.collect || topic.loading
        return (
          <button
            key={v}
            data-nav={v}
            aria-pressed={!topic.updates && !topic.chatFullscreen && topic.active === v}
            aria-label={labels[v]}
            title={`${labels[v]} · Ctrl/⌘ ${i + 1}`}
            onClick={(e) => {
              e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()
              topic.select(v)
            }}
            className="rounded-lg text-left text-[13px] text-dim hover:bg-raised aria-pressed:bg-sidebar-selected aria-pressed:text-ink w-full px-3 py-2"
          >
            <span className="relative flex items-center gap-2 font-medium">
              <Icon size={15} />
              {labels[v]}
              {busy && (
                <span className="ml-auto flex items-center gap-2 text-xs font-normal text-faint">
                  Preparing <Loader2 size={13} className="animate-spin" />
                </span>
              )}
            </span>
          </button>
        )
      })}
      <button
        data-nav="chat"
        aria-label="Chat"
        aria-pressed={topic.chatFullscreen}
        disabled={!topic.corpus}
        onClick={e => {
          e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()
          topic.setChatFullscreen(true)
        }}
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium text-dim hover:bg-raised aria-pressed:bg-sidebar-selected aria-pressed:text-ink disabled:opacity-50"
      >
        <MessageSquare size={15} /> Chat
        {topic.pendingChat && <Loader2 size={13} className="ml-auto animate-spin" />}
      </button>
    </nav>
  )
}

function Waiting({ topic }: { topic: Topic }) {
  const v = topic.active
  const collect = !topic.corpus
  const error = topic.errors.load ?? topic.errors.collect ?? topic.errors[v]
  const job = collect ? 'collect' : v
  const progress = topic.progress[job]
  const busy = !!topic.jobs[job] || topic.loading
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center px-8" aria-live="polite">
      <div className="flex items-center gap-2 text-sm text-dim">
        {busy && <Loader2 size={15} className="animate-spin" />}
        {topic.loading ? 'Opening topic' : collect ? 'Shared paper search' : corpusLabel(topic)}
      </div>
      <h2 className="mt-3 font-serif text-2xl">
        {error ? 'Research paused' : collect ? 'Finding relevant papers' : busy ? `Preparing ${labels[v]}` : `Generate ${labels[v]}`}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-dim">
        {error ??
          progress?.message ??
          (collect
            ? 'The three views will use this same search.'
            : busy
              ? 'You can switch views while this finishes.'
              : 'Use the saved papers without running another search.')}
      </p>
      {busy && <progress className="mt-5 h-1 w-full accent-accent" value={progress?.progress} max={1} />}
      {!topic.loading && (
        <button
          className="mt-5 self-start rounded-lg border border-line bg-panel px-4 py-2 text-sm hover:bg-raised"
          onClick={() => (busy ? topic.cancel(job) : topic.errors.load ? topic.load() : collect ? topic.collect() : topic.generate(v))}
        >
          {busy ? 'Cancel' : error ? 'Retry' : 'Generate view'}
        </button>
      )}
    </div>
  )
}

export function TopicViews({ topic, settings }: { topic: Topic; settings: Settings | null }) {
  const [chatSlot, setChatSlot] = useState<HTMLDivElement | null>(null)
  const [mapExpanded, setMapExpanded] = useState(false)
  const [sidebar, setSidebar] = useState(false)
  const v = topic.active
  const { atlas, brief, matrix } = topic.results
  // Mount on first visit. Activity keeps scroll position and filters without running hidden effects.
  const [visited, setVisited] = useState<PrototypeId[]>([])
  useEffect(() => {
    setVisited((old) => (old.includes(v) ? old : [...old, v]))
  }, [v])
  const showUpdates = !!topic.updates
  const shown = (key: PrototypeId) => key === v && !showUpdates && !topic.chatFullscreen
  const mode = (key: PrototypeId) => (shown(key) ? 'visible' : 'hidden')
  return (
    <div data-active-view={showUpdates ? 'updates' : topic.chatFullscreen ? 'chat' : v} className="relative flex min-h-0 min-w-0 flex-1">
      {topic.errors.save && (
        <div role="alert" className="absolute inset-x-0 top-0 z-[60] bg-panel p-3 text-sm text-bad">
          Could not save. {topic.errors.save}{' '}
          <button className="underline" onClick={() => topic.save()}>
            Retry
          </button>
        </div>
      )}
      <div inert={topic.chatFullscreen} className="relative min-h-0 min-w-0 flex-1">
        {topic.errors.edit && v !== 'matrix' && (
          <div role="alert" className="absolute inset-x-0 top-0 z-30 bg-panel p-3 text-sm text-bad">
            {topic.errors.edit}
          </div>
        )}
        {/* Each view has its own boundary, so one that fails leaves the others and the chat usable. */}
        {showUpdates && <ErrorBoundary><Updates topic={topic} /></ErrorBoundary>}
        {!topic.results[v] && !showUpdates && <Waiting topic={topic} />}
        {atlas && (v === 'atlas' || visited.includes('atlas')) && (
          // Activity tears down the graph engine on hide. Atlas pauses and shrinks its canvases in place.
          <div className={shown('atlas') ? 'h-full' : 'invisible absolute inset-0'} inert={!shown('atlas')}>
            <ErrorBoundary>
              <Atlas result={atlas} topic={topic} active={shown('atlas')} chatSlot={setChatSlot} setMapExpanded={setMapExpanded} sidebar={sidebar && !mapExpanded} />
            </ErrorBoundary>
          </div>
        )}
        {brief && (v === 'brief' || visited.includes('brief')) && (
          <Activity mode={mode('brief')}>
            <ErrorBoundary><Brief result={brief} topic={topic} /></ErrorBoundary>
          </Activity>
        )}
        {matrix && (v === 'matrix' || visited.includes('matrix')) && (
          <Activity mode={mode('matrix')}>
            <ErrorBoundary><Matrix result={matrix} topic={topic} /></ErrorBoundary>
          </Activity>
        )}
      </div>
      {topic.corpus && settings && (
        <TopicChat topic={topic} settings={settings} hidden={showUpdates} mapExpanded={mapExpanded} sidebar={sidebar && !mapExpanded} setSidebar={setSidebar}
          slot={mapExpanded ? chatSlot : null} map={shown('atlas') && !!atlas && !mapExpanded} />
      )}
    </div>
  )
}
