import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadModule as load, tempDir } from './test-support.mjs'

const loadModule = (file, mocks, env = {}) => load(file, mocks, { platform: process.platform, env })

const loadStore = dir => loadModule('store.ts', { electron: { app: { getPath: () => dir } } })

test('new and previously auto-selected profiles require an explicit local tool choice', async t => {
  const dir = tempDir(t)
  const store = loadStore(dir)
  assert.equal(store.getSettings().provider, 'demo')
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ provider: 'retired', localToolSelected: true, retiredOption: 1 }))
  assert.equal(store.getSettings().provider, 'demo')
  assert.ok(!('retiredOption' in store.getSettings()))
  for (const provider of ['chatgpt', 'claude-code', 'codex', 'anthropic', 'openai']) {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ provider, maxPapers: 15 }))
    const settings = store.getSettings()
    assert.equal(settings.provider, ['chatgpt', 'claude-code', 'codex'].includes(provider) ? 'demo' : provider)
    assert.equal(settings.maxPapers, 15)
    store.saveSettings({ ...settings, provider })
    assert.equal(store.getSettings().provider, provider)
  }
})

test('checking installed tools only looks up executables and refreshes PATH', async t => {
  const dir = tempDir(t)
  const cli = loadModule('agents/cli.ts', {
    'node:child_process': {
      execFile(file, args, options, callback) {
        assert.equal(file, '/test-shell')
        callback(null, '__PATH__' + dir)
      },
    },
  }, { SHELL: '/test-shell' })
  for (const name of ['claude', 'codex']) {
    await writeFile(join(dir, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    assert.equal(await cli.which(name), join(dir, name))
  }
  assert.deepEqual(await cli.installedAgents(), { claude: true, codex: true })
})

test('only opted-in Codex profiles inherit provider overrides and API keys', async t => {
  const dir = tempDir(t)
  const env = { ANTHROPIC_API_KEY: 'test-a', CODEX_API_KEY: 'test-b', OPENAI_API_KEY: 'test-c' }
  const cli = loadModule('agents/cli.ts', { 'node:child_process': {
    execFile: (_file, _args, _options, callback) => callback(null, '__PATH__' + dir),
  } }, env)
  const client = loadModule('llm/client.ts', {
    '../agents/chatgpt': {},
    '../agents/cli': { ...cli, which: async name => join(dir, name) },
    'node:fs': { mkdtempSync: () => dir },
    '@anthropic-ai/claude-agent-sdk': {
      async *query({ options }) {
        assert.equal(options.pathToClaudeCodeExecutable, join(dir, 'claude'))
        assert.equal(options.env.ANTHROPIC_API_KEY, env.ANTHROPIC_API_KEY)
        assert.deepEqual(Object.keys(options.env).filter(key => /^(OPENAI|CODEX)_/.test(key)), [])
        assert.equal(options.persistSession, false)
        assert.deepEqual(options.tools, [])
        yield { type: 'result', subtype: 'success', result: 'Claude response' }
      },
    },
    './codex': {
      runCodex(request) {
        assert.equal(request.executable, join(dir, 'codex'))
        assert.equal(request.env.CODEX_API_KEY, request.useProfile ? env.CODEX_API_KEY : undefined)
        assert.equal(request.env.OPENAI_API_KEY, request.useProfile ? env.OPENAI_API_KEY : undefined)
        return 'Codex response'
      },
    },
  })
  const request = { system: 'Test', prompt: 'Hello', effort: 'low', onText() {} }
  assert.equal(await client.claudeCodeClient('').stream(request), 'Claude response')
  assert.equal(await client.codexClient('').stream(request), 'Codex response')
  assert.equal(await client.codexClient('', false, true).stream(request), 'Codex response')
})

test('notebook reads compact topic headers and groups legacy files by paper IDs', async t => {
  const dir = tempDir(t)
  const store = loadStore(dir)
  const topic = { prototype: 'topic', id: 'new', topic: 'Café', createdAt: 4 }
  const papers = [{ id: 'a' }, { id: 'b' }]
  const result = { corpus: { papers }, text: 'x'.repeat(100_000) }
  store.saveRun(topic, result)
  await writeFile(join(dir, 'runs', 'other.json'), JSON.stringify({ result, meta: { ...topic, id: 'other', createdAt: 3 } }))
  store.saveRun({ ...topic, prototype: 'brief', id: 'brief', createdAt: 2 }, result)
  store.saveRun({ ...topic, prototype: 'atlas', id: 'atlas', createdAt: 1 }, { corpus: { papers: [...papers].reverse() } })
  await writeFile(join(dir, 'runs', 'bad.json'), '{"meta":')
  const runs = await store.listRuns()
  assert.deepEqual(runs.map(r => r.id), ['new', 'other', 'brief', 'atlas'])
  const { saveId, ...header } = runs[0]
  assert.deepEqual(header, topic)
  assert.ok(saveId)
  store.saveRun(topic, result)
  assert.notEqual((await store.listRuns())[0].saveId, saveId)
  assert.match(runs[2].corpusKey, /^[a-f0-9]{64}$/)
  assert.equal(runs[2].corpusKey, runs[3].corpusKey)
})

test('access settings default off, persist and clear, and reject invalid contacts', async t => {
  const dir = tempDir(t)
  const store = loadStore(dir)
  const { V } = loadModule('security.ts', { electron: {} })
  await writeFile(join(dir, 'settings.json'), '{"maxPapers":15}')
  const defaults = store.getSettings()
  assert.equal(defaults.libKey, false)
  assert.equal(defaults.library, null)
  assert.equal(defaults.unpaywallEmail, '')
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ libKey: 'yes', library: { id: '../other', name: 'Bad' }, unpaywallEmail: 'bad', maxPapers: 15 }))
  assert.deepEqual(store.getSettings(), defaults)
  assert.equal(V.settings.safeParse({ ...defaults, unpaywallEmail: 'bad' }).success, false)
  assert.equal(V.settings.safeParse({ ...defaults, library: { id: '2?foo', name: '' } }).success, false)
  const next = V.settings.parse({ ...defaults, libKey: true, library: { id: '222', name: 'Test University' }, unpaywallEmail: 'user@example.org' })
  store.saveSettings(next)
  assert.deepEqual(store.getSettings(), next)
  store.saveSettings(defaults)
  assert.deepEqual(store.getSettings(), defaults)
})

test('ChatGPT research uses only the isolated login environment', async t => {
  const dir = tempDir(t)
  const runtime = { executable: join(dir, 'codex'), env: { CODEX_HOME: dir } }
  const client = loadModule('llm/client.ts', {
    '../agents/chatgpt': { chatGPTRuntime: async () => runtime },
    '../agents/cli': {},
    'node:fs': { mkdtempSync: () => dir },
    './codex': {
      runCodex(request) {
        assert.equal(request.executable, runtime.executable)
        assert.equal(request.env, runtime.env)
        assert.equal(request.browserLogin, true)
        return 'ChatGPT response'
      },
    },
  })
  const request = { system: 'Test', prompt: 'Hello', effort: 'low', onText() {} }
  assert.equal(await client.codexClient('', true).stream(request), 'ChatGPT response')
})

test('secure storage checks and encrypted key round trips use the async backend', async t => {
  const dir = tempDir(t)
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async value => Buffer.from(value),
    decryptStringAsync: async value => ({ result: value.toString() }),
    getSelectedStorageBackend: () => 'gnome_libsecret',
  }
  const store = loadModule('store.ts', { './runFiles': loadModule('runFiles.ts'), './security': {},
    electron: { safeStorage, app: { getPath: () => dir } } })
  await Promise.all([store.setKey('openai', 'one'), store.setKey('anthropic', 'two')])
  assert.deepEqual(await store.providerStatus(), { openai: true, anthropic: true, encryption: true })
  assert.equal(await store.getKey('openai'), 'one')
  store.clearKey('openai')
  assert.equal(await store.getKey('openai'), null)
  safeStorage.isAsyncEncryptionAvailable = async () => false
  await assert.rejects(store.setKey('openai', 'three'), /encryption is unavailable/)
})

test('personal Codex connections stay off on upgrade and reset when changing providers', async t => {
  const dir = tempDir(t)
  const store = loadStore(dir)
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ provider: 'codex', localToolSelected: true }))
  const initial = store.getSettings()
  assert.equal(initial.provider, 'demo')
  assert.equal(initial.useCodexProfile, false)
  store.saveSettings({ ...initial, provider: 'codex', useCodexProfile: true })
  assert.equal(store.getSettings().useCodexProfile, true)
  store.saveSettings({ ...store.getSettings(), provider: 'chatgpt' })
  assert.equal(store.getSettings().useCodexProfile, false)
  store.saveSettings({ ...store.getSettings(), provider: 'codex' })
  assert.equal(store.getSettings().useCodexProfile, false)
})

test('OpenAI chat offers plain text models and refuses unfinished or empty streams', async () => {
  let reply
  const { openaiClient, isOpenAIChatModel } = loadModule('llm/client.ts', {
    '../agents/chatgpt': {}, '../agents/cli': {}, './codex': {},
    openai: class {
      responses = { stream: () => ({ on() {}, finalResponse: async () => reply }) }
    },
  })
  assert.deepEqual(['gpt-5', 'o3', 'o3-deep-research', 'o4-mini-deep-research', 'gpt-3.5-turbo-instruct', 'gpt-image-1'].filter(isOpenAIChatModel), ['gpt-5', 'o3'])
  const ask = () => openaiClient('fake', 'gpt-5').stream({ system: '', prompt: '', onText() {} })
  reply = { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output_text: 'partial' }
  await assert.rejects(ask, /output limit/)
  reply = { status: 'completed', output_text: '' }
  await assert.rejects(ask, /complete text reply/)
  reply = { status: 'completed', output_text: 'Answer' }
  assert.equal(await ask(), 'Answer')
})

test('Dock icon choices persist and invalid preferences fall back to navy on cream', async t => {
  const dir = tempDir(t)
  const store = loadStore(dir)
  const { V } = loadModule('security.ts', { electron: {} })
  const defaults = store.getSettings()
  assert.equal(defaults.dockIcon, 'light')
  for (const dockIcon of ['dark', 'black', 'white', 'light']) {
    store.saveSettings(V.settings.parse({ ...defaults, dockIcon }))
    assert.equal(loadStore(dir).getSettings().dockIcon, dockIcon)
  }
  const invalid = { ...defaults, dockIcon: '../other' }
  assert.equal(V.settings.safeParse(invalid).success, false)
  await writeFile(join(dir, 'settings.json'), JSON.stringify(invalid))
  assert.equal(store.getSettings().dockIcon, 'light')
})
