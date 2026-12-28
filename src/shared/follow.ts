// Followed topics: a saved topic whose paper search reruns on a weekly or monthly schedule.
// Shared by the main-process scheduler, the preload bridge and the renderer.
import type { Paper, PaperInsight } from './types'

/** "updates" lists each new paper with why it matters; "summary" writes a cited summary of what changed. */
export type FollowKind = 'updates' | 'summary'
export type FollowFrequency = 'weekly' | 'monthly'
export type MonthDay = '1' | '15' | 'last'

export interface FollowSchedule {
  kind: FollowKind
  freq: FollowFrequency
  day: number // weekly: 0 = Sunday … 6 = Saturday
  mday: MonthDay // monthly
  time: string // local "HH:MM"
  notify: boolean // native notification when an update finds papers (opt-in)
  email: string // '' = off. Knowiz has no mail server: this only pre-fills email drafts the user sends.
}

/** What Settings can preset. An email address is always entered per topic. */
export type FollowDefaults = Omit<FollowSchedule, 'email'>

export interface FollowState {
  topicId: string
  topic: string
  schedule: FollowSchedule
  paused: boolean
  createdAt: number
  /** The next scheduled run (epoch ms). Missed runs catch up once when Knowiz is next open. */
  nextRunAt: number
  /** Papers published from here on count as new. Advances after each successful update. */
  since: number
  lastRunAt: number | null
  lastSuccessAt: number | null
  /** Consecutive failed scheduled attempts. Reset by a success or an edit. */
  failures: number
  lastError: string | null
  /** An automatic retry after a failure; takes precedence over nextRunAt. */
  retryAt: number | null
}

export type UpdateTrigger = 'scheduled' | 'catch-up' | 'retry' | 'manual'

export interface UpdatePaper {
  key: string // "N1"
  paper: Paper
  insight?: PaperInsight
  relevance: number // 0..1 match against the topic's searches and concepts
  why: string // one line on why it matters for this topic
  tag: string // short label, e.g. "New method", "Challenges a takeaway"
  challenges: boolean // may contradict or change the saved Brief or Matrix
  added?: number // when the user added it to the topic
}

export interface UpdateSuggestion {
  id: string
  target: 'brief' | 'matrix'
  text: string
  paperKeys: string[]
  status: 'open' | 'applied' | 'dismissed'
}

export interface UpdateEdition {
  id: string
  topicId: string
  kind: FollowKind
  trigger: UpdateTrigger
  status: 'running' | 'done' | 'failed'
  startedAt: number
  finishedAt: number | null
  windowStart: number // papers published since (before the indexing look-back)
  windowEnd: number
  searched: number // candidates returned by the literature sources
  papers: UpdatePaper[]
  summary: string[] // paragraphs citing papers as [N1]
  suggestions: UpdateSuggestion[]
  analyzedWith: string
  notes: string[]
  unread: boolean
  error: string | null
}

export interface UpdateSummary {
  unread: number // unread editions with new papers
  newPapers: number // papers across unread editions
  latest: { id: string; kind: FollowKind; at: number; count: number } | null // newest unread edition
  running: boolean
  editions: number
}

export interface FollowOverview {
  follows: Record<string, FollowState>
  summaries: Record<string, UpdateSummary>
}

export interface FollowApi {
  overview(): Promise<FollowOverview>
  /** Start following a topic or change its schedule. `since` defaults to when the topic was researched. */
  set(topicId: string, topic: string, schedule: FollowSchedule, since: number): Promise<FollowState>
  pause(topicId: string, paused: boolean): Promise<FollowState>
  /** Stop following. Past updates are kept. */
  stop(topicId: string): Promise<void>
  /** Run an update now with the selected provider. Resolves with the edition id. */
  runNow(topicId: string): Promise<string>
  editions(topicId: string): Promise<UpdateEdition[]>
  markRead(topicId: string, editionId: string): Promise<void>
  markAdded(topicId: string, editionId: string, keys: string[]): Promise<void>
  setSuggestion(topicId: string, editionId: string, suggestionId: string, status: UpdateSuggestion['status']): Promise<void>
  /** Open a draft of this update in the user's mail app. Nothing is sent automatically. */
  emailDraft(topicId: string, editionId: string): Promise<void>
  /** A notification asked to open an update before the page was ready. */
  takeOpen(): Promise<{ topicId: string; editionId: string } | null>
  onChanged(cb: (topicId: string) => void): () => void
  onOpen(cb: (target: { topicId: string; editionId: string }) => void): () => void
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export const FOLLOW_DEFAULTS: FollowDefaults = { kind: 'updates', freq: 'weekly', day: 1, mday: '1', time: '09:00', notify: false }

export function defaultSchedule(defaults: FollowDefaults = FOLLOW_DEFAULTS): FollowSchedule {
  return { ...defaults, email: '' }
}

function clock(time: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time)
  const h = m ? Math.min(23, Number(m[1])) : 9
  return [h, m ? Math.min(59, Number(m[2])) : 0]
}

/** The first scheduled time strictly after `after`, in the computer's local time zone. */
export function nextRunAfter(s: Pick<FollowSchedule, 'freq' | 'day' | 'mday' | 'time'>, after: number): number {
  const [h, m] = clock(s.time)
  const base = new Date(after)
  if (s.freq === 'weekly') {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m)
    d.setDate(d.getDate() + ((((s.day - d.getDay()) % 7) + 7) % 7))
    // setDate keeps the local wall-clock time across daylight-saving changes.
    while (d.getTime() <= after) d.setDate(d.getDate() + 7)
    return d.getTime()
  }
  const pick = (month: number) =>
    s.mday === 'last' ? new Date(base.getFullYear(), month + 1, 0, h, m) : new Date(base.getFullYear(), month, Number(s.mday), h, m)
  let month = base.getMonth()
  let d = pick(month)
  while (d.getTime() <= after) d = pick(++month)
  return d.getTime()
}

/** When the scheduler should next act on a follow, or null while paused. */
export function dueAt(f: FollowState): number | null {
  if (f.paused) return null
  return f.retryAt ?? f.nextRunAt
}

export function cadence(s: Pick<FollowSchedule, 'freq' | 'day' | 'mday'>, short = false): string {
  if (s.freq === 'weekly') return `Weekly on ${short ? DAY_NAMES[s.day].slice(0, 3) : DAY_NAMES[s.day]}`
  return `Monthly on the ${s.mday === 'last' ? 'last day' : s.mday === '1' ? '1st' : '15th'}`
}

/** Identifiers used to recognise the same paper across searches and sources. */
export function paperKeys(p: Pick<Paper, 'id' | 'doi' | 'title'>): string[] {
  const keys = [`id:${p.id}`]
  if (p.doi) keys.push(`doi:${p.doi.toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}`)
  const title = p.title.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  if (title.length > 12) keys.push(`title:${title}`)
  return keys
}
