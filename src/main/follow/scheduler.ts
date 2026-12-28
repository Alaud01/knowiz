import { dueAt, nextRunAfter, type FollowOverview, type FollowSchedule, type FollowState, type UpdateEdition, type UpdateSummary, type UpdateTrigger } from '../../shared/follow'
import type { FollowStore } from './store'

// Runs followed topics' updates in the main process, independent of any window.
//  - Each follow has one scheduled time (nextRunAt). Runs missed while Knowiz was closed or the
//    computer slept catch up once, then the schedule moves on from now: never a burst of updates.
//  - A failed scheduled run retries after 15 min, 1 h and 4 h, then waits for the next slot.
//  - Offline, nothing starts and nothing counts as a failure; the scheduler checks again shortly.
//  - One run per topic at a time, and at most `maxConcurrent` overall.

export type ResearchOutcome = Pick<UpdateEdition, 'papers' | 'summary' | 'suggestions' | 'searched' | 'notes' | 'analyzedWith'>

export interface ResearchJob {
  follow: FollowState
  edition: UpdateEdition
  /** The user asked for this run (Run now) rather than the schedule. */
  attended: boolean
  signal: AbortSignal
}

export interface SchedulerDeps {
  store: FollowStore
  research: (job: ResearchJob) => Promise<ResearchOutcome>
  now?: () => number
  isOnline?: () => boolean
  /** A follow or its updates changed. */
  changed?: (topicId: string) => void
  /** A finished update is ready for the user. */
  delivered?: (follow: FollowState, edition: UpdateEdition) => void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  maxConcurrent?: number
  newId?: () => string
}

export const RETRY_DELAYS = [15 * 60_000, 60 * 60_000, 4 * 60 * 60_000]
export const OFFLINE_RECHECK = 5 * 60_000
// Wake at least hourly so a changed clock, time zone or missed timer never strands a run.
const MAX_SLEEP = 60 * 60_000

const STOPPED = 'stopped'
const QUIT = 'quit'

export class Scheduler {
  private readonly store: FollowStore
  private readonly now: () => number
  private readonly inflight = new Map<string, { controller: AbortController; editionId: string; done: Promise<void> }>()
  private timer: unknown = null
  private running = false
  private offline = false

  constructor(private readonly deps: SchedulerDeps) {
    this.store = deps.store
    this.now = deps.now ?? Date.now
  }

  /** Recover from a previous session and run anything that came due while Knowiz was closed. */
  start() {
    if (this.running) return
    this.running = true
    // Updates cut off by a quit or crash left a "running" record. Drop it: the follow's
    // schedule was never advanced, so the update simply runs again as a catch-up.
    for (const topicId of this.store.topicsWithEditions()) {
      for (const id of this.store.digest(topicId).interrupted) this.store.removeEdition(topicId, id)
    }
    this.tick()
  }

  /** Stop scheduling and cancel active updates (on quit). */
  stop() {
    this.running = false
    this.clear()
    for (const run of this.inflight.values()) run.controller.abort(QUIT)
  }

  get active() {
    return this.inflight.size
  }

  /** Wait for active updates to settle (tests and quit). */
  async settled() {
    while (this.inflight.size) await Promise.all([...this.inflight.values()].map((r) => r.done))
  }

  overview(): FollowOverview {
    const follows = this.store.follows()
    const summaries: Record<string, UpdateSummary> = {}
    for (const topicId of new Set([...Object.keys(follows), ...this.store.topicsWithEditions()])) {
      const { interrupted: _, ...summary } = this.store.digest(topicId)
      summaries[topicId] = { ...summary, running: this.inflight.has(topicId) }
    }
    return { follows, summaries }
  }

  /** Follow a topic, or change the schedule of one already followed. */
  set(topicId: string, topic: string, schedule: FollowSchedule, since: number): FollowState {
    const now = this.now()
    const existing = this.store.get(topicId)
    const follow: FollowState = existing
      ? { ...existing, topic, schedule, nextRunAt: nextRunAfter(schedule, now), failures: 0, retryAt: null, lastError: null }
      : {
          topicId,
          topic,
          schedule,
          paused: false,
          createdAt: now,
          nextRunAt: nextRunAfter(schedule, now),
          since: Math.min(since, now),
          lastRunAt: null,
          lastSuccessAt: null,
          failures: 0,
          lastError: null,
          retryAt: null,
        }
    this.store.put(follow)
    this.changed(topicId)
    this.tick()
    return follow
  }

  pause(topicId: string, paused: boolean): FollowState {
    const now = this.now()
    const follow = this.store.update(topicId, (f) =>
      // Resuming starts from the next slot instead of catching up on the paused weeks at once.
      paused ? { ...f, paused: true, retryAt: null } : { ...f, paused: false, retryAt: null, failures: 0, nextRunAt: nextRunAfter(f.schedule, now) },
    )
    if (!follow) throw new Error('This topic is not followed.')
    this.changed(topicId)
    this.tick()
    return follow
  }

  /** Stop following; past updates stay readable. */
  unfollow(topicId: string) {
    this.inflight.get(topicId)?.controller.abort(STOPPED)
    this.store.remove(topicId)
    this.changed(topicId)
  }

  /** The topic was deleted: drop its follow and its updates. */
  forget(topicId: string) {
    this.inflight.get(topicId)?.controller.abort(STOPPED)
    this.store.remove(topicId)
    this.store.removeEditions(topicId)
    this.changed(topicId)
  }

  migrate(fromIds: string[], toId: string) {
    const moving = fromIds.filter((id) => id !== toId && (this.store.get(id) || this.store.editions(id).length))
    if (!moving.length) return
    for (const id of moving) {
      const run = this.inflight.get(id)
      if (run) {
        run.controller.abort(STOPPED)
        this.store.removeEdition(id, run.editionId)
      }
    }
    this.store.migrate(moving, toId)
    for (const id of [...moving, toId]) this.changed(id)
    this.tick()
  }

  /** Run an update now. Joins the active run for this topic if there is one. */
  runNow(topicId: string): string {
    const active = this.inflight.get(topicId)
    if (active) return active.editionId
    const follow = this.store.get(topicId)
    if (!follow) throw new Error('Follow this topic first.')
    if (this.inflight.size >= (this.deps.maxConcurrent ?? 2)) throw new Error('Other updates are running. Try again when one finishes.')
    return this.launch(follow, 'manual')
  }

  /** Start every run that is due, then sleep until the next one. */
  tick() {
    if (!this.running) return
    this.clear()
    const now = this.now()
    const follows = Object.values(this.store.follows())
    const due = follows
      .filter((f) => !this.inflight.has(f.topicId) && (dueAt(f) ?? Infinity) <= now)
      .sort((a, b) => dueAt(a)! - dueAt(b)!)
    this.offline = due.length > 0 && this.deps.isOnline?.() === false
    if (!this.offline) {
      for (const f of due) {
        if (this.inflight.size >= (this.deps.maxConcurrent ?? 2)) break
        const trigger: UpdateTrigger = f.retryAt !== null ? 'retry' : now - f.nextRunAt > 5 * 60_000 ? 'catch-up' : 'scheduled'
        this.launch(f, trigger)
      }
    }
    const pending = follows.filter((f) => !this.inflight.has(f.topicId)).map(dueAt).filter((t): t is number => t !== null)
    let wake = pending.length ? Math.min(...pending) - now : MAX_SLEEP
    // Runs still waiting for a free slot are started when an active run settles.
    if (this.offline) wake = OFFLINE_RECHECK
    this.timer = (this.deps.setTimer ?? setTimeout)(() => this.tick(), Math.max(1000, Math.min(wake, MAX_SLEEP)))
  }

  private clear() {
    if (this.timer !== null) (this.deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer)
    this.timer = null
  }

  private changed(topicId: string) {
    this.deps.changed?.(topicId)
  }

  private launch(follow: FollowState, trigger: UpdateTrigger): string {
    const now = this.now()
    const edition: UpdateEdition = {
      id: this.deps.newId?.() ?? crypto.randomUUID(),
      topicId: follow.topicId,
      kind: follow.schedule.kind,
      trigger,
      status: 'running',
      startedAt: now,
      finishedAt: null,
      windowStart: follow.since,
      windowEnd: now,
      searched: 0,
      papers: [],
      summary: [],
      suggestions: [],
      analyzedWith: '',
      notes: [],
      unread: false,
      error: null,
    }
    this.store.addEdition(edition)
    this.store.update(follow.topicId, (f) => ({ ...f, lastRunAt: now }))
    const controller = new AbortController()
    const done = this.execute(follow, edition, controller).finally(() => {
      if (this.inflight.get(follow.topicId)?.controller === controller) this.inflight.delete(follow.topicId)
      this.changed(follow.topicId)
      this.tick()
    })
    this.inflight.set(follow.topicId, { controller, editionId: edition.id, done })
    this.changed(follow.topicId)
    return edition.id
  }

  private async execute(follow: FollowState, edition: UpdateEdition, controller: AbortController) {
    const { signal } = controller
    const topicId = follow.topicId
    const attended = edition.trigger === 'manual'
    try {
      const outcome = await this.deps.research({ follow, edition, attended, signal })
      signal.throwIfAborted()
      const now = this.now()
      const finished = this.store.updateEdition(topicId, edition.id, (e) => ({
        ...e,
        ...outcome,
        status: 'done',
        finishedAt: now,
        unread: outcome.papers.length > 0,
        error: null,
      }))
      const current = this.store.update(topicId, (f) => ({
        ...f,
        // Only advance the window this edition actually covered (the follow may have been edited meanwhile).
        since: Math.max(f.since, edition.windowEnd),
        lastSuccessAt: now,
        lastError: null,
        failures: 0,
        retryAt: null,
        nextRunAt: attended && f.nextRunAt > now ? f.nextRunAt : nextRunAfter(f.schedule, now),
      }))
      // A failed desktop notification must never retry a completed, potentially billable search.
      if (finished && current) {
        try {
          this.deps.delivered?.(current, finished)
        } catch {
          console.warn('Could not show the update notification.')
        }
      }
    } catch (err) {
      if (signal.aborted && signal.reason === QUIT) {
        // Not a failure: the schedule was never advanced, so the update reruns at the next launch.
        this.store.removeEdition(topicId, edition.id)
        return
      }
      const now = this.now()
      const message = signal.aborted ? 'Cancelled' : err instanceof Error ? err.message : String(err)
      this.store.updateEdition(topicId, edition.id, (e) => ({ ...e, status: 'failed', finishedAt: now, error: message }))
      if (signal.aborted) return
      this.store.update(topicId, (f) => {
        if (attended) return { ...f, lastError: message }
        const failures = f.failures + 1
        const delay = RETRY_DELAYS[failures - 1]
        return delay
          ? { ...f, failures, lastError: message, retryAt: now + delay }
          : // Out of retries: wait for the next regular slot (which gets fresh retries) and keep the error visible.
            { ...f, failures: 0, lastError: message, retryAt: null, nextRunAt: nextRunAfter(f.schedule, now) }
      })
    }
  }
}
