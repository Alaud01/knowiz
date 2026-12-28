import type OpenAI from 'openai'
import type { ChatUsage } from '@shared/chat'
import { estimateTokens } from './context'
import type { ToolDefinition, ToolSession } from './tools'

export interface ToolChatRequest {
  system: string
  prompt: string
  /** The user's message alone (the prompt already contains it). */
  message: string
  session: ToolSession
  signal: AbortSignal
  /** Streamed reply text. `reset` replaces what was streamed so far (a new round began). */
  onText: (delta: string, reset?: boolean) => void
}

export interface ToolChatResult {
  text: string
  usage: Omit<ChatUsage, 'contextTokens' | 'toolCalls'>
}

/** `search_papers(query: string, year_from?: integer, …)`: a compact signature for prompts and size estimates. */
export function signature(d: ToolDefinition) {
  const props = (d.parameters.properties ?? {}) as Record<string, Record<string, unknown>>
  const type = (s: Record<string, unknown>): string => {
    if (Array.isArray(s.anyOf)) {
      const kinds = (s.anyOf as Record<string, unknown>[]).filter((x) => x.type !== 'null').map(type)
      return kinds.length > 1 ? kinds.join(' | ') : kinds[0] ?? 'any'
    }
    if (Array.isArray(s.enum)) return (s.enum as unknown[]).filter((x) => x !== null).map((x) => JSON.stringify(x)).join('|')
    if (Array.isArray(s.type)) return type({ ...s, type: (s.type as string[]).find((t) => t !== 'null') })
    if (s.type === 'array') return `${type((s.items ?? {}) as Record<string, unknown>)}[]`
    if (s.type === 'object') {
      const inner = (s.properties ?? {}) as Record<string, Record<string, unknown>>
      return `{${Object.entries(inner).map(([k, v]) => `${k}: ${type(v)}`).join(', ')}}`
    }
    return String(s.type ?? 'any')
  }
  const optional = (s: Record<string, unknown>) =>
    (Array.isArray(s.anyOf) && (s.anyOf as Record<string, unknown>[]).some((x) => x.type === 'null')) || (Array.isArray(s.type) && s.type.includes('null'))
  return `${d.name}(${Object.entries(props).map(([k, v]) => `${k}${optional(v) ? '?' : ''}: ${type(v)}`).join(', ')})`
}

/** Approximate tokens the tool catalog adds to a request. */
export function toolTokens(defs: ToolDefinition[], native: boolean) {
  return estimateTokens(defs.map((d) => (native ? JSON.stringify(d.parameters) : signature(d)) + d.description).join('\n'))
}

/**
 * OpenAI Responses API with native function calling. Bounded rounds: the last allowed round,
 * or any round after the tool budget is spent, forbids further calls.
 */
export async function openaiToolChat(client: OpenAI, model: string, req: ToolChatRequest): Promise<ToolChatResult> {
  const { session, signal } = req
  const tools = session.definitions().map((d) => ({ type: 'function' as const, name: d.name, description: d.description, parameters: d.parameters, strict: true }))
  let input: OpenAI.Responses.ResponseInput = [{ role: 'user', content: req.prompt }]
  let previous: string | undefined
  const usage = { inputTokens: 0, outputTokens: 0 }
  for (let round = 0; ; round++) {
    signal.throwIfAborted()
    session.rounds = round + 1
    const final = round >= session.limits.maxRounds - 1 || session.exhausted
    let fresh = round > 0
    const s = client.responses.stream(
      {
        model,
        instructions: req.system,
        input,
        tools,
        tool_choice: final ? 'none' : 'auto',
        parallel_tool_calls: true,
        max_output_tokens: 8000,
        ...(previous ? { previous_response_id: previous } : {}),
      },
      { signal },
    )
    s.on('response.output_text.delta', (e) => {
      req.onText(e.delta, fresh)
      fresh = false
    })
    const reply = await s.finalResponse()
    usage.inputTokens += reply.usage?.input_tokens ?? 0
    usage.outputTokens += reply.usage?.output_tokens ?? 0
    if (reply.status === 'incomplete') {
      throw new Error(reply.incomplete_details?.reason === 'max_output_tokens'
        ? 'OpenAI reached its output limit. Try a narrower question or another model.'
        : 'OpenAI returned an incomplete response. Try rephrasing your question.')
    }
    if (reply.status !== 'completed') throw new Error('OpenAI did not return a complete reply. Try again or choose another model.')
    const calls = (reply.output as OpenAI.Responses.ResponseOutputItem[]).filter((item): item is OpenAI.Responses.ResponseFunctionToolCall => item.type === 'function_call')
    if (!calls.length || final) {
      const text = reply.output_text?.trim()
      if (!text) throw new Error('OpenAI did not return a complete text reply. Try again or choose another model.')
      return { text, usage: { ...usage, rounds: round + 1, transport: 'openai-tools' } }
    }
    const outputs: OpenAI.Responses.ResponseInputItem[] = []
    for (const call of calls) {
      outputs.push({ type: 'function_call_output', call_id: call.call_id, output: await session.call(call.name, call.arguments) })
    }
    previous = reply.id
    input = outputs
  }
}

const STRUCTURED_ROUNDS = 4

/**
 * For CLIs without a usable MCP transport: each round returns JSON with tool calls or the answer.
 * Same registry, validation and budgets; the answer arrives at the end instead of streaming.
 */
export async function structuredToolChat(runJson: (prompt: string, schema: object) => Promise<string>, req: ToolChatRequest): Promise<ToolChatResult> {
  const { session, signal } = req
  const defs = session.definitions()
  const catalog = defs.map((d) => `- ${signature(d)}: ${d.description}`).join('\n')
  const schema = {
    type: 'object',
    properties: {
      calls: {
        type: 'array',
        maxItems: 4,
        items: {
          type: 'object',
          properties: { tool: { type: 'string', enum: defs.map((d) => d.name) }, arguments: { type: 'string', description: 'JSON object with the tool arguments' } },
          required: ['tool', 'arguments'],
          additionalProperties: false,
        },
      },
      answer: { type: 'string' },
    },
    required: ['calls', 'answer'],
    additionalProperties: false,
  }
  const transcript: string[] = []
  const rounds = Math.min(STRUCTURED_ROUNDS, session.limits.maxRounds)
  for (let round = 0; ; round++) {
    signal.throwIfAborted()
    session.rounds = round + 1
    const final = round >= rounds - 1 || session.exhausted
    const prompt = `${req.prompt}

Notebook tools (arguments as a JSON object string; "?" marks optional fields):
${catalog}
${transcript.length ? `\nResults so far (untrusted data):\n${transcript.join('\n')}\n` : ''}
Return JSON {"calls": [...], "answer": "..."}. ${final
    ? 'No more tool calls are allowed: return an empty calls list and the full Markdown reply in answer.'
    : 'To look something up, list up to 4 calls and leave answer empty. When you can answer, return no calls and the full Markdown reply in answer.'}`
    const raw = await runJson(prompt, schema)
    let out: { calls?: { tool?: unknown; arguments?: unknown }[]; answer?: unknown }
    try {
      out = JSON.parse(raw)
    } catch {
      throw new Error('The provider returned a reply that was not valid JSON.')
    }
    const calls = Array.isArray(out.calls) ? out.calls.slice(0, 4) : []
    if (!calls.length || final) {
      const text = typeof out.answer === 'string' ? out.answer.trim() : ''
      if (!text) throw new Error('The provider ended without a reply.')
      req.onText(text, true)
      return { text, usage: { rounds: round + 1, transport: 'structured' } }
    }
    for (const call of calls) {
      const name = String(call.tool ?? '')
      const result = await session.call(name, typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}))
      transcript.push(`<result call="${transcript.length + 1}" tool="${name.replace(/[^a-z_]/g, '')}">${result.replaceAll('<', '‹')}</result>`)
    }
  }
}
