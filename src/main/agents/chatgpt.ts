import { app, shell } from 'electron'
import { fullPath, which } from './cli'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { KnowizApi } from '@shared/types'

const profile = () => join(app.getPath('userData'), 'codex')

// Keep the browser session independent of ~/.codex, its provider overrides,
// and API credentials inherited by a Terminal launch.
export async function chatGPTRuntime() {
  const executable = await which('codex')
  if (!executable) throw new Error('Install Codex in Settings to sign in with ChatGPT.')
  const home = profile()
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const env: Record<string, string> = { CODEX_HOME: home, PATH: await fullPath() }
  for (const key of ['HOME', 'TMPDIR', 'LANG', 'USER', 'SystemRoot', 'USERPROFILE', 'TEMP', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSL_CERT_FILE']) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return { executable, env }
}

let active: AbortController | undefined
export function cancelChatGPTLogin() {
  active?.abort()
}

type Account = KnowizApi['chatGPTAccount']

// Codex owns the loopback callback and credential store. Only a status enum
// crosses IPC. Never forward raw JSON, OAuth URLs or CLI errors to the page.
export const chatGPTAccount: Account = async (action) => {
  if (active) return 'error'
  // Opening Settings alone shouldn't launch Codex for users who never chose it.
  if (action === 'status' && !existsSync(profile())) return 'disconnected'
  const controller = new AbortController()
  active = controller
  const timeout = setTimeout(() => controller.abort('timeout'), action === 'login' ? 300_000 : 15_000)
  try {
    const { executable, env } = await chatGPTRuntime()
    controller.signal.throwIfAborted()
    const child = spawn(executable, ['app-server'], { env, cwd: env.CODEX_HOME, stdio: ['pipe', 'pipe', 'ignore'] })
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const stop = () => {
      lines.close()
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    child.on('error', () => lines.close())
    child.stdin.on('error', stop)
    controller.signal.addEventListener('abort', stop, { once: true })
    const send = (method: string, id?: number, params?: unknown) =>
      child.stdin.write(JSON.stringify({ method, id, params }) + '\n')
    let loginId: string | undefined
    try {
      send('initialize', 1, { clientInfo: { name: 'knowiz', version: app.getVersion() } })
      for await (const line of lines) {
        if (controller.signal.aborted) break
        const msg = JSON.parse(line)
        if (msg.error) return 'error'
        if (msg.id === 1) {
          send('initialized')
          if (action === 'logout') send('account/logout', 2)
          else send('account/read', 3, { refreshToken: false })
        } else if (msg.id === 2) {
          send('account/read', 3, { refreshToken: false })
        } else if (msg.id === 3) {
          if (msg.result?.account?.type === 'chatgpt') return action === 'logout' ? 'error' : 'connected'
          if (msg.result?.account !== null || loginId) return 'error'
          if (action !== 'login') return 'disconnected'
          send('account/login/start', 4, { type: 'chatgpt' })
        } else if (msg.id === 4) {
          const url = new URL(msg.result.authUrl)
          if (url.origin !== 'https://auth.openai.com' || url.pathname !== '/oauth/authorize' || url.username || url.password) return 'error'
          loginId = msg.result.loginId
          if (typeof loginId !== 'string' || !loginId) return 'error'
          await shell.openExternal(url.href)
        } else if (loginId && msg.method === 'account/login/completed' && msg.params?.loginId === loginId) {
          if (!msg.params.success) return 'error'
          send('account/read', 3, { refreshToken: false })
        }
      }
    } finally {
      controller.signal.removeEventListener('abort', stop)
      lines.close()
      // EOF lets Codex flush its local state on a normal exit.
      child.stdin.end()
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        const deadline = setTimeout(stop, 1000)
        child.once('close', () => clearTimeout(deadline))
        deadline.unref()
      }
    }
  } catch {
    // The message can contain account information or an authorization URL.
  } finally {
    clearTimeout(timeout)
    active = undefined
  }
  return controller.signal.aborted && controller.signal.reason !== 'timeout' ? 'cancelled' : 'error'
}
