import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Effort } from './client'

interface CodexRequest {
  executable: string
  browserLogin?: boolean
  useProfile?: boolean
  env: Record<string, string>
  cwd: string
  model: string
  effort?: Effort
  prompt: string
  schema?: unknown
  signal?: AbortSignal
  onText?: (delta: string) => void
  /** Extra `exec` arguments, e.g. a private MCP server for chat tools. */
  extraArgs?: string[]
  /** Token usage reported when the turn completes. */
  onUsage?: (usage: { input: number; output: number }) => void
  /** How long a stopped CLI gets to exit after SIGTERM before it is killed outright. */
  killGraceMs?: number
}

/** Stop the CLI and wait for it to exit. A process that ignores SIGTERM is killed after `graceMs`. */
async function stop(child: ChildProcess, closed: Promise<unknown>, graceMs: number) {
  if (child.exitCode === null && child.signalCode === null) child.kill()
  const timer = setTimeout(() => {
    child.kill('SIGKILL')
    // A grandchild that inherited stdout could keep the pipes, and so 'close', open forever.
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy()
  }, graceMs)
  try {
    await closed
  } finally {
    clearTimeout(timer)
  }
}

// The SDK does not expose --ephemeral. Never retry without it, even on older CLIs.
export async function runCodex({ executable, env, browserLogin, useProfile, cwd, model, effort, prompt, schema, signal, onText, extraArgs = [], onUsage, killGraceMs = 3000 }: CodexRequest) {
  signal?.throwIfAborted()
  const args = [
    'exec',
    '--ephemeral',
    '--json',
    '--skip-git-repo-check',
    // Research inputs include untrusted paper text. Disable local actions
    // explicitly, including integrations inherited from a Terminal profile.
    '--config', 'features.shell_tool=false',
    '--config', 'features.unified_exec=false',
    '--config', 'features.hooks=false',
    '--config', 'features.shell_snapshot=false',
    '--sandbox',
    'read-only',
    '--config',
    'approval_policy="never"',
    '--config',
    'sandbox_workspace_write.network_access=false',
    '--config',
    'web_search="disabled"',
  ]
  if (effort) args.push('--config', `model_reasoning_effort="${effort}"`)
  if (browserLogin || !useProfile) {
    args.push('--ignore-user-config', '--config', 'features.plugins=false', '--config', 'features.apps=false')
  }
  if (browserLogin) args.push('--config', 'forced_login_method="chatgpt"')
  if (model) args.push('--model', model)
  args.push(...extraArgs)
  const dir = schema ? await mkdtemp(join(cwd, 'schema-')) : null
  try {
    if (dir) {
      const path = join(dir, 'output.json')
      await writeFile(path, JSON.stringify(schema), { mode: 0o600 })
      args.push('--output-schema', path)
    }
    signal?.throwIfAborted()
    const child = spawn(executable, [...args, '-'], { cwd, env, signal })
    let failure: Error | undefined
    let stderr = ''
    const closed = new Promise<number | null>((resolve) => {
      child.on('error', (err) => {
        failure = err
      })
      child.once('close', resolve)
    })
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4096)
    })
    // A CLI that rejects the flags may exit before reading stdin.
    child.stdin.on('error', (err) => {
      failure ??= err
    })
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const messages = new Map<string, string>()
    let finalResponse = ''
    let completed = false
    let turnError = ''
    let lastError = ''
    // Stop reading once cancelled, even if the CLI ignores SIGTERM and holds stdout open.
    let stopping: Promise<void> | undefined
    const stopReading = () => {
      lines.close()
      // stdout may have ended before the process. Start the kill deadline
      // here as well, since the reader may already be awaiting close.
      stopping ??= stop(child, closed, killGraceMs)
    }
    signal?.addEventListener('abort', stopReading, { once: true })
    try {
      child.stdin.end(prompt)
      for await (const line of lines) {
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (event.type === 'error' && event.message) lastError = event.message
        if (event.type === 'turn.failed') turnError = event.error?.message || 'Codex turn failed.'
        if (event.type === 'turn.completed') {
          completed = true
          const usage = event.usage
          if (usage && typeof usage.input_tokens === 'number') onUsage?.({ input: usage.input_tokens, output: Number(usage.output_tokens) || 0 })
        }
        if (!['item.started', 'item.updated', 'item.completed'].includes(event.type) || event.item?.type !== 'agent_message') continue
        const { id, text } = event.item
        // Structured turns may include commentary before the final JSON message.
        if (!text) continue
        if (event.type === 'item.completed') finalResponse = text
        if (!onText) continue
        const previous = messages.get(id)
        if (previous === undefined && messages.size) onText('\n\n')
        if (text.startsWith(previous ?? '') && text !== previous) onText(text.slice(previous?.length ?? 0))
        messages.set(id, text)
      }
      signal?.throwIfAborted()
      const code = await closed
      signal?.throwIfAborted()
      if (code !== 0 && stderr.includes('--ignore-user-config'))
        throw new Error('Update Codex to a version supporting --ignore-user-config to use Knowiz.')
      if (code !== 0 && stderr.includes('--ephemeral'))
        throw new Error('Update Codex to a version supporting --ephemeral in order to use Knowiz.')
      if (browserLogin && (turnError || failure || code !== 0 || !completed || !finalResponse))
        throw new Error('ChatGPT request failed. Check your Codex installation and sign-in in Settings.')
      if (turnError) throw new Error(turnError)
      if (failure) throw failure
      if (code !== 0) throw new Error(lastError || stderr.trim() || 'Codex exited unexpectedly.')
      if (!completed || !finalResponse) throw new Error(lastError || 'Codex ended without a reply.')
      return onText ? [...messages.values()].join('\n\n') : finalResponse
    } finally {
      signal?.removeEventListener('abort', stopReading)
      lines.close()
      await (stopping ?? stop(child, closed, killGraceMs))
    }
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true })
  }
}
