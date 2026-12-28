import { useContext, useState, type ReactNode } from 'react'
import { ArrowLeft, Bell, BellRing, CircleAlert, FileText, Loader2, Search, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { useFollows } from '@/lib/follows'
import type { Topic } from '@/lib/topics'
import { corpusLabel, ViewDropdown } from './TopicViews'
import { FollowButton, FollowChip, FollowContext } from './Follow'

export const followTarget = (topic: Topic) => ({ id: topic.meta.id, topic: topic.meta.topic, since: topic.meta.createdAt })

export function NotebookHeader({
  topic,
  settingsOpen,
  backToLibrary,
  onBack,
  controls,
  setSlot,
}: {
  topic: Topic | null
  settingsOpen: boolean
  backToLibrary: boolean
  onBack: () => void
  controls: ReactNode
  setSlot: (slot: HTMLDivElement | null) => void
}) {
  return (
    <header data-title-bar data-home={!topic && !settingsOpen ? true : undefined} className={`flex h-12 shrink-0 items-center gap-3 pr-4 ${api.platform === 'darwin' ? 'pl-24' : 'pl-5'}`}>
      {(topic || settingsOpen) && (
        <button
          className="no-drag flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] text-dim hover:bg-raised"
          data-home
          onClick={onBack}
        >
          <ArrowLeft size={15} /> {backToLibrary ? 'Library' : settingsOpen && topic ? 'Back' : 'Home'}
        </button>
      )}
      {topic && !settingsOpen && (
        <>
          <span className="text-faint/60">/</span>
          <h1 className="min-w-0 truncate text-[13px] font-medium" title={topic.meta.topic}>
            {topic.meta.topic}
          </h1>
          <ViewDropdown topic={topic} />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <span className="mr-1 text-xs text-faint max-[1180px]:hidden">{corpusLabel(topic)}</span>
            <FollowButton target={followTarget(topic)} />
            <div ref={setSlot} className="flex items-center gap-1" />
          </div>
        </>
      )}
      <div className={`flex shrink-0 items-center gap-1 ${topic && !settingsOpen ? '' : 'ml-auto'}`}>{controls}</div>
    </header>
  )
}

function dateGroup(value: number) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  if (value >= today.getTime()) return 'Today'
  today.setDate(today.getDate() - 7)
  return value >= today.getTime() ? 'Previous 7 days' : 'Earlier'
}

export function NotebookHistory({
  topics,
  onOpen,
  onDelete,
}: {
  topics: Topic[]
  onOpen: (topic: Topic) => void
  onDelete: (topic: Topic) => void
}) {
  const [query, setQuery] = useState('')
  const { follows, summaries } = useFollows()
  const { edit } = useContext(FollowContext)
  const matches = topics.filter((t) => t.meta.topic.toLowerCase().includes(query.trim().toLowerCase()))
  if (!topics.length) return null
  return (
    <section className="mt-6">
      <div className="mb-3 flex items-center justify-between gap-4">
        <h2 className="font-serif text-xl">Your topics</h2>
        <label className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-faint hover:bg-raised focus-within:border-accent focus-within:bg-panel">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search topics"
            placeholder="Search topics"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-36 bg-transparent text-[13px] text-ink outline-none placeholder:text-faint"
          />
        </label>
      </div>
      {!matches.length && <p className="text-sm text-dim">No matching topics</p>}
      {matches.map((topic, i) => {
        const m = topic.meta
        const group = dateGroup(m.createdAt)
        const follow = follows[m.id]
        const unread = summaries[m.id]?.newPapers ?? 0
        return (
          <div key={m.id}>
            {(!i || group !== dateGroup(matches[i - 1].meta.createdAt)) && <h3 className="mb-1 mt-4 group-caption">{group}</h3>}
            <div className="group flex items-center gap-3 rounded-lg pl-3 pr-1.5 transition-colors hover:bg-raised focus-within:bg-raised">
              <button
                data-run-id={m.id}
                data-sources={[m.id, ...topic.legacy.map((r) => r.id)].join(' ')}
                onClick={() => onOpen(topic)}
                className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left text-sm"
              >
                {topic.busy ? (
                  <Loader2 size={16} className="shrink-0 animate-spin" />
                ) : Object.keys(topic.errors).length ? (
                  <CircleAlert size={16} className="shrink-0 text-bad" />
                ) : (
                  <FileText size={16} className="shrink-0 text-faint" />
                )}
                <span className="min-w-0 flex-1 truncate font-[450]" title={m.topic}>
                  {m.topic}
                </span>
                {follow && <FollowChip follow={follow} />}
                {unread > 0 && <span className="shrink-0 rounded-full bg-highlight/60 px-2 py-px text-[11.5px] font-[550]">{unread} new</span>}
                <span className="text-xs text-faint tabular-nums">{topic.busy ? 'Researching…' : m.paperCount ? `${m.paperCount} papers` : 'Paused'}</span>
                <time className="w-24 text-right text-xs text-faint tabular-nums">
                  {new Date(m.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(m.createdAt).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}
                </time>
              </button>
              <button
                aria-label={`${follow ? 'Manage updates' : 'Keep updated'} for ${m.topic}`}
                title={follow ? 'Manage updates' : 'Keep updated'}
                aria-haspopup="dialog"
                onClick={(e) => edit(followTarget(topic), e.currentTarget)}
                className="grid size-7 shrink-0 place-items-center rounded-md text-faint opacity-0 transition duration-150 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-panel hover:text-accent"
              >
                {follow ? <BellRing size={14} /> : <Bell size={14} />}
              </button>
              <button
                disabled={topic.busy}
                aria-label={`Delete ${m.topic}`}
                onClick={() => onDelete(topic)}
                className="grid size-7 shrink-0 place-items-center rounded-md text-faint opacity-0 transition duration-150 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-bad/10 hover:text-bad focus-visible:text-bad disabled:invisible"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )
      })}
    </section>
  )
}
