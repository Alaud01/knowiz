import { app, net, Notification, powerMonitor, shell } from 'electron'
import { z } from 'zod'
import { paperKeys, type FollowState, type UpdateEdition } from '../../shared/follow'
import type { BriefResult, MatrixResult, ResearchCorpus, Settings, TopicDocument } from '../../shared/types'
import { handle, V } from '../security'
import { getSettings, loadRun } from '../store'
import { extractInsights, makeBrain } from '../pipelines/common'
import { DemoBrain } from '../llm/demo'
import type { Brain } from '../llm/brain'
import { searchAll } from '../sources'
import { researchUpdate } from './research'
import { Scheduler, type ResearchJob } from './scheduler'
import { FollowStore, scheduleSchema } from './store'

const LOCAL_TOOLS: Partial<Record<Settings['provider'], string>> = { 'claude-code': 'Claude Code', codex: 'Codex', chatgpt: 'ChatGPT' }

/**
 * Pick the brain for an update. Scheduled runs never launch the user's local agent CLIs on their
 * own: those use the CLI's personal sign-in and may act with its configuration. They rank papers
 * locally instead, and Run now uses the selected tool. API-key providers run as configured.
 */
export async function brainFor(settings: Settings, attended: boolean, make: (s: Settings) => Promise<Brain> = makeBrain): Promise<{ brain: Brain; note?: string }> {
  const tool = LOCAL_TOOLS[settings.provider]
  if (!attended && tool) return { brain: new DemoBrain(), note: `Ranked locally. Scheduled updates never start ${tool} unattended. Choose Run now to analyze with ${tool}.` }
  try {
    return { brain: await make(settings) }
  } catch (err) {
    if (attended) throw err
    return { brain: new DemoBrain(), note: `Ranked locally: ${(err as Error).message}` }
  }
}

/** Gather what an update needs from the saved topic and run it. */
export async function runResearch(job: ResearchJob, store: FollowStore) {
  const file = loadRun(job.follow.topicId) as { meta: { prototype: string }; result: TopicDocument | (BriefResult | MatrixResult) } | null
  const corpus = file?.result.corpus as ResearchCorpus | undefined
  if (!file || !corpus || !Array.isArray(corpus.papers)) throw new Error('This topic is no longer saved. Open it once, then try again.')
  const views = 'views' in file.result ? file.result.views : { [file.meta.prototype]: file.result }
  const settings = getSettings()
  const { brain, note } = await brainFor(settings, job.attended)
  const seen = new Set<string>()
  for (const p of corpus.papers) paperKeys(p).forEach((k) => seen.add(k))
  for (const e of store.editions(job.follow.topicId)) for (const p of e.papers) paperKeys(p.paper).forEach((k) => seen.add(k))
  const ctx = { runId: job.edition.id, settings, brain, signal: job.signal, emit: () => {} }
  const outcome = await researchUpdate({
    topic: corpus.topic || job.follow.topic,
    corpus,
    brief: views.brief as BriefResult | undefined,
    matrix: views.matrix as MatrixResult | undefined,
    seen,
    since: job.edition.windowStart,
    kind: job.edition.kind,
    settings,
    brain,
    signal: job.signal,
    search: searchAll,
    extract: (papers, topic, signal) => extractInsights({ ...ctx, signal }, papers, topic),
  })
  return note ? { ...outcome, notes: [note, ...outcome.notes] } : outcome
}

const fmt = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

/** Plain-text draft of an update for the user's mail app. */
export function emailDraft(follow: Pick<FollowState, 'topic' | 'schedule'> | undefined, edition: UpdateEdition, topic: string) {
  const n = edition.papers.length
  const subject = `Knowiz update: ${topic.slice(0, 80)} (${n} new paper${n === 1 ? '' : 's'})`
  const lines = [topic, `Papers published since ${fmt(edition.windowStart)} · checked ${fmt(edition.finishedAt ?? edition.startedAt)}`, '']
  if (edition.summary.length) lines.push(...edition.summary.map((p) => p.replace(/\*\*/g, '')), '')
  for (const p of edition.papers) {
    const authors = p.paper.authors.slice(0, 3).map((a) => a.name).join(', ') + (p.paper.authors.length > 3 ? ' et al.' : '')
    lines.push(`${p.key}. ${p.paper.title} (${p.paper.year ?? 'n.d.'}). ${authors}${p.paper.venue ? `. ${p.paper.venue}` : ''}`)
    if (p.why) lines.push(`   ${p.why}`)
    const link = p.paper.doi ? `https://doi.org/${p.paper.doi}` : p.paper.url
    if (link && /^https?:\/\//i.test(link)) lines.push(`   ${link}`)
  }
  for (const s of edition.suggestions.filter((s) => s.status === 'open')) lines.push('', `Suggested change: ${s.text}`)
  lines.push('', 'Drafted by Knowiz. Check papers before relying on them.')
  let body = lines.join('\n')
  if (body.length > 6000) body = body.slice(0, 6000) + '\n… (shortened; open Knowiz for the full update)'
  const to = follow?.schedule.email ?? ''
  return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

type Target = { topicId: string; editionId: string }

export function startFollows(opts: {
  send: (channel: string, payload: unknown) => void
  showWindow: () => void
  pageReady: () => boolean
}) {
  const store = new FollowStore(app.getPath('userData'))
  const notifications = new Set<Notification>() // keep a reference so click handlers survive GC
  let pendingOpen: Target | null = null

  const deliver = (follow: FollowState, edition: UpdateEdition) => {
    if (edition.trigger === 'manual' || !follow.schedule.notify || !edition.papers.length || !Notification.isSupported()) return
    const n = edition.papers.length
    const changes = edition.papers.filter((p) => p.challenges).length
    const note = new Notification({
      title: follow.topic.slice(0, 100),
      body: `${edition.kind === 'summary' ? 'Summary ready: ' : ''}${n} new paper${n === 1 ? '' : 's'}${changes ? ` · ${changes} may change your Brief` : ''}`,
    })
    const release = () => notifications.delete(note)
    note.on('click', () => {
      release()
      pendingOpen = { topicId: edition.topicId, editionId: edition.id }
      const ready = opts.pageReady()
      opts.showWindow()
      if (ready) {
        opts.send('follow:open', pendingOpen)
        pendingOpen = null
      }
    })
    note.on('close', release)
    notifications.add(note)
    note.show()
  }

  const scheduler = new Scheduler({
    store,
    research: (job) => runResearch(job, store),
    isOnline: () => net.isOnline(),
    changed: (topicId) => opts.send('follow:changed', topicId),
    delivered: deliver,
  })

  const id = V.id
  handle('follow:overview', () => scheduler.overview())
  handle('follow:set', (topicId: unknown, topic: unknown, schedule: unknown, since: unknown) => {
    const t = id.parse(topicId)
    if (!loadRun(t)?.result.corpus) throw new Error('Wait for the initial paper search to finish and save before following this topic.')
    return scheduler.set(t, V.topic.parse(topic), scheduleSchema.parse(schedule), z.number().finite().parse(since))
  })
  handle('follow:pause', (topicId: unknown, paused: unknown) => scheduler.pause(id.parse(topicId), z.boolean().parse(paused)))
  handle('follow:stop', (topicId: unknown) => scheduler.unfollow(id.parse(topicId)))
  handle('follow:runNow', (topicId: unknown) => scheduler.runNow(id.parse(topicId)))
  handle('follow:editions', (topicId: unknown) => store.editions(id.parse(topicId)))
  handle('follow:markRead', (topicId: unknown, editionId: unknown) => {
    const t = id.parse(topicId)
    const e = store.editions(t).find((x) => x.id === id.parse(editionId))
    if (e?.unread) {
      store.updateEdition(t, e.id, (x) => ({ ...x, unread: false }))
      opts.send('follow:changed', t)
    }
  })
  handle('follow:markAdded', (topicId: unknown, editionId: unknown, keys: unknown) => {
    const t = id.parse(topicId)
    const added = new Set(z.array(z.string().regex(/^N\d{1,3}$/)).max(100).parse(keys))
    const now = Date.now()
    store.updateEdition(t, id.parse(editionId), (e) => ({ ...e, papers: e.papers.map((p) => (added.has(p.key) && !p.added ? { ...p, added: now } : p)) }))
    opts.send('follow:changed', t)
  })
  handle('follow:suggestion', (topicId: unknown, editionId: unknown, suggestionId: unknown, status: unknown) => {
    const t = id.parse(topicId)
    const sid = z.string().max(16).parse(suggestionId)
    const next = z.enum(['open', 'applied', 'dismissed']).parse(status)
    store.updateEdition(t, id.parse(editionId), (e) => ({ ...e, suggestions: e.suggestions.map((s) => (s.id === sid ? { ...s, status: next } : s)) }))
    opts.send('follow:changed', t)
  })
  handle('follow:email', (topicId: unknown, editionId: unknown) => {
    const t = id.parse(topicId)
    const edition = store.editions(t).find((e) => e.id === id.parse(editionId))
    if (!edition || edition.status !== 'done') throw new Error('This update is not ready.')
    const follow = store.get(t)
    return shell.openExternal(emailDraft(follow, edition, follow?.topic ?? loadRun(t)?.result.corpus.topic ?? 'Followed topic'))
  })
  handle('follow:takeOpen', () => {
    const target = pendingOpen
    pendingOpen = null
    return target
  })

  // A second copy of Knowiz must not run the same schedule twice.
  if (app.hasSingleInstanceLock()) {
    scheduler.start()
    powerMonitor.on('resume', () => scheduler.tick())
  }
  return scheduler
}
