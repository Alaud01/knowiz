import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Bell, BellRing, CalendarDays, Check, ChevronDown, ChevronRight, FileText, Mail, Monitor, Pause, Pencil, Play, Repeat, X } from 'lucide-react'
import { cadence, DAY_NAMES, defaultSchedule, nextRunAfter, type FollowDefaults, type FollowSchedule, type FollowState } from '@shared/follow'
import type { ProviderId } from '@shared/types'
import { api } from '@/lib/api'
import { fmtDate, fmtShort, fmtTime, message, relativeDay, useFollows } from '@/lib/follows'

/** The topic a follow belongs to. `since` is when its papers were last searched. */
export interface FollowTarget {
  id: string
  topic: string
  since: number
}

export const FollowContext = createContext<{
  edit: (target: FollowTarget, anchor: HTMLElement | null) => void
  openUpdates: (topicId: string, editionId?: string) => void
  provider: ProviderId
  /** The schedule saved in Settings for newly followed topics. */
  defaults?: FollowDefaults
}>({ edit: () => {}, openUpdates: () => {}, provider: 'demo' })

// ---------- toasts ----------

let toastText: { id: number; text: string } | null = null
const toastListeners = new Set<() => void>()
let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(text: string) {
  toastText = { id: Date.now(), text }
  toastListeners.forEach((l) => l())
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastText = null
    toastListeners.forEach((l) => l())
  }, 2600)
}
export function Toaster() {
  const current = useSyncExternalStore(
    (l) => {
      toastListeners.add(l)
      return () => toastListeners.delete(l)
    },
    () => toastText,
  )
  if (!current) return null
  return (
    <div role="status" key={current.id} className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-[13px] text-bg shadow-lg">
      <Check size={14} /> {current.text}
    </div>
  )
}

// ---------- small controls ----------

export function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="relative h-[18px] w-8 shrink-0 rounded-full bg-line transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-3.5 after:rounded-full after:bg-panel after:shadow after:transition-all aria-checked:bg-accent aria-checked:after:left-4 aria-checked:after:bg-bg"
    />
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { label?: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-[9px] bg-raised p-[3px]">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className="flex-1 whitespace-nowrap rounded-[7px] px-2 py-1 text-[13px] text-dim aria-pressed:bg-panel aria-pressed:font-medium aria-pressed:text-ink aria-pressed:shadow-sm"
        >
          {l}
        </button>
      ))}
    </div>
  )
}

export const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3.5 py-1.5 text-[13px] hover:bg-raised disabled:opacity-50'
export const btnSmall = 'inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1 text-[12.5px] hover:bg-raised disabled:opacity-50'
export const btnPrimary = 'inline-flex items-center gap-1.5 rounded-lg border border-accent bg-accent px-3.5 py-1.5 text-[13px] text-accent-ink hover:brightness-110 disabled:opacity-50'

const kindLabel = (s: Pick<FollowSchedule, 'kind'>) => (s.kind === 'summary' ? 'Summary of changes' : 'New papers')
export const monthDays: [FollowSchedule['mday'], string][] = [
  ['1', 'the 1st'],
  ['15', 'the 15th'],
  ['last', 'the last day'],
]
export const notificationLabel = api.platform === 'darwin' ? 'Mac notification' : 'Desktop notification'
const LOCAL_TOOLS: Partial<Record<ProviderId, string>> = { 'claude-code': 'Claude Code', codex: 'Codex', chatgpt: 'ChatGPT' }

/** How scheduled runs will use the selected provider, stated before the user commits. */
export function providerNote(provider: ProviderId) {
  const tool = LOCAL_TOOLS[provider]
  if (tool) return `Scheduled updates rank papers locally and never start ${tool} on their own. Choose Run now to analyze with ${tool}.`
  if (provider === 'anthropic' || provider === 'openai') return `Each update sends the new abstracts to your ${provider === 'anthropic' ? 'Anthropic' : 'OpenAI'} key. API charges apply.`
  return 'Demo mode uses keyword ranking.'
}

/** "Weekly · next Mon" for the header button. */
export function followLabel(f: FollowState) {
  if (f.paused) return 'Paused'
  return `${f.schedule.freq === 'weekly' ? 'Weekly' : 'Monthly'} · next ${f.schedule.freq === 'weekly' ? new Date(f.nextRunAt).toLocaleDateString(undefined, { weekday: 'short' }) : fmtShort(f.nextRunAt)}`
}

// ---------- the popover ----------

export function FollowPopover({ target, anchor, onClose }: { target: FollowTarget; anchor: HTMLElement | null; onClose: () => void }) {
  const { follows, summaries } = useFollows()
  const { openUpdates, provider, defaults } = useContext(FollowContext)
  const follow = follows[target.id]
  const running = summaries[target.id]?.running
  const [editing, setEditing] = useState(!follow)
  const [draft, setDraft] = useState<FollowSchedule>(() => follow?.schedule ?? defaultSchedule(defaults))
  const [customizing, setCustomizing] = useState(false)
  const [emailOn, setEmailOn] = useState(!!follow?.schedule.email)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = (anchor?.isConnected ? anchor : document.body).getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const left = Math.max(12, Math.min(r.right - w, innerWidth - w - 12))
    let top = r.bottom + 8
    if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 8)
    setPos({ left, top })
  }, [anchor, editing, customizing, draft.freq, emailOn, follow?.lastError, error])

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [anchor, onClose])

  const act = async (job: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    setError('')
    try {
      await job()
      if (done) toast(done)
      return true
    } catch (e) {
      setError(message(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const set = (patch: Partial<FollowSchedule>) => setDraft((d) => ({ ...d, ...patch }))
  const save = async () => {
    const email = emailOn ? draft.email.trim() : ''
    if (emailOn && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setCustomizing(true)
      return setError('Enter the address to draft emails to.')
    }
    const was = !!follow
    let next = 0
    const ok = await act(async () => {
      next = (await api.follows.set(target.id, target.topic, { ...draft, email }, target.since)).nextRunAt
    })
    if (!ok) return
    toast(was ? 'Schedule updated' : `Following. First update ${fmtDate(next)}.`)
    onClose()
  }
  const runNow = async () => {
    let edition = ''
    if (await act(async () => (edition = await api.follows.runNow(target.id)))) {
      onClose()
      openUpdates(target.id, edition)
    }
  }

  const preview = nextRunAfter(draft, Date.now())
  const close = (
    <button aria-label="Close" onClick={onClose} className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-raised hover:text-ink">
      <X size={14} />
    </button>
  )
  const manage = follow && !editing
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Keep this topic updated"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0 }}
      className="no-drag fixed z-50 w-[360px] max-h-[calc(100vh-16px)] overflow-y-auto max-w-[calc(100vw-24px)] rounded-[14px] border border-line bg-panel p-[18px] text-ink shadow-[0_12px_40px_rgb(18_21_49/0.15),0_2px_6px_rgb(18_21_49/0.1)]"
    >
      {manage ? (
        <>
          <div className="flex items-center gap-2.5">
            <span className="text-accent">{follow.paused ? <Pause size={16} /> : <BellRing size={16} />}</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{follow.paused ? 'Updates paused' : 'Following this topic'}</div>
              <div className="text-xs text-dim">
                {kindLabel(follow.schedule)} · {cadence(follow.schedule)} at {fmtTime(nextRunAfter(follow.schedule, Date.now()))}
              </div>
            </div>
            {close}
          </div>
          <div className="mt-4 flex items-start gap-2.5 rounded-[10px] bg-raised px-3 py-2.5 text-[13px]">
            <CalendarDays size={14} className="mt-0.5 shrink-0" />
            <div>
              {running ? (
                'Checking for new papers now…'
              ) : follow.paused ? (
                'Paused. Resume to schedule the next update.'
              ) : (
                <>
                  Next update <b className="font-semibold">{fmtDate(follow.retryAt ?? follow.nextRunAt)}</b> at {fmtTime(follow.retryAt ?? follow.nextRunAt)} ({relativeDay(follow.retryAt ?? follow.nextRunAt)})
                  {follow.retryAt ? ' · retry' : ''}
                </>
              )}
              <div className="mt-0.5 text-xs text-dim">
                Delivered to Updates{follow.schedule.notify ? ` · ${notificationLabel}` : ''}
                {follow.schedule.email ? ` · email draft to ${follow.schedule.email}` : ''}
              </div>
            </div>
          </div>
          {follow.lastError && (
            <p className="mt-3 text-xs leading-relaxed text-bad">
              The last update failed: {follow.lastError}
              {follow.retryAt ? ` Knowiz will try again at ${fmtTime(follow.retryAt)}.` : ' Knowiz will try again at the next update.'}
            </p>
          )}
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            <button className={btnSmall} disabled={busy || running} onClick={runNow}>
              <Play size={13} /> Run now
            </button>
            <button className={btnSmall} disabled={busy} onClick={() => act(() => api.follows.pause(target.id, !follow.paused), follow.paused ? 'Updates resumed' : 'Updates paused')}>
              {follow.paused ? <Play size={13} /> : <Pause size={13} />} {follow.paused ? 'Resume' : 'Pause'}
            </button>
            <button className={btnSmall} disabled={busy} onClick={() => { setCustomizing(true); setEditing(true) }}>
              <Pencil size={13} /> Edit
            </button>
            <button
              className={btnSmall + ' ml-auto text-bad'}
              disabled={busy}
              onClick={async () => {
                if (await act(() => api.follows.stop(target.id), 'Stopped following. Past updates are kept.')) onClose()
              }}
            >
              Stop
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-start gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold">{follow ? 'Edit updates' : 'Follow topic'}</div>
              <div className="mt-0.5 truncate text-xs text-dim" title={target.topic}>{target.topic}</div>
            </div>
            {close}
          </div>
          <div className="mt-4 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-[13px]">
            <span>Repeat</span>
            <Segmented value={draft.freq} options={[['weekly', 'Weekly'], ['monthly', 'Monthly']]} onChange={(freq) => set({ freq })} />
            <span>Show</span>
            <Segmented value={draft.kind} options={[['updates', 'New papers'], ['summary', 'Summary']]} onChange={(kind) => set({ kind })} />
          </div>
          <button
            type="button"
            className="mt-3 flex w-full items-center gap-1 py-1 text-[13px] font-medium text-accent"
            aria-expanded={customizing}
            onClick={() => setCustomizing(!customizing)}
          >
            <ChevronRight size={14} className={customizing ? 'rotate-90' : ''} /> Customize time & delivery
          </button>
          {customizing && (
            <div className="mt-2 divide-y divide-line text-[13px]">
              <div className="flex flex-wrap items-center gap-2 pb-2">
                {draft.freq === 'weekly' ? (
                  <select aria-label="Day of the week" value={draft.day} onChange={(e) => set({ day: Number(e.target.value) })} className="rounded-lg border border-line bg-panel px-2 py-1">
                    {DAY_NAMES.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select aria-label="Day of the month" value={draft.mday} onChange={(e) => set({ mday: e.target.value as FollowSchedule['mday'] })} className="rounded-lg border border-line bg-panel px-2 py-1">
                    {monthDays.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                )}
                <span className="text-dim">at</span>
                <input type="time" aria-label="Time" required value={draft.time} onChange={(e) => e.target.value && set({ time: e.target.value })} className="rounded-lg border border-line bg-panel px-2 py-1" />
              </div>
              <div className="flex items-center gap-2.5 py-2">
                <Monitor size={14} />
                <span className="flex-1">{notificationLabel}</span>
                <Toggle on={draft.notify} label={notificationLabel} onChange={(notify) => set({ notify })} />
              </div>
              <div className="py-2">
                <div className="flex items-center gap-2.5">
                  <Mail size={14} />
                  <span className="flex-1">Prefill email drafts</span>
                  <Toggle on={emailOn} label="Prefill email drafts" onChange={setEmailOn} />
                </div>
                {emailOn && (
                  <>
                    <input
                      type="email"
                      aria-label="Email address"
                      placeholder="you@university.edu"
                      maxLength={254}
                      value={draft.email}
                      onChange={(e) => set({ email: e.target.value })}
                      className="mt-2 w-full rounded-lg border border-line bg-panel px-2.5 py-1.5 outline-none focus:border-accent"
                    />
                    <p className="mt-1.5 text-xs leading-relaxed text-faint">
                      Email draft opens your mail app with this address filled in. You review and send each message.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}
          <div className="mt-3 border-t border-line pt-3 text-[13px]">
            {follow?.paused ? 'Paused' : <>Next check <b className="font-semibold">{fmtDate(preview)}</b> at {fmtTime(preview)}</>}
            <div className="mt-1 text-xs leading-relaxed text-dim">
              {draft.notify ? 'In Knowiz with desktop notifications.' : 'In Knowiz.'} {providerNote(provider)}
            </div>
          </div>
          {error && <p className="mt-3 text-xs text-bad">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button className={btn} onClick={() => (follow ? (setEditing(false), setDraft(follow.schedule), setEmailOn(!!follow.schedule.email), setError('')) : onClose())}>
              Cancel
            </button>
            <button className={btnPrimary} disabled={busy} onClick={save}>
              {follow ? (
                'Save changes'
              ) : (
                <>
                  <Bell size={14} /> Follow topic
                </>
              )}
            </button>
          </div>
        </>
      )}
      {(manage || !follow) && !!summaries[target.id]?.editions && (
        <button
          className="mt-2.5 flex items-center gap-1 py-1 text-[13px] text-dim hover:text-ink"
          onClick={() => {
            onClose()
            openUpdates(target.id)
          }}
        >
          See {summaries[target.id].editions} past update{summaries[target.id].editions > 1 ? 's' : ''} <ChevronRight size={13} />
        </button>
      )}
      {manage && error && <p className="mt-3 text-xs text-bad">{error}</p>}
    </div>
  )
}

// ---------- entry points ----------

/** Header control: "Keep updated" or the current cadence. */
export function FollowButton({ target }: { target: FollowTarget }) {
  const { follows, summaries } = useFollows()
  const { edit } = useContext(FollowContext)
  const f = follows[target.id]
  return (
    <button
      aria-haspopup="dialog"
      data-follow
      title={f ? 'Manage updates' : 'Keep this topic updated'}
      onClick={(e) => edit(target, e.currentTarget)}
      className={`no-drag flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[13px] ${
        f ? 'border-transparent bg-accent/10 font-medium text-accent' : 'border-line bg-panel text-dim hover:bg-raised hover:text-ink'
      }`}
    >
      {f ? f.paused ? <Pause size={14} /> : <BellRing size={14} /> : <Bell size={14} />}
      {!!summaries[target.id]?.unread && <span className="size-[7px] rounded-full bg-accent" aria-label="New updates" />}
      <span className="max-[1100px]:hidden">{summaries[target.id]?.running ? 'Checking…' : f ? followLabel(f) : 'Keep updated'}</span>
    </button>
  )
}

/** The Brief's call to action. */
export function FollowCard({ target }: { target: FollowTarget }) {
  const { follows } = useFollows()
  const { edit } = useContext(FollowContext)
  const f = follows[target.id]
  return (
    <div className="no-export mt-10 flex items-center gap-4 rounded-2xl border border-line bg-panel px-5 py-[18px]">
      <BellRing size={18} className="shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <div className="font-[550]">{f ? 'You’re following this topic' : 'Keep this Brief current'}</div>
        <div className="text-sm text-dim">
          {f
            ? f.paused
              ? `${kindLabel(f.schedule)} · paused.`
              : `${kindLabel(f.schedule)} · ${cadence(f.schedule, true)}. Next update ${fmtDate(f.retryAt ?? f.nextRunAt)}.`
            : 'Get new papers or a short summary of what changed every week or month.'}
        </div>
      </div>
      <button className={f ? btn : btnPrimary} onClick={(e) => edit(target, e.currentTarget)}>
        {f ? 'Manage' : 'Set up updates'}
      </button>
    </div>
  )
}

/** Cadence chip for Notebook rows. */
export function FollowChip({ follow }: { follow: FollowState }) {
  return (
    <span title={`${cadence(follow.schedule)} · ${kindLabel(follow.schedule)}`} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs text-accent">
      {follow.paused ? <Pause size={12} /> : <BellRing size={12} />}
      {follow.paused ? 'Paused' : cadence(follow.schedule, true).replace(' on ', ' · ')}
    </span>
  )
}

/** Home cards for updates that have not been read yet. */
export function NewUpdates({ topics, onOpen }: { topics: { id: string; topic: string }[]; onOpen: (topicId: string, editionId: string) => void }) {
  const { summaries } = useFollows()
  const fresh = topics.flatMap((t) => {
    const latest = summaries[t.id]?.latest
    return latest ? [{ ...t, latest }] : []
  })
  if (!fresh.length) return null
  return (
    <div className="mt-7 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2.5">
      {fresh.map(({ id, topic, latest }) => (
        <button key={id} data-update={latest.id} onClick={() => onOpen(id, latest.id)} className="rounded-xl border border-line bg-panel px-4 py-3.5 text-left hover:border-accent/40">
          <div className="flex items-center gap-1.5 text-xs font-[550] text-accent">
            <BellRing size={13} /> New {latest.kind === 'summary' ? 'summary' : 'papers'} · {fmtShort(latest.at)}
          </div>
          <div className="mt-1.5 line-clamp-2 text-[13.5px] leading-snug font-[550]">{topic}</div>
          <div className="mt-1 text-xs text-dim">
            {latest.kind === 'summary' ? 'What changed' : `${latest.count} new paper${latest.count === 1 ? '' : 's'}`} →
          </div>
        </button>
      ))}
    </div>
  )
}

// ---------- search box repeat control ----------

export type Repeat = 'once' | 'weekly' | 'monthly'

const token = 'inline-flex items-center gap-1 rounded-[7px] border border-line bg-panel py-0.5 pr-1 pl-2 font-[550] text-accent hover:border-accent'
const bare = 'cursor-pointer appearance-none border-0 bg-transparent p-0 font-[550] text-accent outline-none'

function Token({ children }: { children: ReactNode }) {
  return (
    <span className={token}>
      {children}
      <ChevronDown size={13} className="pointer-events-none text-faint" />
    </span>
  )
}

/** "Run once / Weekly / Monthly" beside the research box, with the schedule as a sentence. */
export function RepeatControl({
  repeat,
  schedule,
  onRepeat,
  onSchedule,
  children,
}: {
  repeat: Repeat
  schedule: FollowSchedule
  onRepeat: (r: Repeat) => void
  onSchedule: (s: FollowSchedule) => void
  children?: ReactNode
}) {
  const { provider } = useContext(FollowContext)
  const set = (patch: Partial<FollowSchedule>) => onSchedule({ ...schedule, ...patch })
  const on = repeat !== 'once'
  const first = on ? nextRunAfter({ ...schedule, freq: repeat }, Date.now()) : 0
  const options: [Repeat, string, typeof FileText][] = [
    ['once', 'Run once', FileText],
    ['weekly', 'Weekly', Repeat],
    ['monthly', 'Monthly', CalendarDays],
  ]
  return (
    <>
      <div className="flex items-center gap-2">
        <button
          type="button"
          popoverTarget="repeat-menu"
          aria-haspopup="menu"
          onClick={(e) => {
            const menu = e.currentTarget.popoverTargetElement as HTMLElement | null
            const r = e.currentTarget.getBoundingClientRect()
            if (menu) Object.assign(menu.style, { left: `${r.left}px`, top: `${r.bottom + 6}px` })
          }}
          className={`-ml-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] ${on ? 'bg-accent/10 font-medium text-accent' : 'text-dim hover:bg-raised'}`}
        >
          <Repeat size={14} /> {repeat === 'weekly' ? 'Weekly' : repeat === 'monthly' ? 'Monthly' : 'Run once'} <ChevronDown size={13} />
        </button>
        <div popover="auto" id="repeat-menu" role="menu" className="fixed inset-auto m-0 w-40 rounded-xl border border-line bg-panel p-1.5 text-ink shadow-lg">
          {options.map(([value, title, Icon]) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={repeat === value}
              onClick={(e) => {
                e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()
                onRepeat(value)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-raised aria-checked:bg-sidebar-selected"
            >
              <Icon size={14} /> {title}
              {repeat === value && <Check size={14} className="ml-auto" />}
            </button>
          ))}
        </div>
        {on && <span className="text-xs text-faint">First update {fmtDate(first)}</span>}
        {children}
      </div>
      {on && (
        <div className="mt-2 rounded-xl bg-raised px-3.5 py-3 text-sm leading-[2.3]">
          <span className="text-dim">{repeat === 'monthly' ? 'Every month on' : 'Every'}</span>{' '}
          {repeat === 'monthly' ? (
            <Token>
              <select aria-label="Day of the month" className={bare} value={schedule.mday} onChange={(e) => set({ mday: e.target.value as FollowSchedule['mday'] })}>
                {monthDays.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Token>
          ) : (
            <Token>
              <select aria-label="Day of the week" className={bare} value={schedule.day} onChange={(e) => set({ day: Number(e.target.value) })}>
                {DAY_NAMES.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </Token>
          )}{' '}
          <span className="text-dim">at</span>{' '}
          <span className={token + ' pr-2'}>
            <input type="time" aria-label="Time" required className={bare} value={schedule.time} onChange={(e) => e.target.value && set({ time: e.target.value })} />
          </span>
          <span className="text-dim">,</span>{' '}
          <Token>
            <select aria-label="What to send" className={bare} value={schedule.kind} onChange={(e) => set({ kind: e.target.value as FollowSchedule['kind'] })}>
              <option value="updates">find new papers</option>
              <option value="summary">summarize what changed</option>
            </select>
          </Token>{' '}
          <span className="text-dim">and</span>{' '}
          <Token>
            <select aria-label="Delivery" className={bare} value={schedule.notify ? 'notify' : 'app'} onChange={(e) => set({ notify: e.target.value === 'notify' })}>
              <option value="app">show it in Knowiz</option>
              <option value="notify">notify me</option>
            </select>
          </Token>
          <span className="text-dim">.</span>
          <p className="mt-1 text-xs leading-relaxed text-faint">{providerNote(provider)}</p>
        </div>
      )}
    </>
  )
}
