import { app, ipcMain, net, protocol, session, shell, type IpcMainInvokeEvent } from 'electron'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { MAX_DEFAULT_COLUMNS, MAX_PREFERENCES, TEXT_SIZES, THEMES } from '../shared/preferences'
import { FOLLOW_DEFAULTS } from '../shared/follow'
import { scheduleSchema } from './follow/store'

// Electron hardening, following https://www.electronjs.org/docs/latest/tutorial/security
// (window-level settings — contextIsolation, sandbox, no nodeIntegration — live in createWindow).

// Production UI is served from app://knowiz/ instead of file:// (Electron security
// checklist #18), which lets the grantFileProtocolExtraPrivileges fuse stay off.
const SCHEME = 'app'
const HOST = 'knowiz'
export const APP_URL = `${SCHEME}://${HOST}/index.html`
const rendererDir = () => resolve(__dirname, '../renderer')

/** The only page allowed to talk to the main process: our own renderer. */
function isTrustedUrl(raw: string | undefined): boolean {
  if (!raw) return false
  try {
    const url = new URL(raw)
    const dev = process.env.ELECTRON_RENDERER_URL
    if (dev && !app.isPackaged) return url.origin === new URL(dev).origin
    return url.protocol === `${SCHEME}:` && url.host === HOST
  } catch {
    return false
  }
}

/** Serve files from out/renderer only; anything resolving outside it is a 404. */
function registerAppProtocol() {
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url)
    if (url.host !== HOST) return new Response('Not found', { status: 404 })
    const root = rendererDir()
    const file = resolve(join(root, decodeURIComponent(url.pathname)))
    if (file !== root && !file.startsWith(root + sep)) return new Response('Not found', { status: 404 })
    return net.fetch(pathToFileURL(file).toString())
  })
}

/** Call before `app.whenReady()`. */
export function hardenApp() {
  app.enableSandbox() // every renderer is sandboxed, even ones we did not create
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }])

  app.on('web-contents-created', (_e, contents) => {
    // No navigating the app window away from our own page.
    contents.on('will-navigate', (event, url) => {
      if (!isTrustedUrl(url)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (!isTrustedUrl(url)) event.preventDefault()
    })
    // No <webview> tags, no new windows: http(s) links go to the user's browser.
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
  })

  app.whenReady().then(() => {
    registerAppProtocol()
    // Only the app's main frame may request native graph fullscreen.
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
      cb(permission === 'fullscreen' && details.isMainFrame && isTrustedUrl(wc.getURL()) && isTrustedUrl(details.requestingUrl))
    })
    session.defaultSession.setPermissionCheckHandler((wc, permission, _origin, details) =>
      permission === 'fullscreen' && details.isMainFrame && isTrustedUrl(wc?.getURL()) && isTrustedUrl(details.requestingUrl)
    )
  })
}

/** `ipcMain.handle` that rejects calls from any frame other than our renderer. */
export function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R) {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!isTrustedUrl(event.senderFrame?.url)) throw new Error(`Blocked IPC "${channel}" from an untrusted frame`)
    return fn(...(args as A))
  })
}

// ---- Argument validation for IPC (the renderer is treated as untrusted input) ----

const model = z.string().regex(/^[A-Za-z0-9._:-]{0,80}$/)

const library = z.object({
  id: z.string().regex(/^[1-9]\d{0,9}$/),
  name: z.string().trim().max(120).regex(/^[^\p{C}]*$/u),
}).nullable()
const yearWindow = z.union([z.literal(1), z.literal(3), z.literal(5), z.literal(10)]).nullable()
/** One line of typed text. */
const typed = z.string().regex(/^[^\p{Cc}]*$/u)
const contact = z.union([z.literal(''), z.email().max(254)])

export const V = {
  contact,
  library,
  yearWindow,
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  topic: z.string().trim().min(1).max(500),
  label: z.string().trim().max(80),
  question: z.string().trim().min(1).max(1000),
  chatContext: z.object({
    view: z.enum(['atlas', 'brief', 'matrix']),
    hasAtlas: z.boolean(),
    fullscreen: z.boolean().optional(),
    selection: z.string().max(4000).optional(),
    paperId: z.string().max(4096).nullable().optional(),
    model: model.optional(),
    notebookId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    notebook: z.object({
      brief: z.unknown().optional(),
      matrix: z.unknown().optional(),
    }).optional(),
  }),
  // Notebook views sent for chat tools. Invalid parts are dropped rather than failing the turn.
  chatBrief: z.object({
    title: z.string().max(2000), dek: z.string().max(4000).catch(''),
    keyTakeaways: z.array(z.string().max(20000)).max(100).catch([]),
    sections: z.array(z.object({ heading: z.string().max(2000), body: z.string().max(200000) })).max(200),
    timeline: z.array(z.object({ year: z.number(), event: z.string().max(4000), paperIds: z.array(z.string().max(4096)).max(500).catch([]) })).max(500).catch([]),
    methodComparison: z.array(z.object({ approach: z.string().max(2000), bestFor: z.string().max(4000), tradeoffs: z.string().max(8000), paperIds: z.array(z.string().max(4096)).max(500).catch([]) })).max(200).catch([]),
    openProblems: z.array(z.string().max(8000)).max(100).catch([]),
    readingPath: z.array(z.object({ paperId: z.string().max(4096), why: z.string().max(4000) })).max(200).catch([]),
    paperKeys: z.record(z.string(), z.string()).catch({}),
  }),
  chatMatrix: z.object({
    columns: z.array(z.object({ id: z.string().max(200), label: z.string().max(200), question: z.string().max(4000), builtIn: z.boolean() })).max(300),
    cells: z.record(z.string().max(4096), z.record(z.string().max(200), z.string().max(20000))),
  }),
  change: z.object({ op: z.enum(['add_papers', 'expand', 'remove', 'add_thread']) }).passthrough(),
  chatMessage: z.string().trim().min(1).max(4000),
  keyProvider: z.enum(['anthropic', 'openai']),
  apiKey: z.string().trim().max(500),
  url: z.string().max(4000).regex(/^https?:\/\//i),
  direction: z.enum(['references', 'citations']),
  fileName: z.string().max(200).regex(/^[^/\\]+$/),
  fileContent: z.string().max(50 * 1024 * 1024),
  object: z.record(z.string(), z.unknown()),
  settings: z.object({
    unpaywallEmail: contact,
    libKey: z.boolean(),
    library,
    provider: z.enum(['chatgpt', 'claude-code', 'codex', 'anthropic', 'openai', 'demo']),
    claudeCodeModel: model,
    codexModel: model,
    useCodexProfile: z.boolean().default(false),
    anthropicModel: model,
    openaiModel: model,
    dockIcon: z.enum(['light', 'dark', 'black', 'white']).default('light'),
    maxPapers: z.number().int().min(5).max(200),
    theme: z.enum(THEMES).default('system'),
    textSize: z.enum(TEXT_SIZES).default('default'),
    researchPreferences: z.string().max(MAX_PREFERENCES * 2).transform((s) => s.replace(/\r\n?/g, '\n')).pipe(z.string().trim().max(MAX_PREFERENCES).regex(/^(?:[^\p{Cc}]|[\n\t])*$/u)).default(''),
    matrixColumns: z.array(z.object({
      label: typed.trim().min(1).max(80),
      question: typed.trim().min(1).max(1000),
    })).max(MAX_DEFAULT_COLUMNS).default([]),
    recentYears: yearWindow.default(null),
    followDefaults: scheduleSchema.omit({ email: true }).default(FOLLOW_DEFAULTS),
    keepRunning: z.boolean().default(false),
    checkForUpdates: z.boolean().default(true),
    sources: z.object({ openalex: z.boolean(), arxiv: z.boolean(), semanticScholar: z.boolean() }),
  }),
  runMeta: z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    prototype: z.enum(['atlas', 'brief', 'matrix', 'topic']),
    legacyIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).optional(),
    topic: z.string().max(500),
    createdAt: z.number(),
    paperCount: z.number().int().min(0),
  }),
}
