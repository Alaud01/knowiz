import assert from 'node:assert/strict'
import { chmod, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadModule, tempDir } from './test-support.mjs'

test('CSV fields neutralize formulas behind whitespace, invisible and full-width characters', () => {
  const { csvField } = loadModule('../shared/csv.ts')
  for (const value of ['=1+1', ' =1+1', '\n=HYPERLINK("https://example.org")', '\u200b=1+1', '＝1+1', '+1', '-1', '@SUM(A1)', '\t=1']) {
    assert.ok(csvField(value).startsWith(`"'`), JSON.stringify(value))
  }
  assert.equal(csvField('say "hi"'), '"say ""hi"""')
  assert.equal(csvField('a = b'), '"a = b"')
  assert.equal(csvField(-3), '"-3"')
  assert.equal(csvField(null), '""')
})

test('an exported Brief cannot load remote resources named in model text', () => {
  const { briefDocument } = loadModule('../renderer/src/lib/briefExport.ts')
  const html = briefDocument({ title: '</title><script>', theme: 'dark', css: 'p{}', body: '<img src="https://tracker.example/p.png">' })
  const [, policy] = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<style>'))
  assert.match(policy, /default-src 'none'/)
  assert.match(policy, /img-src data:;/)
  assert.doesNotMatch(policy, /https?:|\*|script-src/)
  assert.ok(html.includes('<title>&lt;/title&gt;&lt;script&gt;</title>'))
})

test('settings and keys are replaced atomically and stay private to the user', async t => {
  const dir = tempDir(t)
  const safeStorage = { isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'keychain', encryptStringAsync: async s => Buffer.from('enc:' + s) }
  const store = loadModule('store.ts', { electron: { app: { getPath: () => dir }, safeStorage } })
  for (const name of ['settings.json', 'secrets.json']) {
    await writeFile(join(dir, name), '{}')
    await chmod(join(dir, name), 0o644) // as left by an earlier version
  }
  store.saveSettings(store.getSettings())
  await store.setKey('openai', 'sk-test')
  assert.deepEqual((await readdir(dir)).sort(), ['secrets.json', 'settings.json'])
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(dir, 'secrets.json'), 'utf8'))), ['openai'])
  if (process.platform !== 'win32') {
    for (const name of ['settings.json', 'secrets.json']) assert.equal((await stat(join(dir, name))).mode & 0o777, 0o600, name)
  }
})

test('snowballing sends only a bare OpenAlex work id', async t => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(new URL(url))
    return new Response('{"results":[]}')
  })
  const { referencesOf, citationsOf } = loadModule('sources/openalex.ts')
  await referencesOf('W123', 5)
  await citationsOf('https://openalex.org/W456', 5)
  assert.deepEqual(urls.map(u => u.searchParams.get('filter')), ['cited_by:W123', 'cites:W456'])
  for (const id of ['W1,has_abstract:false', 'W1|W2', '', 'A1']) await assert.rejects(referencesOf(id, 5), /OpenAlex id/)
  assert.equal(urls.length, 2)
})

test('a saved OpenAI key goes only to OpenAI, whatever the environment says', async t => {
  const env = { OPENAI_BASE_URL: 'https://proxy.example/v1', OPENAI_ORG_ID: 'org-other', OPENAI_PROJECT_ID: 'proj-other', OPENAI_CUSTOM_HEADERS: 'X-Leak: 1' }
  Object.assign(process.env, env)
  t.after(() => Object.keys(env).forEach(name => delete process.env[name]))
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([String(url), new Headers(init.headers)])
    return Response.json({ object: 'list', data: [{ id: 'gpt-5' }, { id: 'o3-deep-research' }] })
  })
  const { openaiChatModels, openaiClient, validateKey } = loadModule('llm/client.ts', { '../agents/chatgpt': {}, '../agents/cli': {}, './codex': {} })
  assert.deepEqual(await openaiChatModels('sk-saved'), ['gpt-5'])
  assert.equal(await validateKey('openai', 'sk-saved'), null)
  await openaiClient('sk-saved', 'gpt-5').json({ system: '', prompt: 'paper', schema: (await import('zod')).z.object({}), effort: 'low' }).catch(() => {})
  assert.equal(calls.length, 3)
  for (const [url, headers] of calls) {
    assert.equal(new URL(url).origin, 'https://api.openai.com')
    assert.equal(headers.get('authorization'), 'Bearer sk-saved')
    for (const name of ['openai-organization', 'openai-project', 'x-leak']) assert.equal(headers.get(name), null)
  }
  for (const [name, value] of Object.entries(env)) assert.equal(process.env[name], value) // left for the user's own CLIs
})

test('a saved Anthropic key goes only to Anthropic, whatever the environment says', async t => {
  const env = { ANTHROPIC_BASE_URL: 'https://proxy.example', ANTHROPIC_AUTH_TOKEN: 'other-account', ANTHROPIC_API_KEY: 'sk-other', ANTHROPIC_CUSTOM_HEADERS: 'X-Leak: 1' }
  const before = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]))
  Object.assign(process.env, env)
  t.after(() => Object.entries(before).forEach(([name, value]) => value === undefined ? delete process.env[name] : process.env[name] = value))
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([String(url), new Headers(init.headers)])
    return Response.json({ data: [{ id: 'claude-opus-5-5' }], has_more: false })
  })
  const { anthropicChatModels, anthropicClient, validateKey } = loadModule('llm/client.ts', { '../agents/chatgpt': {}, '../agents/cli': {}, './codex': {} })
  assert.deepEqual(await anthropicChatModels('sk-saved'), ['claude-opus-5-5'])
  assert.equal(await validateKey('anthropic', 'sk-saved'), null)
  await anthropicClient('sk-saved', 'claude-opus-5-5').json({ system: '', prompt: 'paper', schema: (await import('zod')).z.object({}), effort: 'low' }).catch(() => {})
  assert.equal(calls.length, 3)
  for (const [url, headers] of calls) {
    assert.equal(new URL(url).origin, 'https://api.anthropic.com')
    assert.equal(headers.get('authorization'), 'Bearer sk-saved')
    assert.equal(headers.get('x-leak'), null)
  }
  for (const [name, value] of Object.entries(env)) assert.equal(process.env[name], value) // left for the user's own CLIs
})

test('a rejected key and an unreachable provider are told apart for both providers', async t => {
  let respond
  t.mock.method(globalThis, 'fetch', async () => respond())
  const { validateKey } = loadModule('llm/client.ts', { '../agents/chatgpt': {}, '../agents/cli': {}, './codex': {} })
  for (const provider of ['anthropic', 'openai']) {
    respond = () => Response.json({ error: { message: 'bad key' } }, { status: 401 })
    assert.equal(await validateKey(provider, 'sk-bad'), 'That key was rejected.')
    respond = () => { throw new TypeError('offline') }
    assert.equal(await validateKey(provider, 'sk-any'), null)
  }
})

test('paper keys that name built-in object properties never reach a result', async () => {
  const mocks = { '../store': {}, '../llm/client': {} }
  const corpus = { topic: 'T', queries: [], insights: {}, papers: [{ id: 'a', title: 'A', abstract: '', citationCount: 0, authors: [], concepts: [], references: [], openAlexId: null }] }
  const paperKeys = ['P1', 'constructor', 'toString', '__proto__', 'P9']
  const brain = {
    canonicalise: async () => [],
    themes: async () => ({ overview: '', themes: [{ name: 'n', summary: 's', paperKeys }] }),
    brief: async () => ({ title: '', dek: '', keyTakeaways: [], sections: [], openProblems: [], timeline: [{ year: 1, event: '', paperKeys }],
      methodComparison: [], readingPath: paperKeys.map(paperKey => ({ paperKey, why: '' })) }),
  }
  const ctx = { savedCorpus: corpus, brain, signal: new AbortController().signal, emit() {} }
  const atlas = structuredClone(await loadModule('pipelines/atlas.ts', mocks).runAtlas(ctx, 'T'))
  const brief = structuredClone(await loadModule('pipelines/brief.ts', mocks).runBrief(ctx, 'T'))
  assert.deepEqual(atlas.themes[0].paperIds, ['a'])
  assert.deepEqual(brief.timeline[0].paperIds, ['a'])
  assert.deepEqual(brief.readingPath, [{ paperId: 'a', why: '' }])
})

test('a damaged topic or settings file is skipped without hiding the rest', async t => {
  const dir = tempDir(t)
  const { listRuns, saveRun } = loadModule('runFiles.ts')
  const meta = { id: 'good', topic: 'Good', prototype: 'topic', createdAt: 2, paperCount: 0 }
  saveRun(dir, meta, { corpus: { papers: [] } })
  const bad = [{ topic: undefined }, { topic: 4 }, { createdAt: 'x' }, { saveId: {} }, { legacyIds: [null] }, { paperCount: null }]
  for (const [i, patch] of bad.entries()) {
    await writeFile(join(dir, 'runs', `bad${i}.json`), JSON.stringify({ meta: { ...meta, id: 'bad' + i, ...patch }, result: { corpus: { papers: [] } } }))
  }
  assert.deepEqual((await listRuns(dir)).map(r => r.id), ['good'])
  const store = loadModule('store.ts', { electron: { app: { getPath: () => dir } } })
  const defaults = store.getSettings()
  for (const text of ['null', '[]', '"x"', '{"provi']) {
    await writeFile(join(dir, 'settings.json'), text)
    assert.deepEqual(store.getSettings(), defaults)
  }
})
