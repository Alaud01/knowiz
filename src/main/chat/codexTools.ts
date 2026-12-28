import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'

// Connecting Codex to the chat tools. Codex rejects unknown configuration keys, and the
// available features differ between releases, so the exact arguments are probed once per
// executable (no model call) before a chat turn relies on them.

export const MCP_TOKEN_ENV = 'KNOWIZ_MCP_TOKEN'

// Built-in Codex tools a research chat never needs. Only the ones this CLI knows are disabled.
const DENY = [
  'apps', 'plugins', 'remote_plugin', 'image_generation', 'browser_use', 'browser_use_external', 'computer_use',
  'in_app_browser', 'view_image', 'multi_agent', 'multi_agent_v2', 'tool_suggest', 'sleep_tool', 'memories',
  'code_mode', 'code_mode_host', 'js_repl', 'web_search_request', 'web_search_cached', 'skill_mcp_dependency_install',
]

/** Arguments that add the private tool server, restricted to its own tools and auto-approved (they are read-only). */
export function mcpArgs(url: string, tools: string[], disable: string[]): string[] {
  const toml = (v: string) => JSON.stringify(v)
  return [
    '--config', `mcp_servers.knowiz.url=${toml(url)}`,
    '--config', `mcp_servers.knowiz.bearer_token_env_var=${toml(MCP_TOKEN_ENV)}`,
    '--config', `mcp_servers.knowiz.enabled_tools=[${tools.map(toml).join(',')}]`,
    '--config', 'mcp_servers.knowiz.default_tools_approval_mode="approve"',
    '--config', 'mcp_servers.knowiz.startup_timeout_sec=15',
    '--config', 'mcp_servers.knowiz.tool_timeout_sec=120',
    '--config', 'mcp_servers.knowiz.required=true',
    ...disable.flatMap((f) => ['--config', `features.${f}=false`]),
  ]
}

export interface CodexToolSupport {
  mcp: boolean
  disable: string[]
}

const cache = new Map<string, Promise<CodexToolSupport>>()

function run(file: string, args: string[], env: Record<string, string>) {
  return new Promise<{ ok: boolean; stdout: string }>((resolve) => {
    execFile(file, args, { env, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, cwd: env.CODEX_HOME || undefined }, (err, stdout) =>
      resolve({ ok: !err, stdout: String(stdout ?? '') }),
    )
  })
}

/**
 * Whether this Codex accepts the MCP arguments. A profile run keeps the user's own tools,
 * since they opted in; isolated runs also disable built-in tools this CLI reports.
 */
export async function codexToolSupport(executable: string, env: Record<string, string>, profile: boolean, tools: string[]): Promise<CodexToolSupport> {
  let version = ''
  try {
    version = String((await stat(executable)).mtimeMs)
  } catch {
    return { mcp: false, disable: [] }
  }
  const key = [executable, version, profile, env.CODEX_HOME ?? ''].join('\0')
  let pending = cache.get(key)
  if (!pending) {
    pending = (async () => {
      let disable: string[] = []
      if (!profile) {
        const listed = await run(executable, ['features', 'list'], env)
        const known = new Set(listed.stdout.split('\n').map((l) => l.match(/^([a-z0-9_]+)\s/)?.[1]).filter(Boolean))
        disable = DENY.filter((f) => known.has(f))
      }
      const probe = await run(executable, ['mcp', 'list', '--json', ...mcpArgs('http://127.0.0.1:9/mcp', tools, disable)], env)
      let listed = false
      try {
        listed = (JSON.parse(probe.stdout) as { name?: string }[]).some((s) => s.name === 'knowiz')
      } catch {
        listed = false
      }
      return { mcp: probe.ok && listed, disable }
    })()
    cache.set(key, pending)
  }
  return pending
}
