import { app, safeStorage } from 'electron'
import { readFileSync } from 'node:fs'
import { writeAtomic } from './files'
import * as files from './runFiles'
import { V } from './security'
import { join } from 'node:path'
import { FOLLOW_DEFAULTS } from '../shared/follow'
import type { ProviderStatus, SavedRunMeta, Settings } from '@shared/types'

const dir = () => app.getPath('userData')
const DEFAULTS: Settings = {
  unpaywallEmail: '',
  libKey: false,
  library: null,
  provider: 'demo',
  claudeCodeModel: '',
  codexModel: '',
  useCodexProfile: false,
  anthropicModel: 'claude-opus-5-5',
  openaiModel: 'gpt-5',
  dockIcon: 'light',
  maxPapers: 40,
  theme: 'system',
  textSize: 'default',
  researchPreferences: '',
  matrixColumns: [],
  recentYears: null,
  followDefaults: FOLLOW_DEFAULTS,
  keepRunning: false,
  checkForUpdates: true,
  sources: { openalex: true, arxiv: true, semanticScholar: false },
}

function readJson<T>(file: string, fallback: T): T {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value as T : fallback
  } catch {
    return fallback
  }
}

export function getSettings(): Settings {
  const { localToolSelected, ...s } = readJson<Partial<Settings> & { localToolSelected?: boolean }>(join(dir(), 'settings.json'), {})
  for (const key of Object.keys(s)) {
    if (!Object.hasOwn(DEFAULTS, key)) Reflect.deleteProperty(s, key)
  }
  // Retired providers must never silently switch to another paid account.
  if (!['chatgpt', 'claude-code', 'codex', 'anthropic', 'openai', 'demo'].includes(s.provider ?? 'demo')) s.provider = 'demo'
  // Older builds auto-selected a CLI and suppressed environment keys. Require a
  // deliberate choice before an upgrade can send research to a billable tool.
  if (localToolSelected !== true && (s.provider === 'chatgpt' || s.provider === 'claude-code' || s.provider === 'codex')) s.provider = 'demo'
  // A previous version used personal endpoints automatically. Ask users to
  // select Codex again before switching those runs to the default endpoint.
  if (s.provider === 'codex' && typeof s.useCodexProfile !== 'boolean') s.provider = 'demo'
  // Damaged or hand-edited preferences must never opt the user in.
  s.useCodexProfile = s.provider === 'codex' && s.useCodexProfile === true
  s.dockIcon = V.settings.shape.dockIcon.safeParse(s.dockIcon).data ?? 'light'
  s.libKey = s.libKey === true
  s.unpaywallEmail = V.contact.safeParse(s.unpaywallEmail).data ?? ''
  s.library = V.library.safeParse(s.library).data ?? null
  // One damaged preference falls back alone instead of making every later save fail.
  const shape = V.settings.shape
  s.theme = shape.theme.safeParse(s.theme).data ?? DEFAULTS.theme
  s.textSize = shape.textSize.safeParse(s.textSize).data ?? DEFAULTS.textSize
  s.researchPreferences = shape.researchPreferences.safeParse(s.researchPreferences).data ?? ''
  s.matrixColumns = shape.matrixColumns.safeParse(s.matrixColumns).data ?? []
  s.recentYears = shape.recentYears.safeParse(s.recentYears).data ?? null
  s.followDefaults = shape.followDefaults.safeParse(s.followDefaults).data ?? DEFAULTS.followDefaults
  s.keepRunning = s.keepRunning === true
  s.checkForUpdates = s.checkForUpdates === undefined || s.checkForUpdates === true
  return { ...DEFAULTS, ...s, sources: { ...DEFAULTS.sources, ...s.sources } }
}

export function saveSettings(s: Settings): Settings {
  if (s.provider !== 'codex') s = { ...s, useCodexProfile: false }
  const localToolSelected = s.provider === 'chatgpt' || s.provider === 'claude-code' || s.provider === 'codex'
  writeAtomic(join(dir(), 'settings.json'), JSON.stringify({ ...s, localToolSelected }, null, 2))
  return s
}

// ---- API keys: encrypted with the OS keychain via Electron safeStorage, never sent to the renderer ----

type KeyName = 'anthropic' | 'openai'
const secretsFile = () => join(dir(), 'secrets.json')

async function canEncryptKeys() {
  return await safeStorage.isAsyncEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
}

export async function setKey(name: KeyName, key: string) {
  if (!await canEncryptKeys()) {
    const fix = process.platform === 'linux' ? ` Set up GNOME Keyring or KWallet, or start Knowiz with ${name.toUpperCase()}_API_KEY set.` : ''
    throw new Error(`OS encryption is unavailable; refusing to store the key in plain text.${fix}`)
  }
  const encrypted = await safeStorage.encryptStringAsync(key)
  const all = readJson<Record<string, string>>(secretsFile(), {})
  all[name] = encrypted.toString('base64')
  writeAtomic(secretsFile(), JSON.stringify(all))
}

export async function getKey(name: KeyName): Promise<string | null> {
  // Environment variables win, which is handy for development.
  const env = name === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY
  if (env) return env
  const blob = readJson<Record<string, string>>(secretsFile(), {})[name]
  if (!blob) return null
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(blob, 'base64'))).result
  } catch {
    return null
  }
}

export function clearKey(name: KeyName) {
  const all = readJson<Record<string, string>>(secretsFile(), {})
  delete all[name]
  writeAtomic(secretsFile(), JSON.stringify(all))
}

export async function providerStatus(): Promise<ProviderStatus> {
  const [anthropic, openai, encryption] = await Promise.all([getKey('anthropic'), getKey('openai'), canEncryptKeys()])
  return { anthropic: !!anthropic, openai: !!openai, encryption }
}

export const listRuns = () => files.listRuns(dir())
export const loadRun = (id: string) => files.loadRun(dir(), id)
export const saveRun = (meta: SavedRunMeta, result: unknown) => files.saveRun(dir(), meta, result)
export const deleteRun = (id: string) => files.deleteRun(dir(), id)
