import assert from 'node:assert/strict'
import { EventEmitter, getEventListeners } from 'node:events'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { z } from 'zod'
import { loadModule as load } from './test-support.mjs'

const loadModule = (file, mocks, proc = { platform: process.platform, env: {} }) => load(file, mocks, proc)

class FakeWebContents extends EventEmitter {
  sent = []
  destroyed = false
  isDestroyed() {
    return this.destroyed
  }
  setZoomFactor(zoom) {
    this.zoom = zoom
  }
  send(channel, payload) {
    if (this.destroyed) throw new TypeError('Object has been destroyed')
    this.sent.push([channel, payload])
  }
}

class FakeWindow extends EventEmitter {
  static all = []
  contentView = { setBackgroundColor: color => { this.viewColor = color } }
  setBackgroundColor(color) {
    this.windowColor = color
  }
  destroyed = false
  #contents = new FakeWebContents()
  constructor() {
    super()
    FakeWindow.all.push(this)
  }
  get webContents() {
    if (this.destroyed) throw new TypeError('Object has been destroyed')
    return this.#contents
  }
  isDestroyed() {
    return this.destroyed
  }
  loadURL() {}
  show() {}
  isMinimized() { return !!this.minimized }
  restore() { this.minimized = false }
  focus() { this.focused = true }
  isFullScreen() {
    return false
  }
  destroy() {
    this.close()
  }
  close() {
    this.#contents.destroyed = true
    this.destroyed = true
    this.emit('closed')
  }
  static getAllWindows() {
    return FakeWindow.all.filter((w) => !w.destroyed)
  }
}

async function startApp(collect, overrides = {}, primary = true, { env = {}, packaged = false, platform = 'darwin', switches = [], argv = [], atLogin = false } = {}) {
  FakeWindow.all = []
  const ipc = {}
  const appEvents = {}
  const scratch = { removed: 0, quits: 0, follows: { stops: 0, forgotten: [], migrated: [], stop() { this.stops++ }, forget(id) { this.forgotten.push(id) }, migrate(from, to) { this.migrated.push([from, to]) } } }
  const electron = {
    app: { isPackaged: packaged, requestSingleInstanceLock: () => primary, whenReady: () => Promise.resolve(), on: (event, fn) => (appEvents[event] = fn), setName() {}, getVersion: () => '1.0.0', getAppPath: () => '/app', getLoginItemSettings: () => ({ openAtLogin: atLogin, wasOpenedAtLogin: atLogin }), quit() { scratch.quits++ }, exit(code) { scratch.exit = code }, commandLine: { hasSwitch: name => switches.includes(name) } },
    BrowserWindow: FakeWindow,
    clipboard: { writeText: async text => { scratch.copied = text } },
    dialog: { showErrorBox: title => { scratch.errorBox = title } },
    nativeTheme: { shouldUseDarkColors: false },
    screen: {},
    shell: {},
    systemPreferences: {},
    nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    Menu: { buildFromTemplate: items => items },
    Tray: class {
      constructor() { scratch.tray = this }
      setToolTip() {}
      setContextMenu(items) { this.menu = items }
      on(event, fn) { this[event] = fn }
      destroy() { scratch.tray = null }
    },
  }
  const security = loadModule('security.ts', { electron: {} })
  loadModule('index.ts', {
    electron,
    './libraryIpc': { registerLibrary() {}, invalidateLibrary() {} },
    './security': { ...security, hardenApp() {}, handle: (channel, fn) => (ipc[channel] = fn) },
    './store': { getSettings: () => ({}) },
    './llm/client': { validateKey() {}, removeScratchDir: () => scratch.removed++ },
    './agents/chatgpt': { cancelChatGPTLogin() {} },
    './agents/cli': { installedAgents() {} },
    './pipelines/common': { makeBrain: () => ({}), buildCorpus: (ctx, topic) => collect(ctx, topic) },
    './pipelines/atlas': {},
    './pipelines/brief': {},
    './pipelines/matrix': {},
    './appUpdate': { releasePage: version => `release:${version}`, watchReleases: ({ onChange }) => scratch.releases = { onChange, version: () => ({ current: '1.0.0', latest: '1.1.0' }), setAutomatic(on) { this.automatic = on } } },
    './follow/main': { startFollows: () => scratch.follows },
    ...overrides,
  }, { platform, env, argv, execPath: '/opt/Knowiz/knowiz' })
  await tick()
  return { electron, ipc, appEvents, scratch, shell: electron.shell, dialog: electron.dialog, window: () => FakeWindow.getAllWindows()[0] }
}

function pendingRun() {
  const seen = {}
  const collect = (ctx) => {
    seen.signal = ctx.signal
    ctx.emit('search', 'Searching', 0.1)
    return new Promise((_, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted'))))
  }
  return { seen, collect }
}

test('closing the macOS window cancels its runs without failing on the destroyed window', async () => {
  const { seen, collect } = pendingRun()
  const app = await startApp(collect)
  const first = app.window()
  const run = app.ipc['run:collect']('r1', 'graphs')
  await Promise.resolve()
  assert.deepEqual(first.webContents.sent.map(([channel]) => channel), ['progress'])
  first.close()
  await assert.rejects(run, /Cancelled/)
  assert.equal(seen.signal.aborted, true)

  app.appEvents.activate()
  const second = app.window()
  assert.notEqual(second, first)
  const next = app.ipc['run:collect']('r2', 'graphs')
  await Promise.resolve()
  assert.deepEqual(second.webContents.sent.map(([, e]) => e.runId), ['r2'])
  second.close()
  await assert.rejects(next, /Cancelled/)
})

test('a reload or renderer crash cancels runs, but blocked and in-page navigations do not', async () => {
  const { seen, collect } = pendingRun()
  const app = await startApp(collect)
  const contents = app.window().webContents

  const kept = app.ipc['run:collect']('r1', 'graphs')
  contents.emit('did-start-navigation', { url: 'https://example.org/', isMainFrame: true, isSameDocument: false })
  contents.emit('did-navigate-in-page', {}, 'app://knowiz/index.html#atlas', true)
  contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
  await tick()
  assert.equal(seen.signal.aborted, false)
  contents.emit('did-navigate', {}, 'app://knowiz/index.html', 200, 'OK')
  await assert.rejects(kept, /Cancelled/)

  const crashed = app.ipc['run:collect']('r2', 'graphs')
  contents.emit('render-process-gone', {}, { reason: 'crashed' })
  await assert.rejects(crashed, /Cancelled/)
  app.appEvents.activate()
  assert.notEqual(app.window().webContents, contents)
})

test('quitting cancels runs and removes the agent scratch directory', async () => {
  const { seen, collect } = pendingRun()
  const app = await startApp(collect)
  const run = app.ipc['run:collect']('r1', 'graphs')
  await Promise.resolve()
  let deferred = false
  app.appEvents['before-quit']({ preventDefault() { deferred = true } })
  assert.equal(deferred, true)
  assert.equal(app.scratch.quits, 0)
  await assert.rejects(run, /Cancelled/)
  assert.equal(seen.signal.aborted, true)
  assert.equal(app.scratch.quits, 1)
  app.appEvents['will-quit']()
  assert.equal(app.scratch.removed, 1)
})

test('work still attached to a failed run is cancelled when the run settles', async () => {
  let sibling
  const app = await startApp(async (ctx) => {
    sibling = ctx.signal
    throw new Error('One batch failed')
  })
  await assert.rejects(app.ipc['run:collect']('r1', 'graphs'), /One batch failed/)
  assert.equal(sibling.aborted, true)
})

test('a finished run never drops the controller of a newer run with the same id', async () => {
  const signals = []
  let finishFirst
  const app = await startApp((ctx) => {
    signals.push(ctx.signal)
    if (signals.length === 1) return new Promise((resolve) => (finishFirst = resolve))
    return new Promise((_, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted'))))
  })
  const first = app.ipc['run:collect']('same', 'graphs')
  await Promise.resolve()
  const second = app.ipc['run:collect']('same', 'graphs')
  await Promise.resolve()
  finishFirst({})
  await first
  app.ipc['run:cancel']('same')
  await assert.rejects(second, /Cancelled/)
  assert.equal(signals[1].aborted, true)
})

test('a failed batch stops the pool from starting more model requests', async () => {
  const common = loadModule('pipelines/common.ts', { '../llm/client': {}, '../llm/brain': {}, '../llm/demo': {}, '../store': {}, '../sources': {} })
  const started = []
  await assert.rejects(
    common.pool([0, 1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      started.push(item)
      if (item === 0) throw new Error('Batch failed')
      await tick()
      return item
    }),
    /Batch failed/,
  )
  await tick()
  assert.deepEqual(started, [0, 1, 2])
  assert.deepEqual(await common.pool([1, 2, 3], 2, async (x) => x * 2), [2, 4, 6])
})

function claudeCode(query, which = async () => '/bin/claude') {
  return loadModule('llm/client.ts', {
    '../chat/loops': {}, '../chat/codexTools': {}, '../chat/mcp': {}, '../agents/notebook': {}, '../agents/codexChat': {},
    '../agents/chatgpt': {},
    '../agents/cli': { which, childEnv: async () => ({}) },
    'node:fs': { mkdtempSync: () => '/tmp/scratch', rmSync() {} },
    '@anthropic-ai/claude-agent-sdk': { query },
    './codex': {},
  })
}

const request = (signal) => ({ system: 'Test', prompt: 'Hello', effort: 'low', signal, onText() {} })

test('Claude Code is never started for a run cancelled while the CLI was being located', async () => {
  const ctrl = new AbortController()
  let started = 0
  const client = claudeCode(
    async function* () {
      started++
      yield { type: 'result', subtype: 'success', result: 'Late reply' }
    },
    async () => {
      ctrl.abort()
      return '/bin/claude'
    },
  )
  await assert.rejects(client.claudeCodeClient('').stream(request(ctrl.signal)), { name: 'AbortError' })
  assert.equal(started, 0)
})

test('Claude Code requests follow the run signal and detach from it when they finish', async () => {
  const ctrl = new AbortController()
  let current
  const client = claudeCode(async function* ({ options }) {
    assert.equal(options.strictMcpConfig, true)
    assert.equal(options.settings.disableAllHooks, true)
    current = options.abortController.signal
    if (options.outputFormat) yield { type: 'result', subtype: 'success', structured_output: { ok: true }, result: '' }
    else {
      await new Promise((resolve) => current.addEventListener('abort', resolve))
      throw new Error('Claude Code process aborted by user')
    }
  })
  const llm = client.claudeCodeClient('')
  for (let i = 0; i < 12; i++) await llm.json({ ...request(ctrl.signal), schema: z.object({ ok: z.boolean() }) })
  assert.equal(current.aborted, true) // the CLI process never outlives its request
  assert.equal(getEventListeners(ctrl.signal, 'abort').length, 0)

  const streaming = llm.stream(request(ctrl.signal))
  await tick()
  ctrl.abort()
  await assert.rejects(streaming, /aborted/)
  assert.equal(current.aborted, true)
  assert.equal(getEventListeners(ctrl.signal, 'abort').length, 0)
})

test('agent lookups share one login shell and are not stalled by a shell that never finishes', async (t) => {
  let shells = 0
  const cli = loadModule('agents/cli.ts', {
    'node:child_process': {
      execFile(_file, _args, options, callback) {
        shells++
        assert.equal(options.killSignal, 'SIGKILL')
        setImmediate(callback, null, '__PATH__/nowhere')
      },
    },
  }, { platform: process.platform, env: { SHELL: '/test-shell' } })
  await Promise.all([cli.installedAgents(), cli.installedAgents(), cli.childEnv()])
  assert.equal(shells, 1)

  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stdout = new EventEmitter()
  stdout.destroy = () => {}
  const hung = loadModule('agents/cli.ts', {
    'node:child_process': { execFile: () => ({ stdout }) },
  }, { platform: process.platform, env: { SHELL: '/test-shell' } })
  const env = hung.childEnv()
  stdout.emit('data', '__PATH__/from-profile')
  await tick()
  t.mock.timers.tick(6000)
  assert.ok((await env).PATH.startsWith('/from-profile'))
})

test('cancelling during a rate-limit back-off ends the request immediately', async (t) => {
  const http = loadModule('sources/http.ts')
  t.mock.method(globalThis, 'fetch', async () => new Response('busy', { status: 429, headers: { 'retry-after': '8' } }))
  const ctrl = new AbortController()
  const pending = http.getText('https://example.test/', ctrl.signal)
  await tick()
  ctrl.abort()
  await assert.rejects(Promise.race([pending, tick()]), { name: 'AbortError' })
})

test('a packaged Linux build refuses to open pages without the sandbox', async () => {
  const linux = { packaged: true, platform: 'linux' }
  const refused = await startApp(null, {}, true, { ...linux, switches: ['no-sandbox'] })
  assert.equal(refused.window(), undefined)
  assert.match(refused.scratch.errorBox, /can’t start safely/)
  assert.equal(refused.scratch.exit, 1)
  const normal = await startApp(null, {}, true, linux)
  assert.ok(normal.window())
  assert.equal(normal.scratch.exit, undefined)
})

test('the native Mac window and its backing view track both app themes', async () => {
  const app = await startApp()
  for (const [mode, color] of [['dark', '#0a0806'], ['light', '#f4f0eb']]) {
    app.ipc['window:theme'](mode)
    assert.equal(app.window().windowColor, color)
    assert.equal(app.window().viewColor, color)
  }
  assert.throws(() => app.ipc['window:theme']('invalid'))
  app.window().close()
  app.ipc['window:theme']('dark')
})

test('concurrent views share a snapshot and return only generated fields over IPC', async () => {
  const corpus = { topic: 'Test', papers: [{ id: 'p1' }] }
  let reads = 0
  const store = {
    getSettings: () => ({}),
    loadRun() {
      reads++
      return { result: { corpus: structuredClone(corpus) } }
    },
    saveRun() {},
  }
  const seen = []
  const runAtlas = async ctx => {
    seen.push(ctx.savedCorpus)
    return { corpus: ctx.savedCorpus, nodes: [] }
  }
  const app = await startApp(null, { './store': store, './pipelines/atlas': { runAtlas } })
  const generate = id => app.ipc['run:fromSaved'](id, 'doc', 'atlas')
  const a = generate('a')
  const b = generate('b')
  await Promise.resolve()
  assert.equal(reads, 1)
  assert.equal(seen[0], seen[1])
  app.ipc['runs:save']({ id: 'doc', prototype: 'topic', topic: 'Test', createdAt: 1, paperCount: 1 }, {})
  const c = generate('c')
  await Promise.resolve()
  assert.equal(reads, 2)
  assert.deepEqual(await Promise.all([a, b, c]), [{ nodes: [] }, { nodes: [] }, { nodes: [] }])
  await generate('d')
  assert.equal(reads, 3)
})

test('quit lets an in-flight export finish and blocks new runs during shutdown', async () => {
  let finish
  const app = await startApp(null, {
    'node:fs/promises': { writeFile: () => new Promise(resolve => { finish = resolve }) },
  })
  app.dialog.showSaveDialog = async () => ({ canceled: false, filePath: '/test/export.md' })
  const exported = app.ipc['file:export']('export.md', 'research')
  await tick()
  let deferred = 0
  const event = { preventDefault() { deferred++ } }
  app.appEvents['before-quit'](event)
  app.appEvents['before-quit'](event)
  assert.equal(deferred, 2)
  assert.equal(app.scratch.quits, 0)
  await assert.rejects(app.ipc['run:collect']('new', 'graphs'), /quitting/)
  finish()
  assert.equal(await exported, true)
  assert.equal(app.scratch.quits, 1)
})

test('full-text IPC checks opt-in, validates DOI paths and only opens LibKey on request', async t => {
  const settings = { libKey: false, unpaywallEmail: '' }
  const { ipc, shell } = await startApp(null, { './store': { getSettings: () => settings } })
  const opened = []
  shell.openExternal = url => opened.push(url)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    doi: '10.1234/test', is_oa: true, best_oa_location: { url_for_pdf: 'https://repo.edu/file.pdf' },
  }))
  const world = {}
  loadModule('../preload/index.ts', { electron: {
    contextBridge: { exposeInMainWorld: (key, api) => { world[key] = api } },
    ipcRenderer: { invoke: (channel, ...args) => ipc[channel](...args) },
  } })
  const { lookupUnpaywall: lookup, openLibKey: library } = world.knowiz
  assert.throws(() => library('10.1234/test'))
  assert.equal(await lookup('10.1234/test'), 'error')
  settings.libKey = true
  settings.unpaywallEmail = 'user+test@example.org'
  for (const bad of [null, {}, '10.1234/', '10.1234/../secret', '10.1234/%2e%2e', '10.1234/\\bad', '10.1234/' + 'a'.repeat(513)]) {
    assert.throws(() => library(bad))
    assert.equal(await lookup(bad), 'error')
  }
  assert.equal(fetch.mock.callCount(), 0)
  library('https://doi.org/10.1234/test?a#b')
  assert.deepEqual(opened, ['https://libkey.io/10.1234/test%3Fa%23b'])
  assert.deepEqual(await lookup('doi:10.1234/Test'), { href: 'https://repo.edu/file.pdf' })
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url.href, 'https://api.unpaywall.org/v2/10.1234/Test?email=user%2Btest%40example.org')
  assert.equal(options.redirect, 'error')
  assert.equal(options.credentials, 'omit')
  assert.ok(options.signal instanceof AbortSignal)
  assert.equal(opened.length, 1)
})

test('Unpaywall rejects malformed or unsafe results and releases capacity after failures', async t => {
  const { lookup } = loadModule('fulltext.ts')
  const doi = '10.1234/test'
  const check = () => lookup(doi, 'user@example.org')
  let response
  t.mock.method(globalThis, 'fetch', async () => response)
  for (const url of ['file:///tmp/test', 'javascript:alert(1)', 'https://u:p@site.org/', 'https://127.1/', 'https://[::1]/', 'https://localhost/', 'https://test.local/']) {
    response = Response.json({ doi, is_oa: true, best_oa_location: { url } })
    assert.equal(await check(), 'missing')
  }
  response = Response.json({ doi, is_oa: true, best_oa_location: { url_for_pdf: 'http://unsafe.org', url_for_landing_page: 'https://repo.edu/page' } })
  assert.deepEqual(await check(), { href: 'https://repo.edu/page' })
  response = Response.json({ doi: '10.1234/other', is_oa: true, best_oa_location: { url: 'https://repo.edu/' } })
  assert.equal(await check(), 'error')
  response = new Response('{')
  assert.equal(await check(), 'error')
  let cancelled = false
  response = new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(65536)) },
    cancel() { cancelled = true },
  }))
  assert.equal(await check(), 'error')
  assert.ok(cancelled)
  for (const [status, result] of [[429, 'limited'], [404, 'missing'], [503, 'error']]) {
    response = new Response('', { status })
    assert.equal(await check(), result)
    assert.ok(response.bodyUsed)
  }
})

test('Unpaywall coalesces repeated clicks and bounds simultaneous work', async t => {
  const { lookup } = loadModule('fulltext.ts')
  const check = id => lookup('10.1234/' + id, 'user@example.org')
  const gate = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    await gate.promise
    throw new Error('private request URL')
  })
  const requests = [check(1), check(1), check(2), check(3)]
  assert.equal(await check(4), 'busy')
  assert.equal(fetch.mock.callCount(), 3)
  gate.resolve()
  assert.deepEqual(await Promise.all(requests), Array(4).fill('error'))
  assert.equal(await check(4), 'error')
  assert.equal(fetch.mock.callCount(), 4)
})

test('LibKey selection accepts only library IDs and official library links', () => {
  const { libraryId } = loadModule('../shared/libkey.ts')
  assert.equal(libraryId(' 222 '), '222')
  assert.equal(libraryId('https://libkey.io/libraries/222/10.1234/example?token=private'), '222')
  for (const input of ['0', '12345678901', '2e3', 'person@university.edu', 'https://libkey.io.evil.org/libraries/222',
    'https://libkey.io/libraries/222x', 'https://libkey.io/choose-library/222', 'https://libkey.io@evil.org/libraries/222']) {
    assert.equal(libraryId(input), null)
  }
})

test('LibKey test and article links follow the saved institution without sending contact details', async () => {
  const { sampleDoi } = loadModule('../shared/libkey.ts')
  const settings = { libKey: true, library: { id: '222', name: 'Local label' }, unpaywallEmail: 'reader@example.org' }
  const { ipc, shell } = await startApp(null, { './store': { getSettings: () => settings } })
  shell.openExternal = url => url
  const open = ipc['access:libkey']
  assert.equal(open(sampleDoi), 'https://libkey.io/libraries/222/10.3390/nu13030715')
  settings.library.id = '123'
  assert.equal(open('10.1234/a?b'), 'https://libkey.io/libraries/123/10.1234/a%3Fb')
  settings.library.id = '../other'
  assert.throws(() => open(sampleDoi))
  settings.library = null
  assert.equal(open(sampleDoi), 'https://libkey.io/' + sampleDoi)
  settings.libKey = false
  assert.throws(() => open(sampleDoi))
})

test('the setup clipboard allows only the exact commands shown in Settings', async () => {
  const { ipc, scratch } = await startApp()
  const { setupCommands } = loadModule('../shared/setup.ts')
  for (const command of Object.values(setupCommands)) {
    await ipc['agent:copySetup'](command)
    assert.equal(scratch.copied, command)
    assert.throws(() => ipc['agent:copySetup'](command + '\nextra'))
  }
  assert.throws(() => ipc['agent:copySetup']('arbitrary text'))
})

test('only the primary instance opens the profile and a second launch restores its window', async () => {
  const secondary = await startApp(null, {}, false)
  assert.equal(secondary.scratch.quits, 1)
  assert.equal(secondary.window(), undefined)
  assert.deepEqual(secondary.ipc, {})
  const primary = await startApp()
  const first = primary.window()
  first.minimized = true
  primary.appEvents['second-instance']()
  assert.equal(first.focused, true)
  assert.equal(first.minimized, false)
  first.close()
  primary.appEvents['second-instance']()
  assert.ok(primary.window() && primary.window() !== first)
})

test('an installed app ignores development hooks inherited from the environment', async () => {
  for (const name of ['KNOWIZ_SELFTEST', 'KNOWIZ_SNAPSHOT']) {
    const app = await startApp(async () => ({ papers: [] }), {}, true, { env: { [name]: '/tmp' }, packaged: true })
    assert.equal(app.scratch.quits, 0)
    assert.ok(app.window(), name)
    assert.deepEqual(await app.ipc['run:collect']('run', 'topic'), { papers: [] })
  }
})

test('literature requests bound streamed bytes and release failed responses', async t => {
  const { getText } = loadModule('sources/http.ts')
  const block = new Uint8Array(1024 * 1024)
  let cancelled = false
  let response = new Response(new ReadableStream({
    pull(controller) { controller.enqueue(block) },
    cancel() { cancelled = true },
  }))
  t.mock.method(globalThis, 'fetch', async () => response)
  await assert.rejects(getText('https://example.test/'), /exceeded/)
  assert.ok(cancelled)
  response = new Response('missing', { status: 404 })
  await assert.rejects(getText('https://example.test/'), /404/)
  assert.ok(response.bodyUsed)
  response = new Response('Café')
  assert.equal(await getText('https://example.test/'), 'Café')
})

test('enabling a personal Codex profile requires explicit native confirmation', async () => {
  const settings = { provider: 'codex', useCodexProfile: false, unpaywallEmail: '', libKey: false, library: null,
    codexModel: '', claudeCodeModel: '', openaiModel: '', anthropicModel: '', maxPapers: 20,
    sources: { arxiv: true, openalex: true, semanticScholar: false } }
  let saved = settings
  const app = await startApp(null, { './store': { getSettings: () => saved, saveSettings: next => saved = next } })
  let response = 0
  app.dialog.showMessageBox = async (parent, options) => {
    assert.equal(parent, app.window())
    assert.equal(options.defaultId, 0)
    assert.equal(options.cancelId, 0)
    return { response }
  }
  const enable = () => app.ipc['settings:save']({ ...settings, useCodexProfile: true })
  assert.equal((await enable()).useCodexProfile, false)
  response = 1
  assert.equal((await enable()).useCodexProfile, true)
})

test('followed topics stop on quit, move with a legacy save and are forgotten on delete', async () => {
  const saved = []
  const app = await startApp(async () => ({}), {
    './store': { getSettings: () => ({}), saveRun: (meta) => saved.push(meta.id), deleteRun() {} },
  })
  const meta = { id: 'combined', prototype: 'topic', topic: 'graphs', createdAt: 1, paperCount: 1 }
  app.ipc['runs:save']({ ...meta, legacyIds: ['old-a', 'old-b'] }, { corpus: {} })
  app.ipc['runs:save'](meta, { corpus: {} })
  assert.deepEqual(app.scratch.follows.migrated, [[['old-a', 'old-b'], 'combined']])
  app.ipc['runs:delete']('combined')
  assert.deepEqual(app.scratch.follows.forgotten, ['combined'])
  app.appEvents['before-quit']({ preventDefault() {} })
  assert.equal(app.scratch.follows.stops, 1)
})

test('chat PDF access and consent are bound to the saved notebook, not renderer-sent papers or titles', async () => {
  const saved = {
    'nb-a': { meta: { id: 'nb-a', topic: 'Same title' }, result: { corpus: { topic: 'Same title', papers: [{ id: 'p1', doi: '10.1/a', title: 'Saved A' }] } } },
    'nb-b': { meta: { id: 'nb-b', topic: 'Same title' }, result: { corpus: { topic: 'Same title', papers: [{ id: 'p9', doi: '10.1/b', title: 'Saved B' }] } } },
  }
  const library = []
  const chatEvidence = {
    available: async papers => { library.push(['available', papers.map(p => p.doi)]); return papers.map(() => true) },
    search: async (papers, query) => { library.push(['search', papers.map(p => p.doi), query]); return papers.map((_, index) => ({ index, page: 1, text: 'passage' })) },
    page: async (paper, page) => { library.push(['page', paper.doi, page]); return { text: 'page text', pages: 3 } },
  }
  const turns = []
  const atlasChat = async (ctx, map, text, onText, context, deps) => {
    turns.push({ deps, context })
    return { result: map, view: {} }
  }
  let provider = 'openai'
  const app = await startApp(null, {
    './store': { getSettings: () => ({ provider }), loadRun: id => structuredClone(saved[id] ?? null) },
    './libraryIpc': { registerLibrary() {}, invalidateLibrary() {}, chatEvidence },
    './pipelines/common': { makeBrain: () => ({ label: 'OpenAI' }) },
    './pipelines/atlas': { atlasChat },
  })
  const questions = []
  app.dialog.showMessageBox = async (_win, options) => {
    questions.push((options ?? _win).detail)
    return { response: 1 }
  }
  const forged = { id: 'p9', doi: '10.1/b', title: 'Forged' }
  const map = { corpus: { topic: 'Same title', papers: [{ id: 'p1', doi: '10.1/forged' }, forged] }, paperKeys: {} }
  const ask = (runId, notebookId) => app.ipc['atlas:chat'](runId, map, 'Read the PDFs', { view: 'atlas', hasAtlas: true, ...(notebookId ? { notebookId } : {}) })

  await ask('r1', 'nb-a')
  const a = turns.at(-1).deps
  assert.deepEqual(await a.evidence.available(map.corpus.papers), [true, false])
  const hits = await a.evidence.search(map.corpus.papers, 'q', 5)
  assert.deepEqual(hits.map(h => h.index), [0])
  assert.equal(await a.evidence.page(forged, 1), null)
  assert.deepEqual(await a.evidence.page(map.corpus.papers[0], 2), { text: 'page text', pages: 3 })
  assert.deepEqual(library, [['available', ['10.1/a']], ['search', ['10.1/a'], 'q'], ['page', '10.1/a', 2]])
  assert.equal(await a.confirmPdf(), true)
  assert.equal(await a.confirmPdf(), true)
  assert.equal(questions.length, 1)

  await ask('r2', 'nb-b')
  assert.equal(await turns.at(-1).deps.confirmPdf(), true)
  assert.equal(questions.length, 2)
  await ask('r3', 'nb-a')
  assert.equal(await turns.at(-1).deps.confirmPdf(), true)
  assert.equal(questions.length, 2)

  for (const [run, id] of [['r4', undefined], ['r5', 'nb-missing']]) {
    await ask(run, id)
    const deps = turns.at(-1).deps
    assert.equal(deps.evidence, undefined)
    assert.equal(await deps.confirmPdf(), false)
  }
  saved['nb-c'] = { meta: { id: 'other' }, result: { corpus: { papers: [{ id: 'p1' }] } } }
  await ask('r6', 'nb-c')
  assert.equal(turns.at(-1).deps.evidence, undefined)
  assert.equal(questions.length, 2)
  assert.equal(turns.length, 6)

  provider = 'demo'
  await ask('r7', 'nb-a')
  const demo = turns.at(-1).deps
  assert.equal(demo.confirmPdf, undefined)
  assert.deepEqual(await demo.evidence.available([forged]), [false])
  await assert.rejects(async () => ask('r8', 'bad id!'), /notebookId/)
})

test('theme and text size apply at launch, on save and after a reload', async () => {
  let saved = { theme: 'dark', textSize: 'large' }
  const app = await startApp(null, {
    './store': { getSettings: () => saved, saveSettings: next => saved = next },
  })
  assert.equal(app.electron.nativeTheme.themeSource, 'dark')
  app.window().webContents.emit('did-navigate')
  assert.equal(app.window().webContents.zoom, 1.15)
  await app.ipc['settings:save']({
    provider: 'demo', unpaywallEmail: '', libKey: false, library: null, codexModel: '', claudeCodeModel: '', openaiModel: '', anthropicModel: '',
    maxPapers: 20, sources: { arxiv: true, openalex: true, semanticScholar: false }, theme: 'light', textSize: 'small',
  })
  assert.equal(app.electron.nativeTheme.themeSource, 'light')
  assert.equal(app.window().webContents.zoom, 0.9)
})

test('on Linux, closing the window quits unless Knowiz is set to keep running', async () => {
  let settings = {}
  const store = { './store': { getSettings: () => settings } }
  const plain = await startApp(null, store, true, { platform: 'linux' })
  assert.equal(plain.scratch.tray, undefined)
  plain.window().close()
  plain.appEvents['window-all-closed']()
  assert.equal(plain.scratch.quits, 1)

  settings = { keepRunning: true }
  const app = await startApp(null, store, true, { platform: 'linux' })
  app.window().close()
  app.appEvents['window-all-closed']()
  assert.equal(app.scratch.quits, 0)
  assert.equal(app.scratch.follows.stops, 0)
  app.scratch.tray.click()
  assert.ok(app.window())
  app.window().close()
  app.appEvents['second-instance']({}, ['knowiz', '--background'])
  assert.equal(app.window(), undefined) // a login launch never raises a window
  app.appEvents['second-instance']({}, ['knowiz'])
  assert.ok(app.window())
  app.scratch.tray.menu.find(item => item.label === 'Quit Knowiz').click()
  assert.equal(app.scratch.quits, 1)
})

test('a login launch stays windowless only when the app can keep running', async () => {
  const start = (settings, options) => startApp(null, { './store': { getSettings: () => settings } }, true, { packaged: true, ...options })
  const linux = { platform: 'linux', argv: ['knowiz', '--background'] }
  assert.equal((await start({ keepRunning: true }, linux)).window(), undefined)
  assert.ok((await start({}, linux)).window())
  assert.ok((await start({ keepRunning: true }, { platform: 'linux' })).window())
  const mac = await start({}, { atLogin: true })
  assert.equal(mac.window(), undefined)
  mac.appEvents.activate()
  assert.ok(mac.window())
})

test('only installed builds with the setting on check for new versions by themselves', async () => {
  let saved = { checkForUpdates: true }
  const store = { './store': { getSettings: () => saved, saveSettings: next => saved = next } }
  assert.equal((await startApp(null, store)).scratch.releases.automatic, false)
  const app = await startApp(null, store, true, { packaged: true })
  assert.equal(app.scratch.releases.automatic, true)
  await app.ipc['settings:save']({
    provider: 'demo', unpaywallEmail: '', libKey: false, library: null, codexModel: '', claudeCodeModel: '', openaiModel: '', anthropicModel: '',
    maxPapers: 20, sources: { arxiv: true, openalex: true, semanticScholar: false }, checkForUpdates: false,
  })
  assert.equal(app.scratch.releases.automatic, false)

  app.scratch.releases.onChange({ current: '1.0.0', latest: '1.1.0' })
  assert.deepEqual(app.window().webContents.sent, [['appVersion:changed', { current: '1.0.0', latest: '1.1.0' }]])
  app.shell.openExternal = url => { app.scratch.opened = url }
  await app.ipc['appVersion:openDownload']()
  assert.equal(app.scratch.opened, 'release:1.1.0')
})
