import { useEffect, useState, useSyncExternalStore } from 'react'
import type { FollowOverview, UpdateEdition } from '@shared/follow'
import { api } from './api'

// The main process owns follows and runs their updates. The renderer mirrors a small overview
// and reloads it whenever the main process reports a change.

let overview: FollowOverview = { follows: {}, summaries: {} }
const listeners = new Set<() => void>()
const editionListeners = new Map<string, Set<() => void>>()
let started = false
let request = 0

export function refreshFollows() {
  const mine = ++request
  return api.follows
    .overview()
    .then((next) => {
      if (mine !== request) return
      overview = next
      listeners.forEach((l) => l())
    })
    .catch(() => {})
}

function ensureStarted() {
  if (started) return
  started = true
  api.follows.onChanged((topicId) => {
    void refreshFollows()
    editionListeners.get(topicId)?.forEach((l) => l())
  })
  void refreshFollows()
}

function subscribe(listener: () => void) {
  ensureStarted()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useFollows() {
  return useSyncExternalStore(subscribe, () => overview)
}

/** A topic's past updates, newest first, kept current while mounted. */
export function useEditions(topicId: string) {
  const [editions, setEditions] = useState<UpdateEdition[] | null>(null)
  useEffect(() => {
    let live = true
    let mine = 0
    const load = () => {
      const n = ++mine
      api.follows
        .editions(topicId)
        .then((list) => live && n === mine && setEditions(list))
        .catch(() => live && setEditions([]))
    }
    load()
    const set = editionListeners.get(topicId) ?? new Set()
    set.add(load)
    editionListeners.set(topicId, set)
    ensureStarted()
    return () => {
      live = false
      set.delete(load)
    }
  }, [topicId])
  return editions
}

export const message = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const day = (ms: number, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(ms).toLocaleDateString(undefined, opts)
export const fmtDate = (ms: number) => day(ms)
export const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
export const fmtShort = (ms: number) => day(ms, { month: 'short', day: 'numeric' })

/** "today", "tomorrow", "in 3 days"… */
export function relativeDay(ms: number, now = Date.now()) {
  const n = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n < 7) return `in ${n} days`
  if (n < 14) return 'next week'
  return `in ${Math.round(n / 7)} weeks`
}

/** "Dec 7 – 14", "Nov 28 – Dec 5" or "November 2026" for a month-long window. */
export function windowLabel(e: Pick<UpdateEdition, 'windowStart' | 'windowEnd' | 'trigger'>) {
  if (e.trigger === 'manual') return `${fmtShort(e.windowEnd)} (manual)`
  const start = new Date(e.windowStart)
  const end = new Date(e.windowEnd)
  if (e.windowEnd - e.windowStart > 25 * 864e5) {
    const mid = new Date(e.windowEnd - 864e5)
    return mid.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  }
  if (start.toDateString() === end.toDateString()) return fmtShort(e.windowEnd)
  return start.getMonth() === end.getMonth()
    ? `${fmtShort(e.windowStart)} – ${end.getDate()}`
    : `${fmtShort(e.windowStart)} – ${fmtShort(e.windowEnd)}`
}

export function whenLabel(ms: number, now = Date.now()) {
  const d = new Date(ms).setHours(0, 0, 0, 0)
  const today = new Date(now).setHours(0, 0, 0, 0)
  if (d === today) return `Today, ${fmtTime(ms)}`
  if (today - d === 864e5) return `Yesterday, ${fmtTime(ms)}`
  return fmtShort(ms)
}
