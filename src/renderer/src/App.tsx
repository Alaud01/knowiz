import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Library, Settings as Cog } from 'lucide-react'
import type { Paper, Settings as SettingsT } from '@shared/types'
import type { FollowSchedule } from '@shared/follow'
import type { YearWindow } from '@shared/preferences'
import { api, newRunId } from './lib/api'
import { followSystemTheme } from './lib/theme'
import { library, Topic, views } from './lib/topics'
import { ErrorBoundary } from './components/ErrorBoundary'
import { PaperLibrary } from './components/PaperLibrary'
import { LibraryContext } from './components/PaperDetail'
import { AccessContext } from './components/PaperAccess'
import { Settings } from './components/Settings'
import { ToolsContext } from './components/ViewTools'
import { NotebookHeader, NotebookHistory } from './components/Notebook'
import { TopicPrompt } from './components/TopicPrompt'
import { TopicViews } from './components/TopicViews'
import { FollowContext, FollowPopover, NewUpdates, toast, Toaster, type FollowTarget } from './components/Follow'
import { NewVersionNotice } from './components/AppVersion'
import { refreshFollows, useFollows } from './lib/follows'

const icon = 'no-drag grid size-8 shrink-0 place-items-center rounded-lg text-dim hover:bg-raised'
export function App() {
  const [settings, setSettings] = useState<SettingsT | null>(null)
  const [shelf, setShelf] = useState<Paper | true | null>(null)
  const [preferences, setPreferences] = useState(false)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<Topic | null>(null)
  const [topics, setTopics] = useState<Topic[]>([])
  const [revision, notify] = useReducer((n) => n + 1, 0)
  const all = useRef(topics)
  all.current = topics
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const { summaries } = useFollows()
  const [following, setFollowing] = useState<{ target: FollowTarget; anchor: HTMLElement | null } | null>(null)
  // A notification can ask for an update before the notebook has loaded its topics.
  const pendingUpdate = useRef<{ topicId: string; editionId?: string } | null>(null)

  useEffect(() => {
    let disposed = false
    const refresh = () =>
      api.getSettings().then((s) => {
        if (!disposed) setSettings(s)
      })
    refresh()
    api
      .listRuns()
      .then((runs) => {
        if (disposed) return
        setTopics((existing) => [...existing, ...library(runs, notify)])
        void api.follows.takeOpen().then((target) => target && !disposed && (pendingUpdate.current = target, notify()))
      })
      .catch((e) => setError(String(e)))
    const stopProgress = api.onProgress((event) => all.current.forEach((topic) => topic.onProgress(event)))
    const stopOpen = api.follows.onOpen((target) => {
      pendingUpdate.current = target
      notify()
    })
    window.addEventListener('knowiz:settings', refresh)
    const stop = followSystemTheme()
    return () => {
      disposed = true
      window.removeEventListener('knowiz:settings', refresh)
      stop()
      stopProgress()
      stopOpen()
    }
  }, [])

  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return
      const view = views[Number(e.key) - 1]
      if (current && (view || e.key === '4') && !preferences && !shelf) {
        e.preventDefault()
        document.querySelectorAll<HTMLElement>(':popover-open').forEach((p) => p.hidePopover())
        if (view) current.select(view)
        else openRef.current(current.meta.id)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [current, preferences, shelf])

  useLayoutEffect(() => {
    for (const topic of topics) if (topic !== current) topic.releaseIfIdle()
  }, [topics, current, revision])

  const open = (topic: Topic | null) => {
    if (topic?.deleted) return
    setShelf(null)
    setPreferences(false)
    setCurrent(topic)
    if (topic) void topic.load()
  }
  const openUpdates = (topicId: string, editionId?: string) => {
    const topic = topics.find((t) => t.meta.id === topicId || t.meta.legacyIds?.includes(topicId) || t.legacy.some((m) => m.id === topicId))
    if (!topic) return
    if (!editionId && !summaries[topic.meta.id]?.editions) {
      const { id, topic: name, createdAt } = topic.meta
      setFollowing({ target: { id, topic: name, since: createdAt }, anchor: document.querySelector('[data-follow]') })
      return
    }
    open(topic)
    topic.showUpdates(editionId ?? true)
  }
  const openRef = useRef(openUpdates)
  openRef.current = openUpdates
  useEffect(() => {
    const target = pendingUpdate.current
    if (!target || !topics.length) return
    pendingUpdate.current = null
    openRef.current(target.topicId, target.editionId)
  }, [topics, revision])

  const repeat = ({ meta }: Topic, schedule: FollowSchedule) => {
    void api.follows
      .set(meta.id, meta.topic, schedule, meta.createdAt)
      .then((f) => toast(`Research repeats ${schedule.freq}, first update ${new Date(f.nextRunAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}.`))
      .catch((e) => setError(String(e)))
  }
  const start = (query: string, years: YearWindow, schedule?: FollowSchedule) => {
    // Join the same search if it is still running. Another period is a different search, and chat
    // or edits in an older topic are not a search at all.
    const existing = topics.find((t) => t.researching && t.years === years && t.meta.topic.trim().toLowerCase() === query.toLowerCase())
    if (existing) {
      if (schedule) existing.whenSaved(() => repeat(existing, schedule))
      return open(existing)
    }
    const meta = { id: newRunId(), topic: query, prototype: 'topic' as const, paperCount: 0, createdAt: Date.now() }
    const topic = new Topic(meta, notify)
    topic.years = years
    topic.defaultColumns = settings?.matrixColumns ?? []
    setTopics((old) => [topic, ...old])
    setCurrent(topic)
    // A failed or cancelled search has no saved corpus to update. Keep the choice for a retry.
    if (schedule) topic.onFirstSave = () => repeat(topic, schedule)
    void topic.collect()
  }
  const editFollow = useCallback((target: FollowTarget, anchor: HTMLElement | null) => setFollowing({ target, anchor }), [])
  const closeFollow = useCallback(() => setFollowing(null), [])
  const followContext = useMemo(
    () => ({ edit: editFollow, openUpdates: (id: string, edition?: string) => openRef.current(id, edition), provider: settings?.provider ?? ('demo' as const), defaults: settings?.followDefaults }),
    [editFollow, settings?.provider, settings?.followDefaults],
  )
  const remove = async (topic: Topic) => {
    if (topic.busy || topic.deleted) return
    if (!window.confirm(`Delete “${topic.meta.topic}” and all its views? Papers already indexed in your Library, including PDFs and notes, will remain.`)) return
    topic.deleted = true
    try {
      const ids = new Set([topic.meta.id, ...topic.legacy.map((m) => m.id), ...(topic.meta.legacyIds ?? [])])
      for (const id of ids) await api.deleteRun(id)
      if (topic === current) open(null)
      setTopics((old) => old.filter((t) => t !== topic))
      void refreshFollows()
    } catch (e) {
      topic.deleted = false
      setError(String(e))
    }
  }
  const controls = (
    <>
      <button
        className={icon + (shelf && !preferences ? ' bg-raised text-ink' : '')}
        aria-pressed={!!shelf && !preferences}
        data-nav="library"
        aria-label="Library"
        title="Library"
        onClick={() => {
          setPreferences(false)
          setShelf(preferences ? shelf ?? true : shelf ? null : true)
        }}
      >
        <Library size={16} />
      </button>
      <button className={icon + (preferences ? ' bg-raised text-ink' : '')} aria-pressed={preferences} data-nav="settings" aria-label="Settings" title="Settings" onClick={() => setPreferences(!preferences)}>
        <Cog size={16} />
      </button>
    </>
  )
  return (
    <FollowContext.Provider value={followContext}>
      <div data-window-handle className="flex h-full flex-col">
        <NotebookHeader
          topic={current}
          controls={controls}
          settingsOpen={preferences || !!shelf}
          backToLibrary={preferences && !!shelf}
          setSlot={setSlot}
          onBack={() => (preferences ? setPreferences(false) : shelf ? setShelf(null) : open(null))}
        />
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {error && (
            <button className="bg-panel p-2 text-sm text-bad" onClick={() => setError('')}>
              {error} ×
            </button>
          )}
          {!current && !shelf && !preferences && <NewVersionNotice onError={setError} />}
          <ErrorBoundary key={preferences ? 'settings' : shelf ? 'library' : current?.viewKey ?? 'home'}>
            {preferences ? (
              <Settings onSaved={setSettings} />
            ) : shelf ? (
              <AccessContext.Provider value={{ libKey: settings?.libKey === true, unpaywall: !!settings?.unpaywallEmail }}>
                <PaperLibrary initial={shelf} topics={topics} open={open} provider={settings?.provider ?? 'demo'} />
              </AccessContext.Provider>
            ) : !current ? (
              <TopicPrompt settings={settings} onSettings={() => setPreferences(true)} onSubmit={start}>
                {topics.length > 0 && (
                  <>
                    <NewUpdates topics={topics.map((t) => ({ id: t.meta.id, topic: t.meta.topic }))} onOpen={openUpdates} />
                    <NotebookHistory topics={topics} onOpen={open} onDelete={remove} />
                  </>
                )}
              </TopicPrompt>
            ) : (
              <ToolsContext.Provider value={slot}>
                <AccessContext.Provider value={{ libKey: settings?.libKey === true, unpaywall: !!settings?.unpaywallEmail }}>
                  <LibraryContext.Provider value={setShelf}>
                    <TopicViews key={current.viewKey} topic={current} settings={settings} />
                  </LibraryContext.Provider>
                </AccessContext.Provider>
              </ToolsContext.Provider>
            )}
          </ErrorBoundary>
        </main>
        {following && <FollowPopover key={following.target.id} target={following.target} anchor={following.anchor} onClose={closeFollow} />}
        <Toaster />
      </div>
    </FollowContext.Provider>
  )
}
