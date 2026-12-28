import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { ToolChatRequest, ToolChatResult } from '../chat/loops'

interface Chat extends Pick<ToolChatRequest, 'prompt' | 'signal' | 'onText'> {
  executable: string
  env: Record<string, string>
  cwd: string
  extraArgs: string[]
  model: string
  browserLogin: boolean
  instructions: string
}

// One private stdio connection, one ephemeral thread. Never retry a submitted turn.
export async function appServerChat(chat: Chat): Promise<ToolChatResult | null> {
  const { signal, cwd, env, model, browserLogin, onText } = chat
  signal.throwIfAborted()
  const args = ['app-server', ...chat.extraArgs]
  for (const key of ['shell_tool', 'unified_exec', 'hooks', 'shell_snapshot']) args.push('-c', `features.${key}=false`)
  args.push('-c', 'web_search="disabled"')
  if (browserLogin) args.push('-c', 'forced_login_method="chatgpt"', '-c', 'features.plugins=false', '-c', 'features.apps=false')
  const child = spawn(chat.executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()))
  const stop = () => {
    lines.close()
    child.stdin.destroy()
    child.stdout.destroy()
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  child.on('error', stop)
  child.stdin.on('error', stop)
  child.stdout.on('error', stop)
  signal.addEventListener('abort', stop, { once: true })
  const send = (method: string, id?: number, params?: unknown) =>
    child.stdin.write(JSON.stringify({ method, id, params }) + '\n')
  let threadId = '', turnId = '', itemId = '', streamed = '', text = ''
  let inputTokens: number | undefined, outputTokens: number | undefined
  let expected = 1
  let submitted = false
  const failed = () => new Error('Codex App Server could not complete the reply. Check your login and update Codex.')
  try {
    send('initialize', 1, { clientInfo: { name: 'knowiz', version: '1.0.0' } })
    for await (const line of lines) {
      signal.throwIfAborted()
      let msg
      try { msg = JSON.parse(line) } catch { throw failed() }
      if (!msg || msg.error) throw failed()
      if (msg.id != null) {
        if (msg.method === 'mcpServer/elicitation/request') {
          child.stdin.write(JSON.stringify({ id: msg.id, result: { action: 'decline', content: null, _meta: null } }) + '\n')
          continue
        }
        // No UI for other server requests. Never silently grant them.
        if (msg.method || msg.id !== expected || !msg.result) throw failed()
        expected++
        if (msg.id === 1) {
          send('initialized')
          send('thread/start', 2, { cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
            ...(model ? { model } : {}), developerInstructions: chat.instructions })
        } else if (msg.id === 2) {
          const { thread, sandbox, approvalPolicy } = msg.result
          if (!thread?.id || thread.ephemeral !== true || sandbox?.type !== 'readOnly' ||
            sandbox.networkAccess !== false || approvalPolicy !== 'never') throw failed()
          threadId = thread.id
          submitted = true
          send('turn/start', 3, { threadId, input: [{ type: 'text', text: chat.prompt }] })
        } else if (msg.id === 3) {
          if (turnId && turnId !== msg.result.turn?.id) throw failed()
          turnId = msg.result.turn?.id
          if (!turnId) throw failed()
        } else throw failed()
        continue
      }
      const p = msg.params
      if (!submitted || p?.threadId !== threadId) continue
      // Some versions notify before replying to turn/start.
      if (!turnId && msg.method === 'turn/started') turnId = p.turn?.id
      if (!turnId || (p.turnId ?? p.turn?.id) !== turnId) continue
      if (msg.method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
        const reset = itemId !== p.itemId
        if (reset) { itemId = p.itemId; streamed = ''; text = '' }
        streamed += p.delta
        onText(p.delta, reset)
      } else if (msg.method === 'item/completed' && p.item?.type === 'agentMessage') {
        itemId = p.item.id
        text = p.item.phase === 'commentary' ? '' : p.item.text
      } else if (msg.method === 'thread/tokenUsage/updated') {
        inputTokens = p.tokenUsage?.total?.inputTokens
        outputTokens = p.tokenUsage?.total?.outputTokens
      } else if (msg.method === 'turn/completed') {
        if (p.turn.status !== 'completed' || p.turn.error || typeof text !== 'string' || !text.trim()) throw failed()
        if (text !== streamed) onText(text, true)
        return { text, usage: { inputTokens, outputTokens, rounds: null, transport: 'codex-mcp' } }
      }
    }
    signal.throwIfAborted()
    throw failed()
  } catch (error) {
    signal.throwIfAborted()
    // Older App Servers can reject initialization or omit sandbox metadata.
    // Only an unsent prompt can be handed back to the isolated exec adapter.
    if (!submitted) return null
    throw error
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
    await closed
  }
}
