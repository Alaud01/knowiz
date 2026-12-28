import { startToolServer, type ToolServer } from '../chat/mcp'
import type { ToolChatRequest, ToolChatResult } from '../chat/loops'

/** Knowiz owns history. Each user turn gets fresh notebook permissions and a disposable agent session. */
export type NotebookAgent = (server: ToolServer, signal: AbortSignal) => Promise<ToolChatResult>

export async function notebookTurn(label: string, req: ToolChatRequest, run: NotebookAgent): Promise<ToolChatResult> {
  req.signal.throwIfAborted()
  const server = await startToolServer(req.session)
  const controller = new AbortController()
  const stop = () => controller.abort()
  req.signal.addEventListener('abort', stop, { once: true })
  let reason = ''
  const timeout = setTimeout(() => {
    reason = 'exceeded the three-minute chat limit'
    stop()
  }, 180_000)
  req.session.onOverrun = () => {
    reason = 'kept calling notebook tools after its limit'
    stop()
  }
  try {
    req.signal.throwIfAborted()
    const result = await run(server, controller.signal)
    controller.signal.throwIfAborted()
    return result
  } catch (error) {
    req.signal.throwIfAborted()
    if (reason) throw new Error(`${label} ${reason}. Try a narrower question.`)
    throw error
  } finally {
    clearTimeout(timeout)
    req.signal.removeEventListener('abort', stop)
    req.session.onOverrun = undefined
    await server.close()
  }
}
