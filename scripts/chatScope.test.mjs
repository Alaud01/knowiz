import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadModule } from './test-support.mjs'

const { Notebook } = loadModule('chat/notebook.ts')
const { ToolSession } = loadModule('chat/tools.ts')
const { savedNotebook, notebookEvidence, pdfConsent } = loadModule('libraryAccess.ts')

const api = {}
globalThis.window = { knowiz: api }
const { Topic } = loadModule('../renderer/src/lib/topics.ts')

const paper = (id) => ({ id, openAlexId: null, title: `Paper ${id}`, abstract: '', year: 2020, venue: null, url: null, pdfUrl: null, doi: null, citationCount: 0, authors: [], concepts: [], source: 'openalex', references: [] })

function notebook(sections) {
  const corpus = { topic: 'T', queries: [], papers: [paper('W1')], insights: {} }
  const map = { corpus, nodes: [], links: [], overview: '', themes: [], paperKeys: { P1: 'W1' }, chat: [] }
  const brief = { title: 'B', dek: '', keyTakeaways: [], sections, timeline: [], methodComparison: [], openProblems: [], readingPath: [], paperKeys: { P1: 'W1' } }
  return { map, brief, nb: new Notebook(map, { view: 'brief', hasAtlas: false, notebook: { brief, matrix: null } }) }
}

const propose = async (session, change) => JSON.parse(await session.call('propose_changes', { changes: [change] })).results[0]

test('Brief proposals reject ambiguous headings, edit the selected section and reject stale rewrites', async () => {
  const { map, brief, nb } = notebook([{ heading: 'Methods', body: 'First.' }, { heading: 'Methods', body: 'Second.' }])
  const s = new ToolSession(nb)
  const ambiguous = await propose(s, { op: 'edit_brief', section: 'methods', mode: 'replace', text: 'x' })
  assert.equal(ambiguous.ok, false)
  assert.match(ambiguous.error, /section number/)
  const loose = await propose(s, { op: 'edit_brief', section: 'meth', mode: 'replace', text: 'x' })
  assert.equal(loose.ok, false)
  await propose(s, { op: 'edit_brief', section: '2', mode: 'replace', text: 'Mine [P1].' })
  await propose(s, { op: 'edit_brief', section: '2', mode: 'replace', text: 'Older alternative.' })
  const [first, older] = s.proposals
  assert.match(first.summary, /section 2 “Methods”/)

  const db = new Map()
  Object.assign(api, { saveRun: async (meta, result) => db.set(meta.id, structuredClone({ meta, result })), cancel: async () => {} })
  const topic = new Topic({ id: 'doc', topic: 'T', prototype: 'topic', paperCount: 1, createdAt: 1 }, () => {})
  topic.corpus = map.corpus
  topic.results.brief = { ...structuredClone(brief), corpus: map.corpus }
  topic.results.atlas = { ...map, chat: [{ role: 'assistant', text: 'Proposed.', proposals: structuredClone(s.proposals) }] }

  await topic.resolveProposal(first.id, true)
  assert.deepEqual(topic.results.brief.sections.map((x) => x.body), ['First.', 'Mine [P1].'])
  await topic.resolveProposal(older.id, true)
  const status = Object.fromEntries(topic.messages.at(-1).proposals.map((p) => [p.id, p]))
  assert.equal(status[first.id].status, 'applied')
  assert.equal(status[older.id].status, 'failed')
  assert.match(status[older.id].note, /changed/)
  assert.deepEqual(topic.results.brief.sections.map((x) => x.body), ['First.', 'Mine [P1].'])
  assert.deepEqual(db.get('doc').result.briefEdits.map((e) => [e.heading, e.occurrence, e.proposal]), [['Methods', 1, first.id]])
})

test('saved notebooks are read strictly and evidence is limited to their papers', async () => {
  const file = { meta: { id: 'n1', topic: 'Saved' }, result: { corpus: { papers: [{ id: 'a', doi: '10.1/a' }, null, { title: 'no id' }] } } }
  const nb = savedNotebook(file, 'n1')
  assert.deepEqual(nb, { quotes: { a: [] }, id: 'n1', topic: 'Saved', papers: [{ id: 'a', doi: '10.1/a' }] })
  assert.equal(savedNotebook(file, 'n2'), null)
  assert.equal(savedNotebook(null, 'n1'), null)
  assert.equal(savedNotebook({ meta: { id: 'n1' }, result: {} }, 'n1'), null)

  const seen = []
  const source = {
    available: async (papers) => { seen.push(papers); return papers.map(() => true) },
    search: async (papers) => papers.map((_, index) => ({ index, page: 1, text: 't' })).concat([{ index: 9, page: 1, text: 'bogus' }]),
    page: async () => ({ text: 'p', pages: 1 }),
  }
  const ev = notebookEvidence(source, nb)
  assert.deepEqual(await ev.available([{ id: 'x' }, { id: 'a', doi: '10.9/forged' }]), [false, true])
  assert.deepEqual(seen, [[{ id: 'a', doi: '10.1/a' }]])
  assert.deepEqual((await ev.search([{ id: 'x' }, { id: 'a' }], 'q', 3)).map((h) => h.index), [1])
  assert.deepEqual(await ev.search([{ id: 'x' }], 'q', 3), [])
  assert.equal(await ev.page({ id: 'x' }, 1), null)
  assert.equal(await ev.page({ notAPaper: true }, 1), null)
})

test('PDF consent is remembered per provider and notebook, and asks again after a decline or failure', async () => {
  const answers = [false, true]
  const asked = []
  const confirm = pdfConsent(async (label, topic) => {
    asked.push([label, topic])
    const next = answers.shift()
    if (next === undefined) throw new Error('dialog failed')
    return next
  })
  const a = { id: 'a', topic: 'Same' }
  const b = { id: 'b', topic: 'Same' }
  assert.equal(await confirm('openai:gpt', 'OpenAI', a), false)
  assert.equal(await confirm('openai:gpt', 'OpenAI', a), true)
  assert.equal(await confirm('openai:gpt', 'OpenAI', a), true)
  assert.equal(asked.length, 2)
  assert.equal(await confirm('openai:gpt', 'OpenAI', b), false)
  assert.equal(await confirm('codex:x', 'Codex', a), false)
  assert.deepEqual(asked.map((x) => x[0]), ['OpenAI', 'OpenAI', 'OpenAI', 'Codex'])
})

test('only saved quotes may be shared and approval expires when saved evidence changes', async () => {
  const snapshot = (doi, quote) => savedNotebook({
    meta: { id: 'n1', topic: 'Same' },
    result: { corpus: { papers: [{ ...paper('W1'), doi }], insights: { W1: { evidence: [{ page: 4, quote }] } } } },
  }, 'n1')
  const saved = snapshot('10.1/a', 'saved quote')
  const { map } = notebook([])
  let prompts = 0
  const consent = pdfConsent(async () => ++prompts === 1)
  const read = async (record, approve) => {
    const nb = new Notebook(map, { view: 'atlas', hasAtlas: true })
    const session = new ToolSession(nb, { evidence: notebookEvidence({}, record), confirmPdf: approve })
    return JSON.parse(await session.call('get_papers', { keys: ['P1'], fields: ['evidence'] }))
  }
  assert.match((await read(saved, async () => false)).error, /declined/)
  map.corpus.insights.W1 = { evidence: [{ page: 1, quote: 'unrelated renderer quote' }] }
  const request = record => read(record, () => consent('openai', 'OpenAI', record))
  assert.deepEqual((await request(saved)).papers[0].pdf_quotes, [{ page: 4, quote: 'saved quote' }])
  assert.deepEqual((await request(snapshot('10.1/a', 'saved quote'))).papers[0].pdf_quotes, saved.quotes.W1)
  assert.match((await request(snapshot('10.1/b', 'saved quote'))).error, /declined/)
  assert.match((await request(snapshot('10.1/a', 'other quote'))).error, /declined/)
  assert.equal(prompts, 3)
})
