import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadModule, tempDir } from './test-support.mjs'

const { nextRunAfter, cadence, paperKeys } = loadModule('../shared/follow.ts')
const { FollowStore } = loadModule('follow/store.ts')
const { Scheduler, RETRY_DELAYS, OFFLINE_RECHECK } = loadModule('follow/scheduler.ts')
const { researchUpdate, LOOKBACK, MIN_RELEVANCE } = loadModule('follow/research.ts')
const { DemoBrain } = loadModule('llm/demo.ts')

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const at = (...args) => new Date(...args).getTime()
const weekly = (over = {}) => ({ kind: 'updates', freq: 'weekly', day: 1, mday: '1', time: '09:00', notify: false, email: '', ...over })

test('weekly runs land on the chosen weekday and time, strictly after now', () => {
  const monday9 = weekly()
  assert.equal(cadence(monday9), 'Weekly on Monday')
  assert.equal(cadence(monday9, true), 'Weekly on Mon')
  assert.equal(nextRunAfter(monday9, at(2026, 11, 14, 10, 30)), at(2026, 11, 21, 9, 0))
  assert.equal(nextRunAfter(monday9, at(2026, 11, 14, 8, 0)), at(2026, 11, 14, 9, 0))
  assert.equal(nextRunAfter(monday9, at(2026, 11, 14, 9, 0)), at(2026, 11, 21, 9, 0))
  assert.equal(nextRunAfter({ ...monday9, day: 1, time: '16:45' }, at(2026, 11, 19, 12)), at(2026, 11, 21, 16, 45))
})

test('monthly runs handle the 1st, 15th and last day across months and years', () => {
  const s = (mday) => ({ freq: 'monthly', day: 1, mday, time: '08:00' })
  assert.equal(cadence(s('last')), 'Monthly on the last day')
  assert.equal(nextRunAfter(s('1'), at(2026, 11, 14)), at(2027, 0, 1, 8))
  assert.equal(nextRunAfter(s('15'), at(2026, 11, 14)), at(2026, 11, 15, 8))
  assert.equal(nextRunAfter(s('last'), at(2026, 11, 14)), at(2026, 11, 31, 8))
  assert.equal(nextRunAfter(s('last'), at(2026, 11, 31, 9)), at(2027, 0, 31, 8))
  assert.equal(nextRunAfter(s('last'), at(2027, 1, 2)), at(2027, 1, 28, 8))
  assert.equal(nextRunAfter(s('last'), at(2028, 1, 2)), at(2028, 1, 29, 8))
})

test('weekly runs keep the local wall-clock time across daylight-saving changes', () => {
  const previous = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    const next = new Date(nextRunAfter(weekly(), at(2026, 2, 3, 10)))
    assert.equal(next.getHours(), 9)
    assert.equal(next.getDate(), 9)
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('the store writes atomically, drops damaged entries and caps history', (t) => {
  const dir = tempDir(t)
  const store = new FollowStore(dir)
  const f = { topicId: 't1', topic: 'Topic', schedule: weekly(), paused: false, createdAt: 1, nextRunAt: 2, since: 0, lastRunAt: null, lastSuccessAt: null, failures: 0, lastError: null, retryAt: null }
  store.put(f)
  const raw = JSON.parse(readFileSync(join(dir, 'follows.json'), 'utf8'))
  raw.follows.bad = { ...f, topicId: 'bad', schedule: { ...f.schedule, time: '25:00' } }
  raw.follows['../x'] = { ...f, topicId: '../x' }
  writeFileSync(join(dir, 'follows.json'), JSON.stringify(raw))
  assert.deepEqual(Object.keys(store.follows()), ['t1'])
  writeFileSync(join(dir, 'follows.json'), '{not json')
  assert.deepEqual(store.follows(), {})
  store.put(f)

  for (let i = 0; i < 65; i++) store.addEdition({ id: `e${i}`, topicId: 't1', papers: [], startedAt: i, status: 'done' })
  const list = store.editions('t1')
  assert.equal(list.length, 60)
  assert.equal(list[0].id, 'e64')
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.tmp')), [])
  assert.deepEqual(readdirSync(join(dir, 'updates')).filter((n) => n.endsWith('.tmp')), [])
})

test('migrating a legacy topic carries its follow and history to the new id', (t) => {
  const store = new FollowStore(tempDir(t))
  const f = { topicId: 'old', topic: 'Topic', schedule: weekly(), paused: false, createdAt: 1, nextRunAt: 2, since: 0, lastRunAt: null, lastSuccessAt: null, failures: 0, lastError: null, retryAt: null }
  store.put(f)
  store.addEdition({ id: 'a', topicId: 'old', papers: [], startedAt: 1 })
  store.addEdition({ id: 'b', topicId: 'new', papers: [], startedAt: 2 })
  store.migrate(['old'], 'new')
  assert.equal(store.get('old'), undefined)
  assert.equal(store.get('new').topicId, 'new')
  assert.deepEqual(store.editions('new').map((e) => [e.id, e.topicId]), [['b', 'new'], ['a', 'new']])
  assert.deepEqual(store.editions('old'), [])
})

function harness(t, options = {}) {
  const store = new FollowStore(tempDir(t))
  const clock = { now: options.now ?? at(2026, 11, 14, 10, 30) }
  const timers = []
  const jobs = []
  const delivered = []
  const changed = []
  let online = true
  let id = 0
  const deps = {
    store,
    now: () => clock.now,
    isOnline: () => online,
    research: (job) =>
      new Promise((resolve, reject) => {
        const entry = { job, resolve, reject }
        jobs.push(entry)
        job.signal.addEventListener('abort', () => reject(new Error('aborted')))
      }),
    changed: (topicId) => changed.push(topicId),
    delivered: (f, e) => delivered.push([f, e]),
    setTimer: (fn, ms) => {
      const handle = { fn, ms, at: clock.now + ms }
      timers.push(handle)
      return handle
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h)
      if (i >= 0) timers.splice(i, 1)
    },
    newId: () => `ed${++id}`,
    ...options.deps,
  }
  const scheduler = new Scheduler(deps)
  t.after(() => scheduler.stop())
  const outcome = (n = 1) => ({
    papers: Array.from({ length: n }, (_, i) => ({ key: `N${i + 1}`, paper: { id: `W${i}`, title: `Paper ${i}` }, relevance: 0.5, why: '', tag: 'New', challenges: false })),
    summary: [],
    suggestions: [],
    searched: 10,
    notes: [],
    analyzedWith: 'Demo',
  })
  return {
    store,
    clock,
    timers,
    jobs,
    delivered,
    changed,
    scheduler,
    outcome,
    setOnline: (v) => (online = v),
    advance(ms) {
      clock.now += ms
      const due = timers.filter((h) => h.at <= clock.now)
      for (const h of due) {
        timers.splice(timers.indexOf(h), 1)
        h.fn()
      }
    },
  }
}

test('a follow runs at its scheduled time, then moves to the next slot', async (t) => {
  const h = harness(t)
  const f = h.scheduler.set('t1', 'Topic', weekly(), at(2026, 11, 1))
  assert.equal(f.nextRunAt, at(2026, 11, 21, 9))
  assert.equal(f.since, at(2026, 11, 1))
  h.scheduler.start()
  assert.equal(h.jobs.length, 0)
  assert.equal(h.timers.length, 1)
  assert.equal(h.timers[0].ms, HOUR)

  h.advance(at(2026, 11, 21, 9) - h.clock.now)
  assert.equal(h.jobs.length, 1)
  const { job } = h.jobs[0]
  assert.equal(job.attended, false)
  assert.equal(job.edition.trigger, 'scheduled')
  assert.equal(job.edition.windowStart, at(2026, 11, 1))
  assert.equal(h.store.editions('t1')[0].status, 'running')
  assert.equal(h.scheduler.overview().summaries.t1.running, true)

  h.clock.now += 2 * MIN
  h.jobs[0].resolve(h.outcome(3))
  await h.scheduler.settled()
  const [edition] = h.store.editions('t1')
  assert.equal(edition.status, 'done')
  assert.equal(edition.unread, true)
  assert.equal(edition.papers.length, 3)
  const after = h.store.get('t1')
  assert.equal(after.since, at(2026, 11, 21, 9))
  assert.equal(after.lastSuccessAt, h.clock.now)
  assert.equal(after.nextRunAt, at(2026, 11, 28, 9))
  assert.equal(h.delivered.length, 1)
  const summary = h.scheduler.overview().summaries.t1
  assert.deepEqual([summary.unread, summary.newPapers, summary.running, summary.latest.id], [1, 3, false, edition.id])
})

test('runs missed while Knowiz was closed catch up once on launch', async (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly(), at(2026, 10, 1))
  h.clock.now = at(2027, 0, 8, 14)
  const reopened = new Scheduler(h.scheduler.deps)
  t.after(() => reopened.stop())
  reopened.start()
  assert.equal(h.jobs.length, 1, 'exactly one catch-up, not one per missed week')
  assert.equal(h.jobs[0].job.edition.trigger, 'catch-up')
  h.jobs[0].resolve(h.outcome(0))
  await reopened.settled()
  const f = h.store.get('t1')
  assert.ok(f.nextRunAt > h.clock.now)
  assert.equal(f.nextRunAt, at(2027, 0, 11, 9))
  assert.equal(h.store.editions('t1')[0].unread, false)
})

test('an update interrupted by quitting is discarded and reruns at the next launch', async (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly(), 0)
  h.clock.now = at(2026, 11, 21, 9, 1)
  h.scheduler.start()
  assert.equal(h.jobs.length, 1)
  h.scheduler.stop()
  await h.scheduler.settled()
  assert.deepEqual(h.store.editions('t1'), [])
  assert.equal(h.store.get('t1').nextRunAt, at(2026, 11, 21, 9), 'schedule not advanced')
  assert.equal(h.store.get('t1').failures, 0)

  h.store.addEdition({ id: 'stale', topicId: 't1', status: 'running', papers: [], startedAt: 0 })
  const again = new Scheduler(h.scheduler.deps)
  t.after(() => again.stop())
  again.start()
  assert.equal(h.store.editions('t1').some((e) => e.id === 'stale'), false)
  assert.equal(h.jobs.length, 2)
})

test('failed updates retry with back-off, then wait for the next slot', async (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly(), 0)
  h.clock.now = at(2026, 11, 21, 9)
  h.scheduler.start()
  for (let i = 0; i < RETRY_DELAYS.length; i++) {
    assert.equal(h.jobs.length, i + 1)
    h.jobs[i].reject(new Error('OpenAlex responded 503'))
    await h.scheduler.settled()
    const f = h.store.get('t1')
    assert.equal(f.failures, i + 1)
    assert.equal(f.retryAt, h.clock.now + RETRY_DELAYS[i])
    assert.equal(f.lastError, 'OpenAlex responded 503')
    assert.equal(h.store.editions('t1')[0].status, 'failed')
    assert.equal(h.delivered.length, 0)
    h.advance(RETRY_DELAYS[i])
    assert.equal(h.jobs[i + 1].job.edition.trigger, 'retry')
  }
  h.jobs[3].reject(new Error('still down'))
  await h.scheduler.settled()
  let f = h.store.get('t1')
  assert.equal(f.retryAt, null)
  assert.equal(f.failures, 0, 'the next slot gets fresh retries')
  assert.equal(f.lastError, 'still down')
  assert.ok(f.nextRunAt > h.clock.now)

  h.advance(f.nextRunAt - h.clock.now)
  h.jobs[4].resolve(h.outcome(1))
  await h.scheduler.settled()
  f = h.store.get('t1')
  assert.equal(f.lastError, null)
  assert.equal(f.retryAt, null)
  assert.equal(h.jobs[4].job.edition.windowStart, 0)
})

test('offline, nothing starts or counts as a failure until the network returns', async (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly(), 0)
  h.setOnline(false)
  h.clock.now = at(2026, 11, 21, 9)
  h.scheduler.start()
  assert.equal(h.jobs.length, 0)
  assert.equal(h.timers[0].ms, OFFLINE_RECHECK)
  assert.equal(h.store.get('t1').failures, 0)
  h.advance(OFFLINE_RECHECK)
  assert.equal(h.jobs.length, 0)
  h.setOnline(true)
  h.advance(OFFLINE_RECHECK)
  assert.equal(h.jobs.length, 1)
  assert.equal(h.jobs[0].job.edition.trigger, 'catch-up')
})

test('runs are limited per topic and overall, and queued runs start as slots free up', async (t) => {
  const h = harness(t)
  for (const id of ['a', 'b', 'c']) h.scheduler.set(id, id, weekly(), 0)
  h.clock.now = at(2026, 11, 21, 9)
  h.scheduler.start()
  assert.deepEqual(h.jobs.map((j) => j.job.follow.topicId), ['a', 'b'])
  const active = h.jobs[0].job.edition.id
  assert.equal(h.scheduler.runNow('a'), active)
  assert.throws(() => h.scheduler.runNow('c'), /Other updates/)
  assert.equal(h.jobs.length, 2)
  h.jobs[0].resolve(h.outcome(1))
  await tick()
  await tick()
  assert.deepEqual(h.jobs.map((j) => j.job.follow.topicId), ['a', 'b', 'c'])
  h.jobs[1].resolve(h.outcome(0))
  h.jobs[2].resolve(h.outcome(0))
  await h.scheduler.settled()
  assert.equal(h.scheduler.active, 0)
})

test('Run now is attended, keeps the schedule and never schedules retries', async (t) => {
  const h = harness(t)
  const f = h.scheduler.set('t1', 'Topic', weekly({ notify: true }), 0)
  h.scheduler.start()
  assert.throws(() => h.scheduler.runNow('missing'), /Follow this topic first/)
  const edition = h.scheduler.runNow('t1')
  assert.equal(h.jobs[0].job.attended, true)
  assert.equal(h.jobs[0].job.edition.id, edition)
  h.jobs[0].reject(new Error('Claude Code is not installed'))
  await h.scheduler.settled()
  let after = h.store.get('t1')
  assert.equal(after.retryAt, null)
  assert.equal(after.failures, 0)
  assert.equal(after.lastError, 'Claude Code is not installed')
  assert.equal(after.nextRunAt, f.nextRunAt)

  h.scheduler.runNow('t1')
  h.jobs[1].resolve(h.outcome(2))
  await h.scheduler.settled()
  after = h.store.get('t1')
  assert.equal(after.nextRunAt, f.nextRunAt, 'the regular slot is unchanged')
  assert.equal(after.since, h.clock.now)
  assert.equal(h.store.editions('t1')[0].trigger, 'manual')
})

test('pausing skips due runs, and resuming starts from the next slot', async (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly(), 0)
  h.scheduler.pause('t1', true)
  h.clock.now = at(2027, 0, 20, 12)
  h.scheduler.start()
  assert.equal(h.jobs.length, 0)
  const resumed = h.scheduler.pause('t1', false)
  assert.equal(resumed.nextRunAt, at(2027, 0, 25, 9))
  assert.equal(h.jobs.length, 0, 'no burst of paused weeks')
  assert.throws(() => h.scheduler.pause('missing', true), /not followed/)
})

test('editing a schedule recomputes the next run and clears pending retries', (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly(), 0)
  h.store.update('t1', (f) => ({ ...f, failures: 2, retryAt: 5, lastError: 'x' }))
  const edited = h.scheduler.set('t1', 'Topic', { ...weekly(), freq: 'monthly', mday: 'last', time: '18:30' }, 123)
  assert.equal(edited.nextRunAt, at(2026, 11, 31, 18, 30))
  assert.deepEqual([edited.failures, edited.retryAt, edited.lastError, edited.since], [0, null, null, 0])
})

test('stopping keeps past updates; deleting the topic removes them', async (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly(), 0)
  h.scheduler.start()
  h.scheduler.runNow('t1')
  h.scheduler.unfollow('t1')
  await h.scheduler.settled()
  assert.equal(h.store.get('t1'), undefined)
  const [cancelled] = h.store.editions('t1')
  assert.equal(cancelled.status, 'failed')
  assert.equal(cancelled.error, 'Cancelled')
  assert.equal(h.scheduler.overview().summaries.t1.editions, 1)

  h.scheduler.set('t2', 'Other', weekly(), 0)
  h.store.addEdition({ id: 'x', topicId: 't2', papers: [], startedAt: 0, status: 'done' })
  h.scheduler.forget('t2')
  assert.equal(h.store.get('t2'), undefined)
  assert.deepEqual(h.store.editions('t2'), [])
})

const settings = { sources: { openalex: true, arxiv: true, semanticScholar: false }, maxPapers: 40, provider: 'demo' }
const paper = (id, title, abstract, extra = {}) => ({
  id,
  openAlexId: null,
  title,
  abstract,
  year: 2026,
  venue: 'Venue',
  url: `https://example.org/${id}`,
  pdfUrl: null,
  doi: null,
  citationCount: 0,
  authors: [{ id: 'a', name: 'Ada Lovelace' }],
  concepts: [],
  source: 'openalex',
  references: [],
  ...extra,
})
const corpus = {
  topic: 'graph neural networks for drug discovery',
  queries: ['graph neural networks for drug discovery', 'molecular property prediction GNN'],
  papers: [paper('W1', 'Graph neural networks predict molecular properties', 'Graph neural networks for drug discovery.', { doi: '10.1/old', concepts: ['Drug discovery'] })],
  insights: {},
}
const demoExtract = async (papers) => Object.fromEntries((await new DemoBrain().extract(papers)).map((i) => [i.paperId, i]))

function update(options) {
  return researchUpdate({
    topic: corpus.topic, corpus, settings, seen: new Set(), since: 0, kind: 'updates',
    brain: new DemoBrain(), signal: new AbortController().signal, extract: demoExtract, ...options,
  })
}

test('an update reports only unseen, relevant papers and dedupes across sources', async () => {
  const searches = []
  const search = async (queries, _settings, limit, _signal, note, since) => {
    searches.push({ queries, limit, since })
    note('Some sources were unavailable: arXiv (timeout)')
    return [
      paper('W1', 'Graph neural networks predict molecular properties', 'Already in the topic. Graph neural networks for drug discovery and molecules.'),
      paper('W9', 'A different record of an old paper', 'Graph neural networks for drug discovery revisited in detail for this test.', { doi: 'https://doi.org/10.1/OLD' }),
      paper('W2', 'Equivariant graph neural networks for drug discovery at scale', 'We propose an equivariant graph neural network for drug discovery that outperforms baselines on molecular property prediction.'),
      paper('arxiv:2', 'Equivariant graph neural networks for drug discovery at scale', 'Duplicate from arXiv of the equivariant graph neural network paper for drug discovery.'),
      paper('W3', 'Seen in a previous update: graph networks in drug discovery', 'Graph neural networks for drug discovery, reported last week already by the follow.'),
      paper('W4', 'Neural networks for image classification', 'Convolutional networks classify images.'),
      paper('W5', 'Benchmarking graph neural networks for molecular property prediction', 'A benchmark dataset for molecular property prediction with graph neural networks in drug discovery.'),
    ]
  }
  const seen = new Set([...corpus.papers.flatMap(paperKeys), ...paperKeys({ id: 'W3', doi: null, title: 'x' })])
  const since = at(2026, 11, 1)
  const out = await update({ seen, since, search })
  assert.equal(searches[0].since, new Date(since - LOOKBACK).toISOString().slice(0, 10))
  assert.deepEqual(searches[0].queries, corpus.queries)
  assert.equal(out.searched, 7)
  assert.deepEqual(out.papers.map((p) => p.paper.id).sort(), ['W2', 'W5'])
  assert.deepEqual(out.papers.map((p) => p.key), ['N1', 'N2'])
  assert.ok(out.papers.every((p) => p.relevance >= MIN_RELEVANCE && p.why && p.tag && p.insight))
  assert.deepEqual(out.summary, [], 'a "new papers" update has no summary')
  assert.deepEqual(out.suggestions, [], 'demo mode never invents Brief changes')
  assert.match(out.notes[0], /unavailable/)
  assert.equal(out.analyzedWith, 'Demo mode (no LLM)')
})

test('a summary update cites only papers it reports, renumbered after the review drops one', async () => {
  const candidates = [
    paper('W2', 'Equivariant graph neural networks for drug discovery', 'Graph neural networks for drug discovery with equivariance and molecular property prediction.'),
    paper('W3', 'Graph neural networks for drug discovery: a scaffold split audit', 'Graph neural networks for drug discovery fail under scaffold splits in molecular property prediction.'),
  ]
  const reviewed = []
  const brain = {
    label: 'Claude · test',
    reviewUpdate: async (input) => {
      reviewed.push(input)
      const [a, b] = input.digest.map((d) => d.key)
      return {
        papers: [
          { key: a, relevant: false, why: 'off-topic', tag: 'x', challenges: false },
          { key: b, relevant: true, why: 'Gains vanish under scaffold splits.', tag: 'Challenges a takeaway', challenges: true },
        ],
        summary: [`**Gains do not hold.** Under scaffold splits most gains vanish [${b}], unlike [${a}] and [N9].`],
        suggestions: [
          { target: 'brief', text: `Qualify the takeaway on accuracy [${b}].`, paperKeys: [b, 'N9'] },
          { target: 'matrix', text: 'Cites nothing reported.', paperKeys: [a] },
        ],
      }
    },
  }
  const brief = { title: 'GNNs', keyTakeaways: ['GNNs beat fingerprints [P1]'], sections: [{ heading: 'Evidence', body: '' }], openProblems: ['Generalisation'] }
  const out = await update({
    brief, matrix: { columns: [{ label: 'Dataset' }] }, kind: 'summary', brain,
    search: async () => candidates,
    extract: async () => ({}),
  })
  assert.deepEqual(reviewed[0].brief, { title: 'GNNs', takeaways: ['GNNs beat fingerprints [P1]'], sections: ['Evidence'], openProblems: ['Generalisation'] })
  assert.deepEqual(reviewed[0].columns, ['Dataset'])
  assert.equal(out.papers.length, 1)
  assert.equal(out.papers[0].key, 'N1')
  assert.equal(out.papers[0].challenges, true)
  assert.equal(out.summary[0], '**Gains do not hold.** Under scaffold splits most gains vanish [N1], unlike and.')
  assert.deepEqual(out.suggestions, [{ id: 's1', target: 'brief', text: 'Qualify the takeaway on accuracy [N1].', paperKeys: ['N1'], status: 'open' }])
})

test('nothing new skips the model entirely, and cancellation stops the update', async () => {
  let called = false
  const brain = { label: 'x', reviewUpdate: async () => (called = true) }
  const out = await update({
    kind: 'summary', brain,
    search: async () => [paper('W4', 'Medieval trade routes', 'Shipping between Hanseatic ports in the fourteenth century and beyond.')],
    extract: async () => assert.fail('No papers to extract'),
  })
  assert.deepEqual([out.papers, out.summary, out.searched, called], [[], [], 1, false])

  const controller = new AbortController()
  await assert.rejects(
    update({ signal: controller.signal, search: async () => { controller.abort(); return [] } }),
    (err) => err.name === 'AbortError',
  )
})

function sources(t, behaviour) {
  const calls = []
  const mk = (label) => async (q, limit, signal, since) => {
    calls.push({ label, q, since })
    return behaviour(label, q)
  }
  return {
    calls,
    searchAll: loadModule('sources/index.ts', {
      './openalex': { searchOpenAlex: mk('openalex'), referencesOf() {}, citationsOf() {} },
      './arxiv': { searchArxiv: mk('arxiv') },
      './semanticscholar': { searchSemanticScholar: mk('s2') },
      './http': { normTitle: (s) => s.toLowerCase() },
    }).searchAll,
  }
}

test('updates pass the date filter to every source and fail when none can be reached', async (t) => {
  const offline = sources(t, async () => {
    throw new Error('getaddrinfo ENOTFOUND api.openalex.org')
  })
  const signal = new AbortController().signal
  await assert.rejects(offline.searchAll(['q'], settings, 10, signal, () => {}, '2026-11-17'), /No literature source could be reached \(getaddrinfo/)
  assert.deepEqual(offline.calls.map((c) => [c.label, c.since]), [['openalex', '2026-11-17'], ['arxiv', '2026-11-17']])
  assert.deepEqual(await offline.searchAll(['q'], settings, 10, signal, () => {}), [])
  await assert.rejects(offline.searchAll(['q'], { ...settings, sources: { openalex: false, arxiv: false, semanticScholar: false } }, 10, signal, () => {}, '2026-11-17'), /No literature sources are enabled/)

  const partial = sources(t, async (label) => {
    if (label === 'arxiv') throw new Error('timeout')
    return [paper('W2', 'A paper', 'x'.repeat(100))]
  })
  const notes = []
  const found = await partial.searchAll(['q'], settings, 10, signal, (m) => notes.push(m), '2026-11-17')
  assert.equal(found.length, 1)
  assert.match(notes[0], /arXiv \(timeout\)/)
})

function electronFake({ lock = true, supported = true } = {}) {
  const ipc = {}
  const shown = []
  const opened = []
  class Notification {
    static isSupported = () => supported
    handlers = {}
    constructor(options) {
      this.options = options
    }
    on(event, fn) {
      this.handlers[event] = fn
    }
    show() {
      shown.push(this)
    }
  }
  const power = {}
  return {
    ipc,
    shown,
    opened,
    power,
    electron: {
      app: { getPath: () => electronFake.dir, hasSingleInstanceLock: () => lock },
      net: { isOnline: () => true },
      Notification,
      powerMonitor: { on: (event, fn) => (power[event] = fn) },
      shell: { openExternal: async (url) => opened.push(url) },
    },
  }
}

function loadMain(t, fake, extra = {}) {
  electronFake.dir = tempDir(t)
  const security = loadModule('security.ts', { electron: {} })
  const runs = extra.runs ?? {}
  return loadModule('follow/main.ts', {
    electron: fake.electron,
    '../security': { ...security, handle: (channel, fn) => (fake.ipc[channel] = fn) },
    '../store': { getSettings: () => extra.settings ?? { ...settings }, loadRun: (id) => runs[id] ?? null },
    '../pipelines/common': { makeBrain: extra.makeBrain ?? (() => new DemoBrain()), extractInsights: async (_ctx, papers) => demoExtract(papers) },
    '../sources': { searchAll: extra.searchAll ?? (async () => []) },
  })
}

test('scheduled runs never start local agent CLIs, and Run now uses the selected provider', async (t) => {
  const { brainFor } = loadMain(t, electronFake())
  let made = 0
  const make = async () => (made++, { label: 'Claude Code · default' })
  for (const provider of ['claude-code', 'codex', 'chatgpt']) {
    const unattended = await brainFor({ ...settings, provider }, false, make)
    assert.equal(unattended.brain.label, 'Demo mode (no LLM)')
    assert.match(unattended.note, /never start (Claude Code|Codex|ChatGPT) unattended/)
  }
  assert.equal(made, 0)
  assert.equal((await brainFor({ ...settings, provider: 'claude-code' }, true, make)).brain.label, 'Claude Code · default')
  assert.equal((await brainFor({ ...settings, provider: 'anthropic' }, false, make)).note, undefined)
  const missingKey = async () => {
    throw new Error('No Anthropic API key saved.')
  }
  assert.match((await brainFor({ ...settings, provider: 'anthropic' }, false, missingKey)).note, /Ranked locally: No Anthropic API key/)
  await assert.rejects(() => brainFor({ ...settings, provider: 'anthropic' }, true, missingKey), /No Anthropic API key/)
})

test('email drafts open in the mail app with the update text and are never sent', (t) => {
  const { emailDraft } = loadMain(t, electronFake())
  const edition = {
    windowStart: at(2026, 11, 1), startedAt: at(2026, 11, 14), finishedAt: at(2026, 11, 14),
    summary: ['**Bold** lead [N1].'],
    papers: [{ key: 'N1', paper: paper('W2', 'Title & more', 'x', { doi: '10.1/x', authors: [1, 2, 3, 4].map((i) => ({ name: `A${i}` })) }), why: 'Matters.' }],
    suggestions: [{ status: 'open', text: 'Change the Brief [N1].' }, { status: 'dismissed', text: 'Hidden' }],
  }
  const url = emailDraft({ topic: 'T', schedule: weekly({ email: 'me@lab.edu' }) }, edition, 'Topic & co')
  assert.ok(url.startsWith('mailto:me@lab.edu?subject='))
  const params = new URLSearchParams(url.split('?')[1])
  assert.equal(params.get('subject'), 'Knowiz update: Topic & co (1 new paper)')
  const body = params.get('body')
  assert.match(body, /Bold lead \[N1\]/)
  assert.match(body, /N1\. Title & more \(2026\)\. A1, A2, A3 et al\./)
  assert.match(body, /https:\/\/doi\.org\/10\.1\/x/)
  assert.match(body, /Suggested change: Change the Brief/)
  assert.doesNotMatch(body, /Hidden/)
  const long = emailDraft(undefined, { ...edition, papers: Array.from({ length: 80 }, (_, i) => ({ key: `N${i}`, paper: paper(`W${i}`, 'T'.repeat(100), 'x'), why: 'w'.repeat(100) })) }, 'T')
  assert.ok(url.length < long.length)
  assert.match(new URLSearchParams(long.split('?')[1]).get('body'), /shortened; open Knowiz/)
  assert.ok(long.startsWith('mailto:?subject='))
})

test('the IPC surface validates input and runs a real update end to end offline', async (t) => {
  const fake = electronFake()
  const sent = []
  const topic = { corpus, views: { brief: { title: 'GNNs', keyTakeaways: [], sections: [], openProblems: [] } } }
  const { startFollows } = loadMain(t, fake, {
    runs: { t1: { meta: { prototype: 'topic' }, result: topic } },
    searchAll: async () => [paper('W2', 'Equivariant graph neural networks for drug discovery', 'We propose graph neural networks for drug discovery and molecular property prediction.')],
  })
  let shown = 0
  let ready = true
  const scheduler = startFollows({ send: (c, p) => sent.push([c, p]), showWindow: () => shown++, pageReady: () => ready })
  t.after(() => scheduler.stop())
  assert.ok(fake.power.resume, 'rechecks the schedule after sleep')

  assert.throws(() => fake.ipc['follow:set']('../t1', 'T', weekly(), 0))
  assert.throws(() => fake.ipc['follow:set']('t1', 'T', { ...weekly(), time: '9am' }, 0))
  assert.throws(() => fake.ipc['follow:set']('t1', 'T', { ...weekly(), email: 'not an address' }, 0))
  assert.throws(() => fake.ipc['follow:markAdded']('t1', 'e', ['P1']))
  fake.ipc['follow:set']('t1', corpus.topic, weekly({ notify: true }), 0)

  const editionId = fake.ipc['follow:runNow']('t1')
  await scheduler.settled()
  const [edition] = fake.ipc['follow:editions']('t1')
  assert.equal(edition.id, editionId)
  assert.equal(edition.status, 'done')
  assert.equal(edition.papers[0].paper.id, 'W2')
  assert.equal(edition.analyzedWith, 'Demo mode (no LLM)')
  assert.equal(fake.shown.length, 0, 'no notification for an update the user started')
  assert.ok(sent.some(([c, p]) => c === 'follow:changed' && p === 't1'))

  fake.ipc['follow:runNow']('t1')
  await scheduler.settled()
  assert.equal(fake.ipc['follow:editions']('t1')[0].papers.length, 0)

  fake.ipc['follow:markAdded']('t1', editionId, ['N1'])
  assert.ok(fake.ipc['follow:editions']('t1')[1].papers[0].added)
  fake.ipc['follow:markRead']('t1', editionId)
  assert.equal(fake.ipc['follow:overview']().summaries.t1.unread, 0)

  await fake.ipc['follow:email']('t1', editionId)
  assert.match(fake.opened[0], /^mailto:\?subject=Knowiz%20update/)
  assert.throws(() => fake.ipc['follow:email']('t1', 'missing'), /not ready/)

  const deliver = scheduler.deps.delivered
  const f = fake.ipc['follow:overview']().follows.t1
  deliver(f, { ...edition, trigger: 'scheduled', papers: [{ challenges: true }, {}] })
  assert.equal(fake.shown.length, 1)
  assert.equal(fake.shown[0].options.body, '2 new papers · 1 may change your Brief')
  fake.shown[0].handlers.click()
  assert.equal(shown, 1)
  assert.deepEqual(sent.at(-1), ['follow:open', { topicId: 't1', editionId: edition.id }])
  assert.equal(fake.ipc['follow:takeOpen'](), null)
  ready = false
  deliver(f, { ...edition, trigger: 'scheduled', papers: [{}] })
  fake.shown[1].handlers.click()
  assert.deepEqual(fake.ipc['follow:takeOpen'](), { topicId: 't1', editionId: edition.id })
  assert.equal(fake.ipc['follow:takeOpen'](), null)
  deliver({ ...f, schedule: { ...f.schedule, notify: false } }, { ...edition, trigger: 'scheduled', papers: [{}] })
  deliver(f, { ...edition, trigger: 'scheduled', papers: [] })
  assert.equal(fake.shown.length, 2)
})

test('a second copy of Knowiz does not run the schedule', (t) => {
  const fake = electronFake({ lock: false })
  const { startFollows } = loadMain(t, fake)
  const scheduler = startFollows({ send() {}, showWindow() {}, pageReady: () => true })
  assert.equal(fake.power.resume, undefined)
  assert.equal(scheduler.running, false)
})

test('an update for a topic that is no longer saved fails clearly', async (t) => {
  const fake = electronFake()
  const { startFollows } = loadMain(t, fake)
  const scheduler = startFollows({ send() {}, showWindow() {}, pageReady: () => true })
  t.after(() => scheduler.stop())
  assert.throws(() => fake.ipc['follow:set']('gone', 'Topic', weekly(), 0), /initial paper search/)
  scheduler.set('gone', 'Topic', weekly(), 0)
  fake.ipc['follow:runNow']('gone')
  await scheduler.settled()
  assert.match(fake.ipc['follow:editions']('gone')[0].error, /no longer saved/)
})

test('a new, edited or resumed follow wakes the idle scheduler at the selected minute', async (t) => {
  const h = harness(t)
  h.scheduler.start()
  h.scheduler.set('t1', 'Topic', weekly({ time: '10:50' }), 0)
  assert.equal(h.timers[0].ms, 20 * 60_000)
  h.scheduler.set('t1', 'Topic', weekly({ time: '10:32' }), 0)
  assert.equal(h.timers[0].ms, 2 * 60_000)
  h.scheduler.pause('t1', true)
  assert.equal(h.timers[0].ms, HOUR)
  h.scheduler.pause('t1', false)
  h.advance(2 * 60_000)
  assert.equal(h.jobs.length, 1)
  h.jobs[0].resolve(h.outcome())
  await h.scheduler.settled()
})

test('successful Run now after a failure cancels the outstanding retry', async (t) => {
  const h = harness(t)
  h.scheduler.set('t1', 'Topic', weekly({ time: '10:31' }), 0)
  h.scheduler.start()
  h.advance(60_000)
  h.jobs[0].reject(new Error('offline'))
  await h.scheduler.settled()
  h.scheduler.runNow('t1')
  h.jobs[1].resolve(h.outcome())
  await h.scheduler.settled()
  h.advance(RETRY_DELAYS[0])
  assert.equal(h.jobs.length, 2)
  assert.equal(h.store.get('t1').retryAt, null)
  assert.equal(h.store.get('t1').nextRunAt, at(2026, 11, 21, 10, 31))
})
