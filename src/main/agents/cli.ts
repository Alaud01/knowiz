import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import type { AgentId } from '@shared/types'

// Only discover installed executables. Each CLI owns its setup and credentials.
// Apps launched from Finder don't inherit the shell PATH, so we rebuild it once.

let cachedPath: string | null = null
let pending: Promise<string> | null = null

const SHELL_TIMEOUT = 5000

function loginShellPath(): Promise<string> {
  return new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/zsh'
    let output = ''
    let settled = false
    let fallback: ReturnType<typeof setTimeout> | undefined
    const finish = (stdout: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(fallback)
      resolve(String(stdout ?? '').split('__PATH__')[1]?.trim() ?? '')
    }
    // Interactive shells ignore SIGTERM, so time out with SIGKILL. A background job started by
    // the user's profile can also hold stdout open after the shell exits, which would delay the
    // callback indefinitely; never let either stall every agent lookup.
    const child = execFile(shell, ['-ilc', 'printf "__PATH__%s" "$PATH"'], { timeout: SHELL_TIMEOUT, killSignal: 'SIGKILL' }, (_err, stdout) =>
      finish(stdout),
    )
    child?.stdout?.on('data', (chunk) => {
      output += chunk
    })
    if (settled) return
    fallback = setTimeout(() => {
      finish(output)
      for (const stream of [child?.stdin, child?.stdout, child?.stderr]) stream?.destroy()
    }, SHELL_TIMEOUT + 1000)
  })
}

/** The PATH agents are looked up and run with. Concurrent refreshes share one login shell. */
export function fullPath(refresh = false): Promise<string> {
  if (cachedPath && !refresh) return Promise.resolve(cachedPath)
  pending ??= resolvePath().finally(() => {
    pending = null
  })
  return pending
}

async function resolvePath(): Promise<string> {
  const extras = [
    join(homedir(), '.local/bin'),
    join(homedir(), '.claude/local'),
    join(homedir(), '.npm-global/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ]
  const parts = [...(await loginShellPath()).split(delimiter), ...(process.env.PATH ?? '').split(delimiter), ...extras]
  cachedPath = [...new Set(parts.filter(Boolean))].join(delimiter)
  return cachedPath
}

export async function which(bin: AgentId): Promise<string | null> {
  for (const dir of (await fullPath()).split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, bin)
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) return path
    } catch {
      // Continue searching PATH when an entry is missing or inaccessible.
    }
  }
  return null
}

export async function childEnv(): Promise<Record<string, string>> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  env.PATH = await fullPath()
  return env
}

export async function installedAgents(): Promise<Record<AgentId, boolean>> {
  await fullPath(true)
  const [claude, codex] = await Promise.all([which('claude'), which('codex')])
  return { claude: !!claude, codex: !!codex }
}
