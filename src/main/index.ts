import { app, BrowserWindow, clipboard, dialog, nativeTheme, screen, shell, systemPreferences, Menu, Tray, nativeImage } from 'electron'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { AtlasResult, ChatContext, GeneratedView, MatrixResult, ProgressEvent, ResearchCorpus, Settings } from '@shared/types'
import type { ChangeProposal } from '@shared/chat'
import { ZOOM } from '../shared/preferences'
import { setupCommands } from '../shared/setup'
import { APP_URL, V, handle, hardenApp } from './security'
import { registerLibrary, invalidateLibrary, chatEvidence } from './libraryIpc'
import { notebookEvidence, pdfConsent, savedNotebook } from './libraryAccess'
import { lookup, libKeyUrl } from './fulltext'
import * as store from './store'
import { anthropicChatModels, openaiChatModels, removeScratchDir, validateKey } from './llm/client'
import { chatGPTAccount, cancelChatGPTLogin } from './agents/chatgpt'
import { installedAgents } from './agents/cli'
import { buildCorpus, makeBrain, type RunCtx } from './pipelines/common'
import { atlasApply, atlasChat, runAtlas } from './pipelines/atlas'
import { runBrief } from './pipelines/brief'
import { addColumn, runMatrix, snowball } from './pipelines/matrix'
import { startFollows } from './follow/main'
import { releasePage, watchReleases } from './appUpdate'
import { BACKGROUND_ARG, openedAtLogin, opensAtLogin, refreshLoginEntry, setOpensAtLogin } from './startup'

const windowBackground = { light: '#f4f0eb', dark: '#0a0806' } // matches --bg in styles.css
let win: BrowserWindow | null = null
let follows: ReturnType<typeof startFollows> | null = null
let releases: ReturnType<typeof watchReleases> | null = null
const running = new Map<string, AbortController>()
// Simultaneously generated views share one immutable snapshot. Drop the
// lookup on the first completion or write; remaining jobs own their references.
const snapshotsInUse = new Map<string, ResearchCorpus>()

/** Send to the app window if it is still open. A closed window must never fail a run. */
function send(channel: string, payload: unknown) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
}

/** Cancel every run, stopping its provider requests and CLI processes. */
function abortRuns() {
  cancelChatGPTLogin()
  for (const controller of running.values()) controller.abort()
}

// Electron exits without waiting for pending promises. Give provider shutdown
// (including Codex's 3 s kill deadline) and active file writes time to finish.
let quitTimer: ReturnType<typeof setTimeout> | undefined
let quitting = false
let writesInFlight = 0

function finishQuit() {
  if (!quitTimer) return
  clearTimeout(quitTimer)
  quitTimer = undefined
  app.quit()
}

async function trackWrite<T>(job: () => Promise<T>) {
  writesInFlight++
  try { return await job() }
  finally { writesInFlight--; checkQuit() }
}

function checkQuit() {
  if (quitTimer && !running.size && !writesInFlight) finishQuit()
}

function createWindow() {
  const w = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 640,
    show: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    autoHideMenuBar: true, // Linux and Windows: press Alt to show it
    // An AppImage has no installed icon for the desktop to find.
    ...(process.platform === 'linux' && { icon: join(app.getAppPath(), 'build/icons/256x256.png') }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? windowBackground.dark : windowBackground.light,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  })
  win = w
  w.once('ready-to-show', () => w.show())
  w.on('blur', stopWindowDrag) // a missed mouse-up must never leave the window glued to the cursor
  // Runs report to, and are saved by, the page that started them. Once that page is gone (window
  // closed while the app stays in the macOS Dock, renderer crash, reload) nothing can receive
  // their results, so stop them rather than leave model requests and CLI processes running.
  w.on('closed', () => {
    if (win !== w) return
    win = null
    stopWindowDrag()
    abortRuns()
  })
  w.webContents.on('render-process-gone', () => {
    // Discard the dead window so reopening from the Dock creates a usable page.
    if (!w.isDestroyed()) w.destroy()
  })
  // Only a committed main-frame navigation replaces the page. A dropped
  // link can start navigation before will-navigate blocks it.
  w.webContents.on('did-navigate', () => {
    if (win !== w) return
    applyTextSize()
    stopWindowDrag()
    abortRuns()
  })
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) w.loadURL(process.env.ELECTRON_RENDERER_URL)
  else w.loadURL(APP_URL)
}

// Moving the window from the renderer. Native `-webkit-app-region: drag` swallows clicks, so
// strips that sit over real content use a JS handle instead (see renderer lib/windowDrag.ts):
// it calls dragStart once the pointer has moved past a small slop, and we follow the cursor
// here until dragEnd. Reading the cursor in the main process keeps it in screen DIPs, so
// display scaling and the window's own movement never skew the offset.
let dragTimer: ReturnType<typeof setInterval> | null = null

function startWindowDrag() {
  if (!win || win.isDestroyed() || win.isFullScreen()) return
  stopWindowDrag()
  const [wx, wy] = win.getPosition()
  const start = screen.getCursorScreenPoint()
  const off = { x: start.x - wx, y: start.y - wy }
  let last = start
  dragTimer = setInterval(() => {
    const p = screen.getCursorScreenPoint()
    if (!win || win.isDestroyed()) return stopWindowDrag()
    if (p.x === last.x && p.y === last.y) return
    last = p
    win.setPosition(p.x - off.x, p.y - off.y)
  }, 8)
}

function stopWindowDrag() {
  if (dragTimer) clearInterval(dragTimer)
  dragTimer = null
}

/** Double-clicking a title bar does what the user picked in System Settings > Desktop & Dock. */
function titleBarDoubleClick() {
  if (!win || win.isDestroyed()) return
  const action = process.platform === 'darwin' ? systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string') : 'Maximize'
  if (action === 'None') return
  if (action === 'Minimize') return win.minimize()
  if (win.isMaximized()) win.unmaximize()
  else win.maximize()
}

/** Wrap a long-running job with an abort controller and progress events. */
async function withRun<T>(runId: string, job: (ctx: RunCtx) => Promise<T>, chatModel?: string): Promise<T> {
  // Screenshot mode must never spend the user's model quota.
  if (quitting) throw new Error('Knowiz is quitting.')
  if (devHook('KNOWIZ_SNAPSHOT')) throw new Error('Research runs are disabled in snapshot mode')
  const controller = new AbortController()
  running.get(runId)?.abort()
  running.set(runId, controller)
  const emit: RunCtx['emit'] = (stage, message, progress) => {
    if (controller.signal.aborted) return
    const e: ProgressEvent = { runId, stage, message, progress }
    send('progress', e)
  }
  try {
    const settings = store.getSettings()
    const brain = await makeBrain(settings, chatModel)
    controller.signal.throwIfAborted()
    return await job({ runId, settings, brain, signal: controller.signal, emit })
  } catch (err) {
    const message = controller.signal.aborted ? 'Cancelled' : err instanceof Error ? err.message : String(err)
    emit('error', message, 1)
    throw new Error(message)
  } finally {
    // A run's result is final once it settles: stop anything still attached to its signal,
    // such as sibling batches of a failed step, so no provider work outlives the run.
    controller.abort()
    if (running.get(runId) === controller) running.delete(runId)
    checkQuit()
  }
}

// Sharing PDF text with a provider needs consent, as for Library analysis. Remembered for
// this provider and saved notebook snapshot until the app quits.
const confirmPdfSharing = pdfConsent(async (provider, topic) => {
  const options = {
    type: 'question' as const, title: 'Share PDF text', buttons: ['Don’t share', 'Share'], defaultId: 0, cancelId: 0,
    message: 'Let the chat read your linked PDFs?',
    detail: `To answer, ${provider} asked for text from PDFs in your Library that are linked to papers in “${topic.slice(0, 120)}”. Knowiz sends at most a few short passages or pages per reply, and only from this notebook's papers. Continue only if permitted. Provider charges may apply.`,
  }
  const r = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
  return r.response === 1
})

/** Bring the app window forward, reopening it if it was closed (macOS keeps the app running). */
function showWindow() {
  if (quitting) return
  if (!win || win.isDestroyed()) return createWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function registerIpc() {
  registerLibrary(withRun, trackWrite, () => win)
  // Followed topics update in the background, independently of the window and its runs.
  if (!devHook('KNOWIZ_SNAPSHOT')) {
    follows = startFollows({ send, showWindow, pageReady: () => !!win && !win.isDestroyed() && !win.webContents.isLoading() })
  }
  const watcher = releases = watchReleases({ current: app.getVersion(), onChange: (version) => send('appVersion:changed', version) })
  handle('appVersion:get', () => watcher.version())
  handle('appVersion:check', () => watcher.check())
  handle('appVersion:openDownload', () => shell.openExternal(releasePage(watcher.version().latest)))
  handle('window:theme', (mode: unknown) => {
    const color = windowBackground[z.enum(['light', 'dark']).parse(mode)]
    if (!win || win.isDestroyed()) return
    // AppKit exposes the native window and its content view during live resize.
    win.setBackgroundColor(color)
    win.contentView.setBackgroundColor(color)
  })
  handle('window:dragStart', () => startWindowDrag())
  handle('window:dragEnd', () => stopWindowDrag())
  handle('window:titleDoubleClick', () => titleBarDoubleClick())
  handle('access:unpaywall', (doi: unknown) => {
    const contact = V.contact.safeParse(store.getSettings().unpaywallEmail)
    return contact.success ? lookup(doi, contact.data) : 'error'
  })
  handle('access:libkey', (doi: unknown) => {
    const { libKey, library } = store.getSettings()
    const url = libKeyUrl(doi, library?.id)
    if (!url || libKey !== true) throw new Error('Library access unavailable')
    return shell.openExternal(url)
  })
  handle('settings:get', () => store.getSettings())
  handle('settings:save', async (s: unknown) => {
    const next = V.settings.parse(s)
    if (next.provider === 'codex' && next.useCodexProfile && !store.getSettings().useCodexProfile) {
      const options = {
        type: 'warning' as const, buttons: ['Keep isolated', 'Use profile'], defaultId: 0, cancelId: 0,
        message: 'Allow your Codex profile and connected tools during research?',
        detail: 'Your configured provider and billing settings will apply. Connected tools may read private data, send paper text or change records without another prompt. Only enable this for trusted documents and connections. Switching providers turns it off.',
      }
      const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
      if (response !== 1) return store.getSettings()
    }
    const saved = store.saveSettings(next)
    applyDockIcon(saved.dockIcon)
    applyPreferences(saved)
    return saved
  })
  handle('startup:get', () => opensAtLogin())
  handle('startup:set', (on: unknown) => setOpensAtLogin(z.boolean().parse(on)))
  handle('provider:status', () => store.providerStatus())
  handle('provider:setKey', async (provider: unknown, key: unknown) => {
    const p = V.keyProvider.parse(provider)
    const trimmed = V.apiKey.parse(key)
    if (!trimmed) return { ok: false, error: 'Paste a key first.' }
    const error = await validateKey(p, trimmed)
    if (error) return { ok: false, error }
    try {
      await store.setKey(p, trimmed)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  handle('provider:clearKey', (provider: unknown) => store.clearKey(V.keyProvider.parse(provider)))
  handle('chatgpt:account', (action: unknown) => chatGPTAccount(z.enum(['status', 'login', 'logout']).parse(action)))
  handle('chatgpt:cancel', cancelChatGPTLogin)
  handle('agent:copySetup', (text: unknown) => clipboard.writeText(z.enum(setupCommands).parse(text)))
  handle('agent:installed', installedAgents)
  handle('shell:open', (url: unknown) => {
    const parsed = V.url.safeParse(url)
    if (parsed.success) return shell.openExternal(parsed.data)
  })

  handle('run:collect', (runId: unknown, topic: unknown, years: unknown) =>
    withRun(V.id.parse(runId), (ctx) => buildCorpus(ctx, V.topic.parse(topic), V.yearWindow.default(null).parse(years))))
  handle('chat:models', async () => {
    const settings = store.getSettings()
    if (settings.provider === 'claude-code') return ['opus', 'sonnet', 'haiku']
    if (settings.provider === 'anthropic') {
      const apiKey = await store.getKey('anthropic')
      return apiKey ? anthropicChatModels(apiKey) : []
    }
    if (settings.provider === 'openai') {
      const key = await store.getKey('openai')
      return key ? openaiChatModels(key) : []
    }
    if (settings.provider !== 'codex' && settings.provider !== 'chatgpt') return []
    // Read only the model names from the selected CLI profile. A fresh login may have no cache yet.
    const home = settings.provider === 'chatgpt' ? join(app.getPath('userData'), 'codex') : process.env.CODEX_HOME || join(homedir(), '.codex')
    try {
      const cache = JSON.parse(await readFile(join(home, 'models_cache.json'), 'utf8'))
      return z.array(z.object({ slug: z.string(), visibility: z.string().optional() })).parse(cache.models)
        .filter(m => !m.visibility || m.visibility === 'list').map(m => m.slug)
    } catch {
      return []
    }
  })
  handle('atlas:chat', (runId: unknown, result: unknown, message: unknown, options: unknown) => {
    const { notebook, ...rest } = V.chatContext.parse(options)
    const context: ChatContext = {
      ...rest,
      notebook: {
        brief: V.chatBrief.safeParse(notebook?.brief).data ?? null,
        matrix: V.chatMatrix.safeParse(notebook?.matrix).data ?? null,
      },
    }
    const id = V.id.parse(runId)
    const map = V.object.parse(result) as unknown as AtlasResult
    const text = V.chatMessage.parse(message)
    // Library PDFs are reachable only for papers of the saved notebook, read here from disk.
    // Unsaved or missing notebooks get no PDF access; the rest of the chat works as usual.
    const saved = context.notebookId ? savedNotebook(store.loadRun(context.notebookId), context.notebookId) : null
    return withRun(id, (ctx) => atlasChat(ctx, map, text, (delta, reset) => {
      if (!ctx.signal.aborted) send('chat:delta', { runId: id, text: delta, ...(reset ? { reset } : {}) })
    }, context, {
      evidence: saved ? notebookEvidence(chatEvidence, saved) : undefined,
      confirmPdf: ctx.settings.provider === 'demo' ? undefined
        : () => (saved ? confirmPdfSharing(`${ctx.settings.provider}:${ctx.brain.label}`, ctx.brain.label, saved) : Promise.resolve(false)),
    }), context.model)
  })
  handle('atlas:apply', (runId: unknown, result: unknown, change: unknown) => {
    const proposal = V.change.parse(change) as unknown as ChangeProposal
    return withRun(V.id.parse(runId), (ctx) => atlasApply(ctx, V.object.parse(result) as unknown as AtlasResult, proposal))
  })
  handle('matrix:addColumn', (runId: unknown, r: unknown, label: unknown, q: unknown) =>
    withRun(V.id.parse(runId), (ctx) => addColumn(ctx, V.object.parse(r) as unknown as MatrixResult, V.label.parse(label), V.question.parse(q))),
  )
  handle('matrix:snowball', (runId: unknown, r: unknown, paperId: unknown, dir: unknown) =>
    withRun(V.id.parse(runId), (ctx) =>
      snowball(ctx, V.object.parse(r) as unknown as MatrixResult, z.string().max(200).parse(paperId), V.direction.parse(dir)),
    ),
  )
  handle('run:cancel', (runId: unknown) => running.get(V.id.parse(runId))?.abort())

  handle('run:fromSaved', (runId: unknown, sourceId: unknown, view: unknown, draft?: unknown) => {
    const id = V.id.parse(sourceId)
    const target = z.enum(['atlas', 'brief', 'matrix']).parse(view)
    const generate = { atlas: runAtlas, brief: runBrief, matrix: runMatrix }[target]
    return withRun<GeneratedView>(V.id.parse(runId), async (ctx) => {
      if (draft !== undefined) {
        const next = V.object.parse(draft) as unknown as ResearchCorpus
        const { corpus: _, ...replacement } = await generate({ ...ctx, savedCorpus: next }, V.topic.parse(next.topic))
        return replacement
      }
      const corpus = snapshotsInUse.get(id) ?? store.loadRun(id)?.result.corpus
      if (!corpus) throw new Error('This saved research is no longer available.')
      snapshotsInUse.set(id, corpus)
      try {
        // The renderer already owns the corpus. Only send the new view over IPC.
        const { corpus: _, ...generated } = await generate({ ...ctx, savedCorpus: corpus }, corpus.topic)
        return generated
      } finally {
        if (snapshotsInUse.get(id) === corpus) snapshotsInUse.delete(id)
      }
    })
  })
  handle('runs:list', () => store.listRuns())
  handle('runs:load', (id: unknown) => store.loadRun(V.id.parse(id)))
  handle('runs:save', (meta: unknown, result: unknown) => {
    const parsed = V.runMeta.parse(meta)
    store.saveRun(parsed, V.object.parse(result))
    invalidateLibrary()
    snapshotsInUse.delete(parsed.id)
    // A legacy topic saved as a combined document takes its follow and updates along.
    if (parsed.legacyIds?.length) follows?.migrate(parsed.legacyIds, parsed.id)
  })
  handle('runs:delete', (id: unknown) => {
    const parsed = V.id.parse(id)
    store.deleteRun(parsed)
    invalidateLibrary()
    snapshotsInUse.delete(parsed)
    follows?.forget(parsed)
  })
  handle('file:export', async (defaultName: unknown, content: unknown) => {
    const name = V.fileName.parse(defaultName)
    const body = V.fileContent.parse(content)
    const options = { defaultPath: name }
    const res = await (win && !win.isDestroyed() ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options))
    if (res.canceled || !res.filePath) return false
    const path = res.filePath
    return trackWrite(async () => {
      await writeFile(path, body)
      return true
    })
  })
}

/** `KNOWIZ_SELFTEST="atlas|brief|matrix:topic" electron .` runs one pipeline headless and prints a summary. */
async function selfTest(spec: string) {
  const [kind, ...rest] = spec.split(':')
  const topic = rest.join(':') || 'graph neural networks for drug discovery'
  const settings = { ...store.getSettings(), ...(process.env.KNOWIZ_PROVIDER ? { provider: process.env.KNOWIZ_PROVIDER as Settings["provider"] } : {}), ...(process.env.KNOWIZ_MAX_PAPERS ? { maxPapers: Number(process.env.KNOWIZ_MAX_PAPERS) } : {}) }
  const ctx: RunCtx = {
    runId: 'selftest',
    settings,
    brain: await makeBrain(settings),
    signal: new AbortController().signal,
    emit: (stage, message, progress) => console.log(`[${stage} ${Math.round(progress * 100)}%] ${message}`),
  }
  const t0 = Date.now()
  try {
    if (kind === 'atlas') {
      const r = await runAtlas(ctx, topic)
      store.saveRun({ id: `selftest-atlas`, prototype: 'atlas', topic, createdAt: Date.now(), paperCount: r.corpus.papers.length }, r)
      const kinds: Record<string, number> = {}
      for (const n of r.nodes) kinds[n.kind] = (kinds[n.kind] ?? 0) + 1
      const cites = r.links.filter((l) => l.kind === 'cites').length
      console.log(JSON.stringify({ papers: r.corpus.papers.length, kinds, links: r.links.length, cites, themes: r.themes.map((t) => t.name), overview: r.overview.slice(0, 300) }, null, 2))
    } else if (kind === 'brief') {
      const r = await runBrief(ctx, topic)
      store.saveRun({ id: `selftest-brief`, prototype: 'brief', topic, createdAt: Date.now(), paperCount: r.corpus.papers.length }, r)
      console.log(JSON.stringify({ title: r.title, sections: r.sections.map((s) => s.heading), timeline: r.timeline.length, reading: r.readingPath.length, takeaway: r.keyTakeaways[0] }, null, 2))
    } else {
      let r = await runMatrix(ctx, topic)
      const seed = r.corpus.papers.find((p) => p.openAlexId)
      if (seed) r = await snowball(ctx, r, seed.id, 'citations')
      r = await addColumn(ctx, r, 'Sample size', 'What is the sample size?')
      store.saveRun({ id: `selftest-matrix`, prototype: 'matrix', topic, createdAt: Date.now(), paperCount: r.corpus.papers.length }, r)
      const first = r.corpus.papers[0]
      console.log(JSON.stringify({ papers: r.corpus.papers.length, columns: r.columns.map((c) => c.label), firstRow: r.cells[first.id] }, null, 2))
    }
    console.log(`selftest ok in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
  } catch (err) {
    console.error('selftest failed:', err)
    process.exitCode = 1
  }
  app.quit()
}

/** `KNOWIZ_SNAPSHOT=/dir electron .` opens each saved self-test run and writes a PNG of it (dev aid). */
async function snapshots(dir: string) {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  await new Promise<void>((r) => win!.webContents.once('did-finish-load', () => r()))
  await wait(1500)
  // Navigate only by explicit data attributes, never by visible text (text can match a
  // topic chip and start a run). Saved runs are opened by id.
  const click = async (selector: string) => {
    const found = await win!.webContents.executeJavaScript(
      `new Promise((resolve) => { let n = 0; const t = setInterval(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el || n++ > 40) { clearInterval(t); el?.click(); resolve(!!el) } }, 100) })`,
    )
    if (!found) console.warn(`[snapshot] not found: ${selector}`)
  }
  const setTheme = (mode: 'light' | 'dark') =>
    win!.webContents.executeJavaScript(
      `document.documentElement.classList.toggle('dark', ${mode === 'dark'}); window.dispatchEvent(new Event('knowiz:theme')); window.knowiz.setWindowTheme('${mode}')`,
    )
  const home = '[data-home]'
  const run = (id: string) => `[data-sources~="${id}"]`
  const shots: [string, string[], number][] = [
    ['home', [home], 800],
    ['atlas', [home, run('selftest-atlas'), '[data-nav="atlas"]'], 6000],
    ['brief', [home, run('selftest-brief'), '[data-nav="brief"]'], 2000],
    ['matrix', [home, run('selftest-matrix'), '[data-nav="matrix"]'], 2000],
    ['settings', ['[data-nav="settings"]'], 1500],
  ]
  for (const mode of ['light', 'dark'] as const) {
    await setTheme(mode)
    for (const [name, clicks, settle] of shots) {
      for (const c of clicks) {
        await click(c)
        await wait(600)
      }
      await wait(settle)
      const img = await win!.webContents.capturePage()
      writeFileSync(join(dir, `${mode}-${name}.png`), img.toPNG())
    }
  }

  // Resize + collapse check with real input events (then restore the defaults).
  await setTheme('light')
  await click(home)
  await click(run('selftest-atlas'))
  await click('[data-nav="atlas"]')
  await click('[aria-label="Overview"]')
  await wait(3500)
  const handles: [number, number][] = await win!.webContents.executeJavaScript(
    `[...document.querySelectorAll('[role=separator]')].map((h) => { const b = h.getBoundingClientRect(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)] })`,
  )
  console.log(`[snapshot] resize handles: ${handles.length}`)
  const drag = async ([x, y]: [number, number], dx: number) => {
    const wc = win!.webContents
    wc.sendInputEvent({ type: 'mouseMove', x, y })
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    for (let i = 1; i <= 10; i++) wc.sendInputEvent({ type: 'mouseMove', x: x + (dx * i) / 10, y, modifiers: ['leftbuttondown'] })
    wc.sendInputEvent({ type: 'mouseUp', x: x + dx, y, button: 'left', clickCount: 1 })
    await wait(300)
  }
  const widths = () =>
    win!.webContents.executeJavaScript(`[...document.querySelectorAll('[role=separator]')].map((h) => Math.round(h.parentElement.getBoundingClientRect().width))`)
  console.log(`[snapshot] widths before: ${JSON.stringify(await widths())}`)
  if (handles[0]) await drag(handles[0], -160)
  console.log(`[snapshot] widths after drag: ${JSON.stringify(await widths())}`)
  await wait(800)
  writeFileSync(join(dir, 'resized.png'), (await win!.webContents.capturePage()).toPNG())
  const shortcut = () => {
    win!.webContents.sendInputEvent({ type: 'keyDown', keyCode: '\\', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] })
    win!.webContents.sendInputEvent({ type: 'keyUp', keyCode: '\\', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] })
  }
  shortcut()
  await wait(900)
  console.log(`[snapshot] sidebar width when hidden: ${await win!.webContents.executeJavaScript(`Math.round(document.querySelector('aside').getBoundingClientRect().width)`)}`)
  writeFileSync(join(dir, 'collapsed.png'), (await win!.webContents.capturePage()).toPNG())
  shortcut()
  await wait(500)
  await win!.webContents.executeJavaScript(
    `Object.keys(localStorage).filter((k) => k.startsWith('knowiz-panel-width:') || k === 'knowiz-sidebar-collapsed').forEach((k) => localStorage.removeItem(k))`,
  )
  app.quit()
}

// Development aids only. An installed app ignores them, so an inherited variable can never
// start research on the user's account or write screenshots.
const devHook = (name: 'KNOWIZ_SELFTEST' | 'KNOWIZ_SNAPSHOT') => (app.isPackaged ? undefined : process.env[name])

let activeIcon: Settings['dockIcon']
function applyDockIcon(icon: Settings['dockIcon'] = 'light') {
  if (!app.dock || activeIcon === icon) return
  const icons = app.isPackaged
    ? join(__dirname, '../renderer/icons')
    : join(app.getAppPath(), 'src/renderer/public/icons')
  app.dock.setIcon(join(icons, icon + '.png'))
  activeIcon = icon
}

/** Zoom the page. Chromium remembers zoom per site, so it is set again after every load. */
function applyTextSize(size = store.getSettings().textSize) {
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(ZOOM[size] ?? 1)
}

// While Knowiz runs without a window, the tray icon brings it back or quits it. Some Linux
// desktops show no tray icons; there, opening Knowiz again shows the window (second-instance).
let tray: Tray | null = null
function applyTray(show: boolean) {
  if (!show) {
    tray?.destroy()
    tray = null
    return
  }
  if (tray) return
  try {
    tray = new Tray(nativeImage.createFromPath(join(app.getAppPath(), 'build/icons/256x256.png')).resize({ width: 24, height: 24 }))
    tray.setToolTip('Knowiz')
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Knowiz', click: showWindow },
      { type: 'separator' },
      { label: 'Quit Knowiz', click: () => app.quit() },
    ]))
    tray.on('click', showWindow)
  } catch (error) {
    console.warn('Could not show the tray icon.', error)
  }
}

const staysOpen = (settings: Settings) => process.platform === 'darwin' || settings.keepRunning === true

/** Apply the settings that change the running app itself. */
function applyPreferences(settings: Settings) {
  // The page follows prefers-color-scheme, which this overrides for a fixed theme.
  nativeTheme.themeSource = settings.theme ?? 'system'
  applyTextSize(settings.textSize)
  applyTray(process.platform !== 'darwin' && staysOpen(settings))
  // Development builds never check on their own.
  releases?.setAutomatic(app.isPackaged && settings.checkForUpdates)
}

// The AppImage launcher adds --no-sandbox when the system blocks user namespaces, as Ubuntu 24.04+
// does by default. Pages must never run unsandboxed, so explain the fix instead of starting.
const unsandboxed = process.platform === 'linux' && app.isPackaged && app.commandLine.hasSwitch('no-sandbox')
if (unsandboxed) {
  const title = 'Knowiz can’t start safely'
  const fix = 'This system blocks the sandbox that protects you from untrusted content. On Ubuntu or Debian, install the .deb package instead. On other systems, enable unprivileged user namespaces, and start Knowiz without --no-sandbox.'
  console.error(`${title}. ${fix}`)
  // Linux shows a dialog only once the app is ready.
  void app.whenReady().then(() => {
    dialog.showErrorBox(title, fix)
    app.exit(1)
  })
}

const primary = !unsandboxed && app.requestSingleInstanceLock()
if (primary) hardenApp()
else if (!unsandboxed) app.quit()

if (primary) app.whenReady().then(() => {
  app.setName('Knowiz')
  if (app.dock) applyDockIcon(store.getSettings().dockIcon)
  const spec = devHook('KNOWIZ_SELFTEST')
  if (spec) return void selfTest(spec)
  const settings = store.getSettings()
  registerIpc()
  applyPreferences(settings) // before the window, so it opens in the right theme
  refreshLoginEntry()
  // Opened by the system at login: run scheduled updates without putting a window on screen.
  if (!(openedAtLogin() && staysOpen(settings))) createWindow()
  const dir = devHook('KNOWIZ_SNAPSHOT')
  if (dir) void snapshots(dir)
  app.on('second-instance', (_event, argv = []) => {
    if (quitting || argv.includes(BACKGROUND_ARG)) return
    if (!win || win.isDestroyed()) return createWindow()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', (event) => {
  cancelChatGPTLogin()
  // Cancelled updates are not recorded, so they run again as catch-ups at the next launch.
  follows?.stop()
  if (quitTimer) return event.preventDefault()
  if (quitting || (!running.size && !writesInFlight)) return
  event.preventDefault()
  quitting = true
  quitTimer = setTimeout(finishQuit, 4000)
  abortRuns()
})
app.on('will-quit', () => {
  applyTray(false)
  removeScratchDir()
})

app.on('window-all-closed', () => {
  if (!staysOpen(store.getSettings())) app.quit()
})
