import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { loadModule } from './test-support.mjs'

const api = {}
globalThis.window = { knowiz: api }
const { Topic, library, views, reconcileBrief } = loadModule('../renderer/src/lib/topics.ts')
const { sectionVersion } = loadModule('../shared/chat.ts')
const meta = { id: 'new', topic: 'Search', prototype: 'topic', paperCount: 0, createdAt: 1 }
const corpus = { topic: 'Search', papers: [{ id: 'p1' }], insights: {}, queries: [] }
const result = {
  atlas: { corpus, nodes: [], links: [], chat: [{ role: 'user', text: 'Map' }] },
  matrix: { corpus, columns: [{ id: 'custom', label: 'Year', question: 'When?', builtIn: false }] },
  brief: { corpus, title: 'Brief' },
}

function setup() {
  const db = new Map()
  const calls = []
  for (const key of Object.keys(api)) delete api[key]
  Object.assign(api, {
    collectCorpus: async () => {
      calls.push('collect')
      return corpus
    },
    saveRun: async (meta, result) => db.set(meta.id, structuredClone({ meta, result })),
    loadRun: async (id) => db.get(id),
    fromSaved: async (_, id, view) => {
      calls.push(view)
      assert.ok(db.has(id))
      const { corpus: omitted, ...generated } = result[view]
      return structuredClone(generated)
    },
    cancel: async () => {},
  })
  return { db, calls, topic: new Topic({ ...meta }, () => {}) }
}

async function collectedTopic() {
  const state = setup()
  await state.topic.collect()
  await settle()
  return state
}

test('one search starts three independent jobs and saves a single shared corpus', async () => {
  const { db, calls, topic } = setup()
  const pending = {}
  api.fromSaved = (_, id, view) => {
    assert.equal(id, meta.id)
    calls.push(view)
    return new Promise((resolve, reject) => {
      pending[view] = { resolve, reject }
    })
  }
  await topic.collect()
  assert.deepEqual(calls, ['collect', ...views])
  pending.matrix.resolve(result.matrix)
  await settle()
  assert.equal(topic.active, 'matrix')
  pending.brief.reject(new Error('temporary failure'))
  pending.atlas.resolve(result.atlas)
  await settle()
  assert.equal(topic.active, 'matrix')
  assert.match(topic.errors.brief, /temporary/)
  api.fromSaved = async () => result.brief
  await topic.generate('brief')
  assert.equal(db.size, 1)
  const doc = db.get('new').result
  assert.deepEqual(doc.corpus, corpus)
  for (const v of views) assert.ok(doc.views[v] && !('corpus' in doc.views[v]))
  const reopened = library([db.get('new').meta], () => {})[0]
  await reopened.load()
  assert.equal(reopened.results.brief.corpus, reopened.results.atlas.corpus)
  assert.equal(reopened.results.matrix.columns[0].label, 'Year')
})

test('cancelling a view ignores late replies and leaves other views intact', async () => {
  const { topic } = setup()
  const generate = api.fromSaved
  let finish
  api.fromSaved = (...args) =>
    args[2] === 'atlas'
      ? new Promise((r) => {
          finish = r
        })
      : generate(...args)
  await topic.collect()
  topic.cancel('atlas')
  finish(result.atlas)
  await settle()
  assert.equal(topic.results.atlas, undefined)
  assert.ok(topic.results.matrix && topic.results.brief)
  assert.equal(topic.busy, false)
})

test('adding papers rebuilds sibling views without another search or losing chat', async () => {
  const { topic, calls } = await collectedTopic()
  const expanded = { ...corpus, papers: [...corpus.papers, { id: 'p2' }] }
  await topic.update('matrix', { ...result.matrix, corpus: expanded })
  await settle()
  assert.deepEqual(calls, ['collect', ...views, 'atlas', 'brief'])
  for (const v of views) assert.equal(topic.results[v].corpus.papers.length, 2)
  assert.deepEqual(topic.results.atlas.chat, result.atlas.chat)
})

test('legacy views group by paper set without overwriting prior editions', async () => {
  const { db } = setup()
  const runs = ['atlas', 'brief', 'atlas'].map((prototype, i) => ({ ...meta, id: String(i), prototype, corpusKey: 'same' }))
  runs.forEach((m) => db.set(m.id, { meta: m, result: result[m.prototype] }))
  const topics = library(runs, () => {})
  assert.equal(topics.length, 2)
  await topics[0].load()
  await topics[0].generate('matrix')
  assert.equal(db.size, 4)
  assert.equal(
    library(
      [...db.values()].map((r) => r.meta),
      () => {},
    ).length,
    2,
  )
})

test('changing topic and choosing a pending view keeps both research jobs independent', async () => {
  const { topic, db } = setup()
  const second = new Topic({ ...meta, id: 'second', topic: 'Another query' }, () => {})
  api.collectCorpus = async (_, topic) => ({ ...corpus, topic })
  topic.select('brief')
  second.select('atlas')
  await Promise.all([topic.collect(), second.collect()])
  await settle()
  assert.equal(topic.active, 'brief')
  assert.equal(second.active, 'atlas')
  assert.equal(db.size, 2)
  for (const v of views) {
    assert.equal(topic.results[v].corpus.topic, 'Search')
    assert.equal(second.results[v].corpus.topic, 'Another query')
  }
})

test('a graph expansion restores custom questions on the new paper set', async () => {
  const { topic } = await collectedTopic()
  const expanded = { ...corpus, papers: [...corpus.papers, { id: 'p2' }] }
  const asked = []
  api.fromSaved = async (_, id, v) => v === 'matrix' ? { columns: [] } : { title: 'Updated brief' }
  api.matrixAddColumn = async (_, matrix, label, question) => {
    asked.push([label, question, matrix.corpus.papers.length])
    return matrix
  }
  await topic.update('atlas', { ...result.atlas, corpus: expanded })
  await settle()
  assert.deepEqual(asked, [['Year', 'When?', 2]])
})

test('retrying the initial save collects once and triggers repeat setup only after persistence', async () => {
  const { topic, calls, db } = setup()
  const saved = []
  topic.onFirstSave = () => saved.push(db.has(meta.id))
  const save = api.saveRun
  api.saveRun = async () => {
    throw new Error('disk full')
  }
  await topic.collect()
  assert.equal(topic.errors.save, 'disk full')
  assert.deepEqual(saved, [])
  assert.deepEqual(calls, ['collect'])
  api.saveRun = save
  await topic.saveAndGenerate()
  await settle()
  await topic.save()
  assert.deepEqual(saved, [true])
  assert.deepEqual(calls, ['collect', ...views])
  assert.equal(topic.errors.save, undefined)
})

test('leaving a saved topic releases its payload and reopens the same view without research', async () => {
  const { topic, calls } = await collectedTopic()
  topic.select('brief')
  topic.selectPaper('p1')
  await topic.update('matrix', structuredClone(result.matrix))
  assert.equal(topic.results.matrix.corpus, topic.corpus)
  topic.releaseIfIdle()
  assert.equal(topic.corpus, undefined)
  assert.deepEqual(topic.results, {})
  assert.equal(topic.meta.paperCount, 1)
  await topic.load()
  assert.equal(topic.active, 'brief')
  assert.equal(topic.paperId, 'p1')
  assert.equal(topic.results.brief.corpus, topic.corpus)
  assert.deepEqual(topic.results.atlas.chat, result.atlas.chat)
  assert.deepEqual(calls, ['collect', ...views])
})

test('reopening an edited legacy group loads the combined document', async () => {
  const { db } = setup()
  const legacy = { ...meta, prototype: 'atlas', id: 'legacy' }
  db.set(legacy.id, { meta: legacy, result: result.atlas })
  const [topic] = library([legacy], () => {})
  await topic.load()
  await topic.update('atlas', { ...result.atlas, chat: [] })
  topic.releaseIfIdle()
  await topic.load()
  assert.deepEqual(topic.results.atlas.chat, [])
  assert.equal(db.get(legacy.id).result.chat.length, 1)
})

test('in-flight jobs, pending writes and unsaved edits survive memory reclamation', async () => {
  const { topic } = setup()
  let finish
  const generate = api.fromSaved
  api.fromSaved = (...args) => args[2] === 'atlas' ? new Promise(resolve => { finish = resolve }) : generate(...args)
  await topic.collect()
  await settle()
  topic.releaseIfIdle()
  assert.equal(topic.corpus, corpus)
  finish(result.atlas)
  await settle()
  const save = api.saveRun
  let fail
  api.saveRun = () => new Promise((_, reject) => { fail = reject })
  const update = topic.update('atlas', { ...result.atlas, chat: [] })
  topic.releaseIfIdle()
  assert.deepEqual(topic.results.atlas.chat, [])
  fail(new Error('disk full'))
  await update
  topic.releaseIfIdle()
  assert.deepEqual(topic.results.atlas.chat, [])
  api.saveRun = save
  await topic.saveAndGenerate()
  topic.releaseIfIdle()
  assert.equal(topic.corpus, undefined)
  await topic.load()
  assert.deepEqual(topic.results.atlas.chat, [])
})

test('Atlas chat finishes offscreen, detaches its listener and saves before unloading', async () => {
  const { topic } = await collectedTopic()
  let resolveReply, delta
  api.onChatDelta = (cb) => {
    delta = cb
    return () => { delta = null }
  }
  api.atlasChat = () => new Promise(resolve => { resolveReply = resolve })
  const send = topic.sendChat('More')
  const runId = topic.pendingChat.runId
  delta({ runId, text: 'partial' })
  delta({ runId, text: 'Answer', reset: true })
  delta({ runId, text: ' [P1]' })
  assert.equal(topic.pendingChat.text, 'Answer [P1]')
  topic.releaseIfIdle()
  assert.equal(topic.corpus, corpus)
  const chat = [...result.atlas.chat, { role: 'assistant', text: 'Done' }]
  resolveReply({ result: { ...structuredClone(result.atlas), chat }, view: {} })
  await send
  assert.equal(delta, null)
  assert.equal(topic.busy, false)
  assert.equal(topic.results.atlas.corpus, topic.corpus)
  topic.releaseIfIdle()
  await topic.load()
  assert.deepEqual(topic.results.atlas.chat, chat)
})

test('Library additions persist after regeneration and reapply PDF evidence without duplicate papers', async () => {
  const { db, topic } = await collectedTopic()
  api.matrixAddColumn = async (_, matrix) => matrix
  const paper = { id: 'new-paper', doi: '10.1234/a' }
  await topic.include(paper)
  await settle()
  assert.equal(db.get(meta.id).result.corpus.papers.length, 2)
  const insight = { paperId: 'alias', evidence: [{ page: 2, quote: 'verified evidence' }] }
  await topic.include({ ...paper, id: 'alias' }, insight)
  await settle()
  const saved = db.get(meta.id).result.corpus
  assert.equal(saved.papers.length, 2)
  assert.equal(saved.insights[paper.id].paperId, paper.id)
  assert.deepEqual(saved.insights[paper.id].evidence, insight.evidence)
})

test('Library additions preserve the active and saved topic if rebuilding or saving fails', async () => {
  for (const [operation, message] of [['fromSaved', 'Provider offline'], ['saveRun', 'Disk full']]) {
    const { db, topic } = await collectedTopic()
    const before = structuredClone(db.get(meta.id))
    const active = topic.results
    api.matrixAddColumn = async (_, matrix) => matrix
    api[operation] = async () => { throw new Error(message) }
    await assert.rejects(topic.include({ id: 'new' }), { message })
    assert.deepEqual(db.get(meta.id), before)
    assert.equal(topic.results, active)
    assert.equal(topic.corpus.papers.length, 1)
    assert.equal(topic.busy, false)
  }
})

test('topic chat sends active view, selected evidence, Brief and Matrix with turn-local model settings', async () => {
  const { topic } = await collectedTopic()
  topic.select('brief')
  topic.selectPaper('p1')
  topic.results.brief.sections = [{ heading: 'Evidence', body: 'Reported accuracy [P1]' }]
  topic.results.matrix.cells = { p1: { custom: '2026' } }
  const contexts = []
  api.onChatDelta = () => () => {}
  api.atlasChat = async (_, map, user, context) => {
    contexts.push(context)
    return { result: { ...map, chat: [...map.chat, { role: 'user', text: user }] }, view: {} }
  }
  await topic.sendChat('Compare P1', { model: 'test-model' })
  const first = contexts[0]
  assert.equal(first.view, 'brief')
  assert.equal(first.model, 'test-model')
  assert.equal(first.effort, undefined)
  assert.equal(first.paperId, 'p1')
  assert.equal(first.notebook.brief.sections[0].body, 'Reported accuracy [P1]')
  assert.equal(first.notebook.brief.corpus, undefined)
  assert.deepEqual(first.notebook.matrix.cells, { p1: { custom: '2026' } })
  assert.equal(first.notebookId, meta.id)
  topic.select('matrix')
  await topic.sendChat('Next question')
  assert.equal(contexts[1].view, 'matrix')
  assert.equal(contexts[1].model, undefined)
  assert.equal(topic.messages.at(-2).text, 'Compare P1')
})

test('chat survives a saved Brief without creating a placeholder Atlas', async () => {
  const { topic, db } = await collectedTopic()
  delete topic.results.atlas
  topic.select('brief')
  api.onChatDelta = () => () => {}
  api.atlasChat = async (_, map, user, context) => {
    assert.equal(context.hasAtlas, false)
    return { result: { ...map, chat: [{ role: 'user', text: user }] }, view: {} }
  }
  await topic.sendChat('Review this')
  assert.equal(db.get(meta.id).result.views.atlas, undefined)
  topic.releaseIfIdle()
  await topic.load()
  assert.equal(topic.messages[0].text, 'Review this')
  await topic.generate('atlas')
  assert.equal(topic.results.atlas.chat[0].text, 'Review this')
})

test('fullscreen chat keeps the last research selection and yields to views and updates', async () => {
  const { topic } = await collectedTopic()
  topic.select('brief')
  topic.chatSelection.brief = () => ({ visibleSections: ['Findings'] })
  topic.setChatFullscreen(true)
  delete topic.chatSelection.brief
  assert.equal(topic.chatFullscreen, true)
  let context
  api.onChatDelta = () => () => {}
  api.atlasChat = async (_, map, user, input) => {
    context = input
    return { result: map, view: {} }
  }
  await topic.sendChat('Explain this section')
  assert.equal(context.view, 'brief')
  assert.equal(context.fullscreen, true)
  assert.match(context.selection, /"visibleSections":\["Findings"\]/)
  topic.showUpdates()
  assert.equal(topic.chatFullscreen, false)
  topic.setChatFullscreen(true)
  assert.equal(topic.updates, null)
  topic.select('matrix')
  assert.equal(topic.chatFullscreen, false)
  assert.equal(topic.active, 'matrix')
})

test('Matrix expansion during chat replaces stale action confirmations in saved history', async () => {
  const { topic } = await collectedTopic()
  let finish
  api.onChatDelta = () => () => {}
  api.atlasChat = (_, map, user) => new Promise(resolve => {
    finish = () => resolve({ result: { ...map, removed: ['p1'], chat: [
      { role: 'user', text: user }, { role: 'assistant', text: 'Done.', changes: ['Removed 1 node'] },
    ] }, view: {} })
  })
  const turn = topic.sendChat('Remove P1')
  await topic.update('matrix', { ...result.matrix, corpus: { ...corpus, papers: [...corpus.papers, { id: 'p2' }] } })
  await settle()
  finish()
  await turn
  topic.releaseIfIdle()
  await topic.load()
  assert.equal(topic.messages.at(-1).changes, undefined)
  assert.match(topic.messages.at(-1).text, /couldn’t apply/)
  assert.equal(topic.corpus.papers.length, 2)
  assert.deepEqual(topic.results.atlas.removed ?? [], [])
})

test('retrying a failed chat save does not launch missing research jobs', async () => {
  const { topic, calls } = await collectedTopic()
  delete topic.results.matrix
  topic.setChatFullscreen(true)
  const save = api.saveRun
  api.saveRun = async () => { throw new Error('Disk full') }
  await topic.clearChat()
  assert.match(topic.errors.save, /Disk full/)
  api.saveRun = save
  await topic.save()
  assert.equal(topic.errors.save, undefined)
  assert.deepEqual(calls, ['collect', ...views])
})

test('a failed chat save preserves a pending expansion rebuild until the next successful write', async () => {
  const { topic, calls } = await collectedTopic()
  const save = api.saveRun
  api.saveRun = async () => { throw new Error('Disk full') }
  await topic.update('matrix', { ...result.matrix, corpus: { ...corpus, papers: [...corpus.papers, { id: 'p2' }] } })
  await topic.clearChat()
  assert.match(topic.errors.save, /Disk full/)
  api.saveRun = save
  await topic.save()
  await settle()
  assert.deepEqual(calls, ['collect', ...views, 'atlas', 'brief'])
  assert.deepEqual(topic.messages, [])
  assert.equal(topic.errors.save, undefined)
})

function proposing(topic, change) {
  const proposal = { id: 'x1', change, summary: 'Change', status: 'pending' }
  const chat = [{ role: 'user', text: 'Please' }, { role: 'assistant', text: 'Proposed.', proposals: [proposal] }]
  topic.results.atlas = { ...topic.results.atlas, chat }
}

test('proposals change nothing until confirmed, and dismissals are saved', async () => {
  const { topic, db } = await collectedTopic()
  topic.results.brief.sections = [{ heading: 'Evidence', body: 'Old.' }]
  proposing(topic, { op: 'edit_brief', section: 'Evidence', index: 0, base: sectionVersion({ heading: 'Evidence', body: 'Old.' }), mode: 'append', text: 'New [P1].' })
  assert.equal(topic.results.brief.sections[0].body, 'Old.')
  await topic.resolveProposal('x1', true)
  assert.equal(topic.results.brief.sections[0].body, 'Old.\n\nNew [P1].')
  assert.equal(topic.messages.at(-1).proposals[0].status, 'applied')
  assert.deepEqual(topic.messages.at(-1).changes, ['Edited the Brief section “Evidence”'])
  assert.equal(db.get(meta.id).result.views.brief.sections[0].body, 'Old.\n\nNew [P1].')
  await topic.resolveProposal('x1', true)
  assert.equal(topic.results.brief.sections[0].body, 'Old.\n\nNew [P1].')

  proposing(topic, { op: 'remove', nodes: ['P1'] })
  api.atlasApply = async () => { throw new Error('must not run') }
  await topic.resolveProposal('x1', false)
  assert.equal(topic.messages.at(-1).proposals[0].status, 'dismissed')
  assert.equal(db.get(meta.id).result.views.atlas.chat.at(-1).proposals[0].status, 'dismissed')
})

test('confirmed Atlas and Matrix proposals run through their existing pipelines', async () => {
  const { topic } = await collectedTopic()
  proposing(topic, { op: 'remove', nodes: ['P1'] })
  const sent = []
  api.atlasApply = async (_, map, change) => {
    sent.push(change)
    return { result: { ...map, nodes: [], removed: ['p1'] }, view: { select: 'topic' }, change: 'Removed 1 node', changed: true }
  }
  await topic.resolveProposal('x1', true)
  assert.deepEqual(sent, [{ op: 'remove', nodes: ['P1'] }])
  assert.deepEqual(topic.results.atlas.removed, ['p1'])
  assert.equal(topic.messages.at(-1).proposals[0].status, 'applied')
  assert.deepEqual(topic.messages.at(-1).changes, ['Removed 1 node'])
  assert.deepEqual(topic.chatView, { select: 'topic' })
  assert.equal(topic.applying, null)

  proposing(topic, { op: 'add_matrix_column', label: 'Size', question: 'How big?' })
  api.matrixAddColumn = async (_, matrix, label, question) => ({ ...matrix, columns: [...matrix.columns, { id: 'size', label, question, builtIn: false }] })
  await topic.resolveProposal('x1', true)
  assert.equal(topic.results.matrix.columns.at(-1).label, 'Size')
  assert.equal(topic.messages.at(-1).proposals[0].status, 'applied')

  proposing(topic, { op: 'add_papers', query: 'more', count: 3 })
  api.atlasApply = async (_, map) => ({ result: map, view: {}, change: 'No new papers found for “more”', changed: false })
  await topic.resolveProposal('x1', true)
  assert.equal(topic.messages.at(-1).proposals[0].status, 'failed')
  assert.match(topic.messages.at(-1).proposals[0].note, /No new papers/)

  proposing(topic, { op: 'add_papers', query: 'more', count: 3 })
  api.atlasApply = async () => { throw new Error('Provider offline') }
  await topic.resolveProposal('x1', true)
  assert.equal(topic.messages.at(-1).proposals[0].status, 'failed')
  assert.match(topic.messages.at(-1).proposals[0].note, /Provider offline/)
})

test('an in-flight proposal cannot be cleared or overwritten by another turn', async () => {
  const { topic, db } = await collectedTopic()
  proposing(topic, { op: 'add_matrix_column', label: 'Size', question: 'How big?' })
  let finish
  const writes = []
  const save = api.saveRun
  api.saveRun = async (m, r) => { writes.push(structuredClone(r)); await save(m, r) }
  api.matrixAddColumn = (_, matrix) => new Promise(resolve => {
    finish = () => resolve({ ...matrix, columns: [...matrix.columns, { id: 'size', label: 'Size' }] })
  })
  const apply = topic.resolveProposal('x1', true)
  await topic.clearChat()
  await topic.resolveProposal('x1', false)
  await topic.sendChat('Wait')
  assert.equal(topic.pendingChat, null)
  assert.equal(topic.messages.at(-1).proposals[0].status, 'pending')
  finish()
  await apply
  assert.equal(writes.length, 1)
  assert.equal(db.get(meta.id).result.views.matrix.columns.at(-1).label, 'Size')
  assert.equal(writes[0].views.atlas.chat.at(-1).proposals[0].status, 'applied')
})

const editOf = (brief, index, mode, text) => ({ op: 'edit_brief', section: brief.sections[index].heading, index, base: sectionVersion(brief.sections[index]), mode, text })
const bodies = (topic) => topic.results.brief.sections.map((s) => s.body)

async function accept(topic, change) {
  proposing(topic, change)
  await topic.resolveProposal('x1', true)
  return topic.messages.at(-1).proposals[0]
}

test('a Brief edit changes exactly the proposed duplicate section and refuses stale or untracked proposals', async () => {
  const { topic, db } = await collectedTopic()
  topic.results.brief = { ...topic.results.brief, sections: [{ heading: 'Methods', body: 'First.' }, { heading: 'Methods', body: 'Second.' }], paperKeys: { P1: 'p1' } }
  const original = structuredClone(topic.results.brief)
  assert.equal((await accept(topic, editOf(original, 1, 'replace', 'Rewritten second [P1].'))).status, 'applied')

  const staleAppend = await accept(topic, editOf(original, 1, 'append', 'Stale addition.'))
  assert.equal(staleAppend.status, 'failed')

  assert.equal((await accept(topic, { ...editOf(original, 0, 'append', 'x'), section: 'Results' })).status, 'failed')
  assert.equal((await accept(topic, { ...editOf(original, 0, 'append', 'x'), index: 7 })).status, 'failed')
  const legacy = await accept(topic, { op: 'edit_brief', section: 'Methods', mode: 'replace', text: 'Guess.' })
  assert.equal(legacy.status, 'failed')
  assert.match(legacy.note, /out of date/)

  const saved = db.get(meta.id).result
  assert.deepEqual(saved.views.brief.sections.map((s) => s.body), ['First.', 'Rewritten second [P1].'])
  assert.equal(saved.briefEdits.length, 1)
  assert.deepEqual({ ...saved.briefEdits[0], id: undefined, base: undefined, result: undefined },
    { id: undefined, proposal: 'x1', heading: 'Methods', occurrence: 1, mode: 'replace', text: 'Rewritten second [P1].', cites: { P1: 'p1' }, base: undefined, result: undefined, status: 'applied' })
})

test('accepted Brief edits are reapplied after a Matrix expansion, and conflicts stay visible until restored or discarded', async () => {
  const { topic, db } = await collectedTopic()
  const generated = {
    title: 'Brief', paperKeys: { P1: 'p1' },
    sections: [{ heading: 'Intro', body: 'Generated intro.' }, { heading: 'Methods', body: 'Generated methods.' }, { heading: 'Methods', body: 'More methods.' }],
  }
  topic.results.brief = { ...structuredClone(generated), corpus: topic.corpus }
  await accept(topic, editOf(generated, 0, 'append', 'My note [P1].'))
  await accept(topic, editOf(generated, 2, 'replace', 'My methods.'))
  const pending = editOf(topic.results.brief, 0, 'replace', 'Never confirmed.')
  assert.deepEqual(bodies(topic), ['Generated intro.\n\nMy note [P1].', 'Generated methods.', 'My methods.'])

  let rebuilt = {
    title: 'Brief', paperKeys: { P1: 'p1', P2: 'p2' },
    sections: [{ heading: 'Intro', body: 'Regenerated intro [P2].' }, { heading: 'Methods', body: 'Generated methods.' }, { heading: 'Methods', body: 'More methods.' }],
  }
  api.fromSaved = async (_, id, view) => (view === 'brief' ? structuredClone(rebuilt) : structuredClone(withoutCorpusOf(result[view])))
  api.matrixAddColumn = async (_, matrix) => matrix
  const expanded = { ...topic.corpus, papers: [...topic.corpus.papers, { id: 'p2' }] }
  await topic.update('matrix', { ...topic.results.matrix, corpus: expanded })
  await settle()
  await settle()
  assert.deepEqual(bodies(topic), ['Regenerated intro [P2].\n\nMy note [P1].', 'Generated methods.', 'My methods.'])
  assert.deepEqual(topic.briefConflicts, [])
  assert.deepEqual(db.get(meta.id).result.views.brief.sections.map((s) => s.body), bodies(topic))
  const refused = await accept(topic, pending)
  assert.equal(refused.status, 'failed')
  assert.match(refused.note, /changed after this edit was proposed/)
  assert.equal(bodies(topic)[0], 'Regenerated intro [P2].\n\nMy note [P1].')

  rebuilt = {
    title: 'Brief', paperKeys: { P1: 'p3', P2: 'p1', P3: 'p2' },
    sections: [{ heading: 'Intro', body: 'Third intro.' }, { heading: 'Methods', body: 'Generated methods.' }, { heading: 'Methods', body: 'Rebuilt methods.' }],
  }
  const reopened = library([db.get(meta.id).meta], () => {})[0]
  await reopened.load()
  await reopened.update('matrix', { ...reopened.results.matrix, corpus: { ...reopened.corpus, papers: [...reopened.corpus.papers, { id: 'p3' }] } })
  await settle()
  await settle()
  assert.deepEqual(bodies(reopened), ['Third intro.\n\nMy note [P2].', 'Generated methods.', 'Rebuilt methods.'])
  assert.deepEqual(reopened.briefConflicts.map((e) => [e.heading, e.occurrence, e.text]), [['Methods', 1, 'My methods.']])
  assert.match(reopened.briefConflicts[0].reason, /rewritten/)
  assert.deepEqual(db.get(meta.id).result.briefEdits.filter((e) => e.status === 'conflict').length, 1)

  await reopened.restoreBriefEdit(reopened.briefConflicts[0].id)
  assert.deepEqual(bodies(reopened), ['Third intro.\n\nMy note [P2].', 'Generated methods.', 'My methods.'])
  assert.deepEqual(reopened.briefConflicts, [])
  assert.deepEqual(db.get(meta.id).result.views.brief.sections.map((s) => s.body), bodies(reopened))
})

const withoutCorpusOf = ({ corpus: _, ...view }) => view

test('Library additions rebuild the Brief with accepted edits, and discarded conflicts are dropped', async () => {
  const { topic, db } = await collectedTopic()
  const generated = { title: 'Brief', paperKeys: { P1: 'p1' }, sections: [{ heading: 'Intro', body: 'Intro.' }, { heading: 'Gaps', body: 'Gaps.' }] }
  topic.results.brief = { ...structuredClone(generated), corpus: topic.corpus }
  await accept(topic, editOf(generated, 0, 'append', 'Added [P1].'))
  await accept(topic, editOf(generated, 1, 'replace', 'My gaps.'))
  api.matrixAddColumn = async (_, matrix) => matrix
  api.fromSaved = async (_, id, view) =>
    view === 'brief' ? { title: 'Brief', paperKeys: { P1: 'p1', P2: 'new' }, sections: [{ heading: 'Intro', body: 'Intro.' }] } : structuredClone(withoutCorpusOf(result[view]))
  await topic.include({ id: 'new' })
  assert.deepEqual(bodies(topic), ['Intro.\n\nAdded [P1].'])
  assert.deepEqual(topic.briefConflicts.map((e) => [e.heading, e.reason]), [['Gaps', 'The rebuilt Brief no longer has this section.']])
  assert.equal(db.get(meta.id).result.briefEdits.length, 2)
  await topic.discardBriefEdit(topic.briefConflicts[0].id)
  assert.deepEqual(topic.briefConflicts, [])
  assert.deepEqual(db.get(meta.id).result.briefEdits.map((e) => e.heading), ['Intro'])
  assert.deepEqual(bodies(topic), ['Intro.\n\nAdded [P1].'])
})

test('Brief reconciliation keeps later edits of a conflicting section aside and never drops a cited paper silently', () => {
  const brief = { paperKeys: { P1: 'a', P2: 'b' }, sections: [{ heading: 'S', body: 'Base.' }] }
  const v = (body) => sectionVersion({ heading: 'S', body })
  const edits = [
    { id: '1', heading: 'S', occurrence: 0, mode: 'replace', text: 'Mine.', cites: {}, base: v('Old.'), result: v('Mine.'), status: 'applied' },
    { id: '2', heading: 'S', occurrence: 0, mode: 'append', text: 'More [P1].', cites: { P1: 'a' }, base: v('Mine.'), result: v('Mine.\n\nMore [P1].'), status: 'applied' },
    { id: '3', heading: 'S', occurrence: 1, mode: 'append', text: 'Missing.', cites: {}, base: 'x', result: 'y', status: 'applied' },
  ]
  const out = reconcileBrief(brief, edits)
  assert.equal(out.brief.sections[0].body, 'Base.')
  assert.deepEqual(out.edits.map((e) => e.status), ['conflict', 'conflict', 'conflict'])
  assert.match(out.edits[1].reason, /earlier edit/)
  assert.equal(edits[0].status, 'applied')

  const gone = reconcileBrief({ paperKeys: { P1: 'b' }, sections: [{ heading: 'S', body: 'Base.' }] }, [edits[1]])
  assert.equal(gone.edits[0].status, 'conflict')
  assert.match(gone.edits[0].reason, /no longer in the Brief/)
  const once = reconcileBrief({ paperKeys: { P1: 'a' }, sections: [{ heading: 'S', body: 'Mine.' }] }, [edits[1]])
  const twice = reconcileBrief({ ...once.brief }, once.edits)
  assert.equal(twice.brief.sections[0].body, 'Mine.\n\nMore [P1].')
})

test('default columns fill the first Matrix once, survive a failure, and stay removed after a rebuild', async () => {
  const { db, topic } = setup()
  topic.defaultColumns = [{ label: 'Sample size', question: 'How many?' }]
  api.collectCorpus = async (_, __, years) => {
    assert.equal(years, 5)
    return corpus
  }
  const base = api.fromSaved
  api.fromSaved = async (id, source, view) => view === 'matrix' ? { columns: [{ id: 'tldr', label: 'TL;DR', question: '', builtIn: true }], cells: {} } : base(id, source, view)
  let fail = true
  const asked = []
  api.matrixAddColumn = async (_, matrix, label, question) => {
    if (fail) throw new Error('Rate limited')
    asked.push(label)
    return { ...matrix, columns: [...matrix.columns, { id: 'c1', label, question, builtIn: false }] }
  }
  topic.years = 5
  await topic.collect()
  await settle()
  await settle()
  assert.match(topic.errors.matrix, /Rate limited/)
  assert.equal(db.get('new').result.customColumns[0].label, 'Sample size') // kept for the retry
  fail = false
  await topic.generate('matrix')
  assert.deepEqual(asked, ['Sample size'])
  assert.equal(db.get('new').result.customColumns, undefined)

  // Removing the column is final: a later expansion does not bring the default back.
  const matrix = topic.results.matrix
  await topic.update('matrix', { ...matrix, columns: matrix.columns.filter(c => c.builtIn) })
  await topic.includeAll([{ paper: { id: 'p2' } }])
  assert.deepEqual(asked, ['Sample size'])
  assert.ok(topic.results.matrix.columns.every(c => c.builtIn))
})

test('a schedule requested during the initial search waits for its save, and later ones apply at once', async () => {
  const { db, topic } = setup()
  let finish
  api.collectCorpus = () => new Promise(resolve => finish = () => resolve(corpus))
  const ran = []
  const collecting = topic.collect()
  topic.whenSaved(() => ran.push(db.has('new')))
  assert.deepEqual(ran, [])
  finish()
  await collecting
  assert.deepEqual(ran, [true])
  topic.whenSaved(() => ran.push('now'))
  assert.deepEqual(ran, [true, 'now'])
})

test('only the initial research run counts as researching, not later chat or failed searches', async () => {
  const { topic } = setup()
  const collect = api.collectCorpus
  api.collectCorpus = async () => { throw new Error('offline') }
  await topic.collect()
  assert.equal(topic.researching, false)
  api.collectCorpus = collect
  const base = api.fromSaved
  let finish
  api.fromSaved = (id, source, view) => view === 'brief' ? new Promise(resolve => finish = () => resolve(base(id, source, view))) : base(id, source, view)
  const retry = topic.collect()
  assert.equal(topic.researching, true)
  await retry
  await settle()
  assert.equal(topic.researching, true) // the Brief is still being written
  finish()
  await settle()
  await settle()
  assert.equal(topic.researching, false)

  let reply
  api.onChatDelta = () => () => {}
  api.atlasChat = () => new Promise((_, reject) => reply = reject)
  const chat = topic.sendChat('Question')
  assert.equal(topic.busy, true)
  assert.equal(topic.researching, false)
  reply(new Error('Cancelled'))
  await chat
})
