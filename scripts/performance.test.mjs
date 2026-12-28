import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import { loadModule, tempDir } from './test-support.mjs'

// These guard behaviour that keeps the app fast, without timing anything.

test('streamed Markdown blocks render exactly like the whole text at every step', () => {
  const { streamBlocks } = loadModule('../renderer/src/lib/streamBlocks.ts')
  const text = [
    '# Title', '', 'First paragraph with **bold** [1](#cite-P1).', '', '- one', '', '- two', '', '  still two', '', 'After the list.', '',
    '1. first', '', '2. second', '', '```js', 'const a = 1', '', 'const b = 2', '```', '', '~~~', '```', '', 'inside', '~~~', '',
    '> quote', '', '> another', '', '---', '', 'Setext', '===', '', '    indented code', '', 'Last *paragraph*.',
  ].join('\n')
  const html = parts => renderToStaticMarkup(createElement(Fragment, null, parts.map((p, i) => createElement(Markdown, { key: i }, p)))).replace(/\n/g, '')
  for (let end = 0; end <= text.length; end++) {
    const partial = text.slice(0, end)
    const blocks = streamBlocks(partial)
    assert.equal(blocks.join(''), partial)
    assert.equal(html(blocks), html([partial]), JSON.stringify(partial.slice(-30)))
  }
  const blocks = streamBlocks(text)
  assert.ok(blocks.length > 6)
  // Text that arrives later never changes a finished block, so its memoized render is reused.
  assert.deepEqual(streamBlocks(text + ' More.\n\nNext').slice(0, blocks.length - 1), blocks.slice(0, -1))
})

test('a fence inside a list item, or inline backticks, never splits a later code block', () => {
  const { streamBlocks } = loadModule('../renderer/src/lib/streamBlocks.ts')
  const code = '```\na\n\nb\n```\n\n'
  for (const before of ['- ```js\n  x\n  ```\n\n', '1. step\n\n   ```\n   x\n\n   y\n   ```\n\n', '- ```js\n  never closed\n\n', '```inline``` text\n\n']) {
    assert.deepEqual(streamBlocks(before + code + 'End'), [before, code, 'End'], before)
  }
})

test('snowballing keeps every column inside one request limit', async () => {
  const paper = i => ({ id: 'n' + i, title: 'T', abstract: 'x'.repeat(90), authors: [], concepts: [] })
  const { snowball } = loadModule('pipelines/matrix.ts', { '../store': {}, '../llm/client': {},
    './openalex': { referencesOf: async () => Array.from({ length: 12 }, (_, i) => paper(i)) } })
  let active = 0, peak = 0
  const brain = {
    parallel: 3,
    extract: async () => [],
    answerColumn: async (question, keyed) => {
      peak = Math.max(peak, ++active)
      await sleep(2)
      active--
      return keyed.map(k => ({ paperKey: k.key, answer: question + k.paper.id }))
    },
  }
  const columns = ['a', 'b', 'c', 'd'].map(id => ({ id, label: id, question: id, builtIn: false }))
  const result = { corpus: { topic: 'T', queries: [], insights: {}, papers: [{ ...paper('seed'), id: 'seed', openAlexId: 'W1' }] }, columns, cells: {} }
  const out = await snowball({ brain, signal: new AbortController().signal, emit() {} }, result, 'seed', 'references')
  assert.equal(peak, 3)
  for (let i = 0; i < 12; i++) for (const c of 'abcd') assert.equal(out.cells['n' + i][c], c + 'n' + i)
})

test('a saved Brief that names a missing paper still opens', t => {
  const previous = globalThis.window
  globalThis.window = { knowiz: { platform: 'darwin' } }
  t.after(() => { globalThis.window = previous })
  const { Brief } = loadModule('../renderer/src/prototypes/Brief.tsx', { '@/components/Follow': { FollowCard: () => null } })
  const paper = { id: 'a', title: 'Known paper', abstract: '', authors: ['A'], concepts: [], year: 2020 }
  const result = { corpus: { topic: 'T', queries: [], insights: {}, papers: [paper] }, paperKeys: { P1: 'a' }, title: 'Title', dek: '', keyTakeaways: [], sections: [],
    openProblems: [], timeline: [{ year: 2020, event: 'E', paperIds: ['a', undefined] }], methodComparison: [], readingPath: [{ why: 'bogus' }, { paperId: 'a', why: 'start here' }] }
  const html = renderToStaticMarkup(createElement(Brief, { result, topic: { meta: { id: 't' }, briefConflicts: [], selectPaper() {} } }))
  assert.match(html, /start here/)
  assert.doesNotMatch(html, /bogus/)
})

test('citations in every Brief field are shown as chips and listed as references', t => {
  const previous = globalThis.window
  globalThis.window = { knowiz: { platform: 'darwin' } }
  t.after(() => { globalThis.window = previous })
  const { Brief } = loadModule('../renderer/src/prototypes/Brief.tsx', { '@/components/Follow': { FollowCard: () => null } })
  const papers = [1, 2, 3, 4, 5].map(n => ({ id: 'id' + n, title: 'Paper ' + n, abstract: '', authors: [{ id: 'a', name: 'A' }], concepts: [], year: 2020 }))
  const result = { corpus: { topic: 'T', queries: [], insights: {}, papers }, paperKeys: { P1: 'id1', P2: 'id2', P3: 'id3', P4: 'id4', P5: 'id5' }, title: 'Title [P1]', dek: 'Intro. [P1,\nP2]',
    keyTakeaways: [], sections: [{ heading: 'Early work [P5]', body: 'Text.' }], openProblems: ['Unknown. [P3]'], timeline: [{ year: 2020, event: 'Event. [P1]', paperIds: ['id1'] }],
    methodComparison: [{ approach: 'X [P1]', bestFor: 'This. [P1]', tradeoffs: 'That. [P2]', paperIds: ['id1'] }], readingPath: [{ paperId: 'id1', why: 'Start here. [P1]' }] }
  const html = renderToStaticMarkup(createElement(Brief, { result, topic: { meta: { id: 't' }, briefConflicts: [], selectPaper() {} } }))
  assert.doesNotMatch(html, /\[P\d/)
  const [body, references] = html.split('id="refs"')
  assert.match(references, /Paper 1.*Paper 2.*Paper 3.*Paper 5/)
  assert.doesNotMatch(references, /Paper 4/)
  // The timeline does not repeat a paper its sentence already cites, and buttons are never nested.
  assert.equal(body.split('id="timeline"')[1].split('</ol>')[0].match(/<button/g).length, 1)
  assert.doesNotMatch(html, /<button(?:(?!<\/button>).)*<button/)
})

test('a saved Brief that cites a paper missing from its set still opens', t => {
  const previous = globalThis.window
  globalThis.window = { knowiz: { platform: 'darwin' } }
  t.after(() => { globalThis.window = previous })
  const { Brief } = loadModule('../renderer/src/prototypes/Brief.tsx', { '@/components/Follow': { FollowCard: () => null } })
  const paper = { id: 'a', title: 'Known paper', abstract: '', authors: [{ id: 'a', name: 'A' }], concepts: [], year: 2020 }
  const result = { corpus: { topic: 'T', queries: [], insights: {}, papers: [paper] }, paperKeys: { P1: 'gone', P2: 'a' }, title: 'Title', dek: 'Intro. [P1] [P9]',
    keyTakeaways: [], sections: [], openProblems: ['Unknown. [P1]'], timeline: [], methodComparison: [], readingPath: [{ paperId: 'a', why: 'Read. [P1, P1]' }] }
  const html = renderToStaticMarkup(createElement(Brief, { result, topic: { meta: { id: 't' }, briefConflicts: [], selectPaper() {} } }))
  assert.match(html, /<sup class="text-faint">P1<\/sup>/)
  assert.match(html.split('id="refs"')[1], /Known paper/)
})

test('a Brief lists only visible citations and names every contents entry', t => {
  const previous = globalThis.window
  globalThis.window = { knowiz: { platform: 'darwin' } }
  t.after(() => { globalThis.window = previous })
  let contents
  const { Brief } = loadModule('../renderer/src/prototypes/Brief.tsx', { '@/components/Follow': { FollowCard: () => null },
    '@/components/BriefContents': { ContentsRail: ({ items }) => { contents = items; return null } } })
  const paper = { id: 'a', title: 'Hidden citation', abstract: '', authors: [{ id: 'a', name: 'A' }], concepts: [], year: 2020 }
  const result = { corpus: { topic: 'T', queries: [], insights: {}, papers: [paper, { ...paper, id: 'b', title: 'Shown citation' }] }, paperKeys: { P1: 'a', P2: 'b', P3: 'gone' }, title: 'Title', dek: 'Intro.',
    keyTakeaways: [], sections: [{ heading: '[P2]', body: 'Text.' }, { heading: '[P2] Early work', body: 'Text.' }], openProblems: [], timeline: [], methodComparison: [], readingPath: [{ paperId: 'gone', why: 'Not shown. [P1]' }] }
  const html = renderToStaticMarkup(createElement(Brief, { result, topic: { meta: { id: 't' }, briefConflicts: [], selectPaper() {} } }))
  const references = html.split('id="refs"')[1]
  assert.match(references, /Shown citation/)
  assert.doesNotMatch(references, /Hidden citation/)
  assert.deepEqual(contents.filter(item => item.id.startsWith('section-')).map(item => item.label), ['Section 1', 'Early work'])
})

test('streamed chat keeps every piece but redraws at a bounded rate', async t => {
  const api = {}
  const previous = globalThis.window
  globalThis.window = { knowiz: api }
  t.after(() => { globalThis.window = previous })
  const { Topic } = loadModule('../renderer/src/lib/topics.ts')
  const topic = new Topic({ id: 'a', topic: 'T', prototype: 'topic', createdAt: 1, paperCount: 0 }, () => {})
  topic.corpus = { topic: 'T', papers: [], insights: {}, queries: [] }
  assert.equal(topic.messages, topic.messages) // a stable empty list, so the thread can skip
  let delta, finish, redraws = 0
  Object.assign(api, {
    onChatDelta: cb => { delta = cb; return () => {} },
    atlasChat: () => new Promise(resolve => { finish = resolve }),
    saveRun: async () => {},
  })
  const send = topic.sendChat('Question')
  topic.subscribeChat(() => redraws++)
  const { runId } = topic.pendingChat
  for (let i = 0; i < 500; i++) delta({ runId, text: 'x' })
  assert.equal(topic.pendingChat.text.length, 500)
  assert.ok(redraws <= 2, `${redraws} redraws`)
  await sleep(80)
  assert.ok(redraws >= 1 && redraws <= 3, `${redraws} redraws`) // the last pieces are drawn without waiting for more
  finish({ result: { corpus: topic.corpus, chat: [] }, view: {} })
  await send
  const settled = redraws
  await sleep(60)
  assert.equal(redraws, settled)
  assert.equal(topic.pendingChat, null)
})

test('Atlas asks for entities and themes together, once each', { timeout: 5000 }, async () => {
  const { runAtlas } = loadModule('pipelines/atlas.ts', { '../store': {}, '../llm/client': {} })
  const calls = []
  let release
  const both = new Promise(resolve => { release = resolve })
  const call = (name, value) => async () => {
    if (calls.push(name) === 2) release()
    await both // deadlocks if one request waits for the other
    return value
  }
  const brain = { canonicalise: call('entities', []), themes: call('themes', { overview: 'o', themes: [] }) }
  const savedCorpus = { topic: 'T', queries: [], papers: [], insights: {} }
  const result = await runAtlas({ savedCorpus, brain, signal: new AbortController().signal, emit() {} }, 'T')
  assert.equal(result.overview, 'o')
  assert.deepEqual(calls.sort(), ['entities', 'themes'])
})

test('update counts are read once and refreshed after each change', async t => {
  const dir = tempDir(t)
  const { FollowStore } = loadModule('follow/store.ts')
  const store = new FollowStore(dir)
  const edition = (id, extra) => ({ id, topicId: 'a', kind: 'updates', status: 'done', startedAt: 1, finishedAt: 2, unread: true, papers: [{}, {}], ...extra })
  store.addEdition(edition('one'))
  store.addEdition(edition('two', { status: 'running', unread: false, papers: [] }))
  const first = store.digest('a')
  assert.deepEqual([first.unread, first.newPapers, first.editions, first.latest.id, first.interrupted], [1, 2, 2, 'one', ['two']])
  await rm(join(dir, 'updates', 'a.json'))
  assert.equal(store.digest('a'), first) // served without reading the file again
  store.addEdition(edition('three'))
  assert.equal(store.digest('a').latest.id, 'three')
  store.updateEdition('a', 'three', e => ({ ...e, unread: false }))
  assert.equal(store.digest('a').unread, 0)
  store.removeEditions('a')
  assert.equal(store.digest('a').editions, 0)
})
