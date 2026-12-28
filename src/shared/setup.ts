// The native clipboard action can only copy these exact strings.
export const setupCommands = {
  installCodex: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  installClaude: 'curl -fsSL https://claude.ai/install.sh | bash',
  loginClaude: 'claude auth login --console',
  checkCodex: 'codex login status',
  loginCodex: 'codex login',
} as const

export type SetupCommand = (typeof setupCommands)[keyof typeof setupCommands]
