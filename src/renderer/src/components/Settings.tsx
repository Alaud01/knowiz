import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, ExternalLink, KeyRound, Loader2, Lock } from 'lucide-react'
import type { AgentId, ProviderStatus, Settings as SettingsT } from '@shared/types'
import { setupCommands, type SetupCommand } from '@shared/setup'
import { LibrarySettings } from './LibrarySettings'
import { Appearance, Research, Section, UpdateDefaults } from './SettingsSections'
import { api } from '@/lib/api'

const AGENT_META: Record<AgentId, { name: string; docs: string; provider: 'claude-code' | 'codex'; models: { id: string; label: string }[] }> = {
  claude: {
    name: 'Claude Code',
    docs: 'https://code.claude.com/docs/en/setup',
    provider: 'claude-code',
    models: [
      { id: '', label: 'Your Claude Code default' },
      { id: 'opus', label: 'Opus (best quality)' },
      { id: 'sonnet', label: 'Sonnet (faster)' },
      { id: 'haiku', label: 'Haiku' },
    ],
  },
  codex: {
    name: 'Codex',
    docs: 'https://developers.openai.com/codex/cli/',
    provider: 'codex',
    models: [{ id: '', label: 'Your Codex default' }],
  },
}

const ANTHROPIC_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Best quality (default)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'Faster, cheaper' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Cheapest, for big sweeps' },
]

const PROVIDERS: { id: 'anthropic' | 'openai'; name: string; sub: string; keyUrl: string; keyHint: string }[] = [
  { id: 'anthropic', name: 'Anthropic API key', sub: 'console.anthropic.com', keyUrl: 'https://console.anthropic.com/settings/keys', keyHint: 'sk-ant-…' },
  { id: 'openai', name: 'OpenAI API key', sub: 'platform.openai.com', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…' },
]

function Radio({ selected, onClick, title, sub, disabled }: { selected: boolean; onClick: () => void; title: string; sub: string; disabled?: boolean }) {
  return (
    <button disabled={disabled} onClick={onClick} className={`flex w-full items-center gap-3 text-left ${disabled ? 'cursor-default' : ''}`}>
      <span className={`grid size-4 place-items-center rounded-full border ${selected ? 'border-accent' : 'border-faint'} ${disabled ? 'opacity-40' : ''}`}>
        {selected && <span className="size-2 rounded-full bg-accent" />}
      </span>
      <span className="flex-1">
        <span className="text-[15px] font-semibold">{title}</span>
        <span className="ml-2 text-xs text-faint">{sub}</span>
      </span>
    </button>
  )
}

function KeyField({ provider, connected, onChange }: { provider: 'anthropic' | 'openai'; connected: boolean; onChange: () => void }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const meta = PROVIDERS.find((p) => p.id === provider)!

  if (connected)
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-good/15 px-2.5 py-1 text-xs text-good">
          <Check size={12} /> Connected
        </span>
        <button
          onClick={async () => {
            await api.clearKey(provider)
            onChange()
          }}
          className="text-xs text-faint hover:text-ink"
        >
          Disconnect
        </button>
      </div>
    )

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={`Paste API key (${meta.keyHint})`}
          className="flex-1 rounded-lg border border-line bg-bg px-3 py-2 font-mono text-xs outline-none focus:border-accent/60"
        />
        <button
          disabled={busy || !key}
          onClick={async () => {
            setBusy(true)
            setError(null)
            const res = await api.setKey(provider, key)
            setBusy(false)
            if (res.ok) {
              setKey('')
              onChange()
            } else setError(res.error ?? 'Could not save key')
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-accent-ink disabled:opacity-40"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />} Connect
        </button>
      </div>
      {error && <div className="text-xs text-bad">{error}</div>}
      <button onClick={() => api.openExternal(meta.keyUrl!)} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
        Create a key at {meta.sub} <ExternalLink size={11} />
      </button>
    </div>
  )
}

function Command({ text }: { text: SetupCommand }) {
  const [status, setStatus] = useState('Copy')
  useEffect(() => {
    if (status === 'Copy') return
    const timer = setTimeout(() => setStatus('Copy'), 2500)
    return () => clearTimeout(timer)
  }, [status])

  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-bg px-3 py-2">
      <code className="min-w-0 flex-1 select-text break-all font-mono text-xs text-ink">{text}</code>
      <button
        className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent hover:underline"
        aria-label={`Copy ${text}`}
        onClick={async () => {
          try {
            await api.copySetupCommand(text)
            setStatus('Copied')
          } catch {
            setStatus('Select and copy')
          }
        }}
      >
        {status === 'Copied' ? <Check size={13} /> : <Copy size={13} />}
        <span aria-live="polite">{status}</span>
      </button>
    </div>
  )
}

function ToolGuide({ id, installed, checking, check, choose, selected }: {
  id: AgentId
  installed: boolean
  checking: boolean
  check: () => void
  choose: () => void
  selected: boolean
}) {
  const meta = AGENT_META[id]
  const claude = id === 'claude'
  const mac = api.platform === 'darwin'
  const guide = (
    <button onClick={() => api.openExternal(meta.docs)} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
      {meta.name} installation guide <ExternalLink size={12} />
    </button>
  )
  return (
    <details
      name="tool-setup"
      className="group text-[13px] leading-5 text-dim"
      onToggle={event => {
        if (event.currentTarget.open) event.currentTarget.parentElement?.parentElement?.scrollIntoView({ block: 'nearest' })
      }}
    >
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-accent hover:underline">
        <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
        {installed ? 'Sign in to' : 'Install'} {meta.name}
      </summary>
      <ol className="setup-steps mt-3 space-y-4 border-t border-line pt-4">
        <li>
          <strong className="block font-medium text-ink">Open Terminal</strong>
          {mac ? 'Press ⌘Space, type Terminal and press Return. Paste each command with ⌘V, then press Return.'
            : 'Open your terminal app. Paste each command and press Enter.'}
        </li>
        {!installed && <li>
          <strong className="block font-medium text-ink">Install {meta.name}</strong>
          {mac ? <>
            Review the {guide}, then run the installer in Terminal and open a new Terminal window.
            <Command text={claude ? setupCommands.installClaude : setupCommands.installCodex} />
          </> : <>Follow the {guide} for your operating system.</>}
        </li>}
        {!claude && <li>
          <strong className="block font-medium text-ink">Choose a login</strong>
          For a separate ChatGPT login, return to Knowiz, click Check again, then Sign in with ChatGPT.
          To use your Terminal login instead, check its status.
          <Command text={setupCommands.checkCodex} />
        </li>}
        <li>
          <strong className="block font-medium text-ink">{claude ? 'Sign in with Anthropic Console' : 'Optional · Sign in through Terminal'}</strong>
          {claude ? 'Skip this step if you already use a supported API or cloud setup. Otherwise, run this command.'
            : 'Run this only to change or set up your Terminal login.'}
          <Command text={claude ? setupCommands.loginClaude : setupCommands.loginCodex} />
          <p className="mt-1.5">Finish in your browser, then check Terminal for confirmation.</p>
        </li>
        <li>
          <strong className="block font-medium text-ink">Return to Knowiz</strong>
          {selected && installed ? `${meta.name} is selected. You can return to your research.` : installed ?
            'Knowiz detected the installation. Select it once you’ve signed in.' :
            'Check again after setup, then select the provider. This checks installation only.'}
          {(!selected || !installed) && (
            <div className="mt-2">
              <button disabled={checking} onClick={installed ? choose : check} className="rounded-lg bg-accent px-3 py-2 text-xs font-medium text-accent-ink disabled:opacity-50">
                {checking ? 'Checking…' : installed ? `Use ${meta.name}` : 'Check again'}
              </button>
            </div>
          )}
        </li>
      </ol>
    </details>
  )
}

function ChatGPTCard({ provider, choose }: { provider: SettingsT['provider']; choose: (provider: SettingsT['provider']) => void }) {
  const [connected, setConnected] = useState(false)
  const [pending, setPending] = useState<'status' | 'login' | 'logout' | null>('status')
  const [error, setError] = useState('')
  const latest = useRef({ provider, choose })
  latest.current = { provider, choose }
  const mounted = useRef(false)
  const selected = provider === 'chatgpt'

  const account = async (action: 'status' | 'login' | 'logout') => {
    setPending(action)
    setError('')
    const result = await api.chatGPTAccount(action).catch(() => 'error')
    if (!mounted.current) return
    setPending(null)
    if (result === 'cancelled') return
    if (result === 'error') {
      setError(action === 'status' ? 'Couldn’t check your account. Try signing in again.'
        : action === 'logout' ? 'Couldn’t sign out. Please try again.'
        : 'Sign-in didn’t finish. Try again and complete the steps in your browser.')
      return
    }
    setConnected(result === 'connected')
    // A browser round trip may outlast other Settings edits.
    if (action === 'login' && result === 'connected' && latest.current.provider === provider) latest.current.choose('chatgpt')
    if (action === 'logout' && latest.current.provider === 'chatgpt') latest.current.choose('demo')
  }

  useEffect(() => {
    mounted.current = true
    const timer = setTimeout(() => void account('status'), 0)
    return () => {
      mounted.current = false
      clearTimeout(timer)
      void api.cancelChatGPTLogin()
    }
  }, [])

  return (
    <div className={`rounded-xl border p-4 transition ${selected ? 'border-accent/60 bg-accent/5' : 'border-line bg-panel'}`}>
      <Radio selected={selected} title="ChatGPT" sub={connected ? 'Connected via Codex' : 'Uses installed Codex'}
        disabled={!!pending} onClick={() => connected ? choose('chatgpt') : void account('login')} />
      <div className="mt-2 space-y-3 pl-7 text-xs text-dim" aria-live="polite">
        <p className="text-[13px] leading-5">
          {connected ? (selected ? 'ChatGPT is selected. Your research uses your plan’s Codex allowance.' : 'Select ChatGPT to use your plan’s Codex allowance.')
            : pending === 'login' ? 'Sign in on the OpenAI page and approve access. Keep Settings open. Knowiz will confirm the connection here.'
            : 'Sign in through your browser, then return here. Knowiz uses a separate ChatGPT login and your plan’s Codex allowance. Your Terminal login stays unchanged.'}
        </p>
        {pending ? (
          <div className="flex items-center gap-2">
            <Loader2 size={13} className="animate-spin" />
            {pending === 'login' ? 'Continue in your browser…' : pending === 'logout' ? 'Signing out…' : 'Checking sign-in…'}
            {pending === 'login' && <button className="text-accent hover:underline" onClick={() => api.cancelChatGPTLogin()}>Cancel</button>}
          </div>
        ) : connected ? (
          <button className="hover:text-ink" onClick={() => account('logout')}>Sign out of ChatGPT in Knowiz</button>
        ) : (
          <button className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-2 font-medium text-accent-ink" onClick={() => account('login')}>
            Sign in with ChatGPT <ExternalLink size={13} />
          </button>
        )}
        {selected && !connected && !pending && !error && <p className="text-bad">Sign in again to resume research.</p>}
        {error && <p className="text-bad">{error}</p>}
      </div>
    </div>
  )
}

const SECTIONS = [['appearance', 'Appearance'], ['ai', 'AI'], ['research', 'Research'], ['sources', 'Sources & access'], ['updates', 'Updates']] as const
type SectionId = (typeof SECTIONS)[number][0]

export function Settings({ onSaved }: { onSaved: (s: SettingsT) => void }) {
  const [s, setS] = useState<SettingsT | null>(null)
  const [email, setEmail] = useState('')
  const [saveError, setSaveError] = useState(false)
  const [status, setStatus] = useState<ProviderStatus | null>(null)
  const [agents, setAgents] = useState<Record<AgentId, boolean> | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  const [keyError, setKeyError] = useState(false)
  const [section, setSection] = useState<SectionId>('appearance')
  const scroller = useRef<HTMLDivElement>(null)
  /** Where the last jump landed. Short sections near the end cannot reach the top, so the chosen one stays marked until the page moves. */
  const landed = useRef<number | null>(null)
  const jumpTo = (id: SectionId) => {
    document.getElementById('settings-' + id)?.scrollIntoView({ block: 'start' })
    document.getElementById(`settings-${id}-title`)?.focus({ preventScroll: true })
    landed.current = scroller.current?.scrollTop ?? null
    setSection(id)
  }
  const trackSection = () => {
    const el = scroller.current
    if (!el || el.scrollTop === landed.current) return
    landed.current = null
    const line = el.getBoundingClientRect().top + 120
    const passed = SECTIONS.filter(([id]) => (document.getElementById('settings-' + id)?.getBoundingClientRect().top ?? Infinity) <= line)
    const atEnd = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1
    setSection((atEnd ? SECTIONS[SECTIONS.length - 1] : passed[passed.length - 1] ?? SECTIONS[0])[0])
  }
  const refresh = () => {
    setKeyError(false)
    return api.providerStatus().then(setStatus).catch(() => setKeyError(true))
  }
  const checkTools = async () => {
    setAgents(null)
    setCheckFailed(false)
    try {
      setAgents(await api.installedAgents())
    } catch {
      setCheckFailed(true)
    }
  }

  useEffect(() => {
    api.getSettings().then(saved => {
      setS(saved)
      setEmail(saved.unpaywallEmail)
    })
    void checkTools()
  }, [])

  const update = async (patch: Partial<SettingsT>) => {
    const next = { ...s!, ...patch }
    if (next.provider !== 'codex') next.useCodexProfile = false
    setS(next)
    setSaveError(false)
    try {
      const saved = await api.saveSettings(next)
      setS(current => current === next ? saved : current)
      onSaved(saved)
      window.dispatchEvent(new Event('knowiz:settings'))
      return true
    } catch {
      setS(current => current === next ? s : current)
      setSaveError(true)
      return false
    }
  }

  if (!s) return null
  return (
    <div ref={scroller} onScroll={trackSection} className="h-full overflow-y-auto fade-scroll-top centered-scroll">
      <div className="mx-auto grid max-w-[1020px] grid-cols-[152px_minmax(0,1fr)] gap-x-10 px-8 pt-8 pb-12">
        <div className="sticky top-8 self-start">
          <h1 className="font-serif text-[30px] leading-tight">Settings</h1>
          <nav aria-label="Settings sections" className="mt-5 -ml-2.5 flex flex-col gap-0.5">
            {SECTIONS.map(([id, title]) => (
              <button key={id} aria-current={section === id ? 'location' : undefined} onClick={() => jumpTo(id)}
                className={'rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-raised hover:text-ink ' + (section === id ? 'bg-raised font-medium text-ink' : 'text-dim')}>{title}</button>
            ))}
          </nav>
        </div>
        <div className="min-w-0">
        {saveError && <p role="alert" className="sticky top-2 z-10 mt-2 rounded-lg border border-bad/30 bg-panel px-3 py-2 text-xs text-bad">Could not save settings. Check the entered details and try again.</p>}

        <div>
        <Section id="appearance" title="Appearance">
        <Appearance s={s} update={update} />
        {api.platform === 'darwin' && <fieldset className="my-6">
          <legend className="label mb-3">Dock icon</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {([
              ['light', 'Navy on cream'],
              ['dark', 'Lavender on black'],
              ['black', 'Black on white'],
              ['white', 'White on black'],
            ] as const).map(([icon, label]) => (
              <label key={icon} className="cursor-pointer">
                <input className="peer sr-only" type="radio" name="dockIcon" value={icon}
                  checked={(s.dockIcon ?? 'light') === icon} onChange={() => void update({ dockIcon: icon })} />
                <span className="flex flex-col items-center rounded-xl border border-line py-3 text-xs text-dim hover:bg-raised peer-checked:border-accent peer-checked:bg-raised peer-checked:text-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  <img src={`./icons/${icon}.png`} width="64" height="64" alt="" />
                  {label}
                </span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-dim">Changes the Dock icon while Knowiz is running. Finder keeps the default icon.</p>
        </fieldset>}
        </Section>

        <Section id="ai" title="AI">
        <p className="max-w-[72ch] text-[13px] leading-relaxed text-dim">Your chosen AI provider can receive questions, abstracts, paper metadata, chat messages and PDF passages you choose to analyze. Usage may incur charges.</p>

        <div className="mt-5 mb-3 flex items-center justify-between">
          <h3 className="label">Provider</h3>
          <button
            disabled={!agents && !checkFailed}
            onClick={checkTools}
            className="rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-accent hover:bg-raised"
          >
            {agents || checkFailed ? 'Check again' : 'Checking…'}
          </button>
        </div>
        <div className="space-y-3">
          {agents?.codex && <ChatGPTCard provider={s.provider} choose={provider => void update({ provider })} />}
          {(['codex', 'claude'] as const).map((id) => {
            const meta = AGENT_META[id]
            const selected = s.provider === meta.provider
            const modelKey = id === 'claude' ? 'claudeCodeModel' : 'codexModel'
            return (
              <div key={id} className={`rounded-xl border px-4 py-3 transition ${selected ? 'border-accent/60 bg-accent/5' : 'border-line bg-panel'}`}>
                <Radio
                  selected={selected || (id === 'codex' && !agents?.codex && s.provider === 'chatgpt')}
                  onClick={() => update({ provider: meta.provider })}
                  title={id === 'codex' ? (agents?.codex ? 'Use existing Codex login' : 'ChatGPT and Codex') : meta.name}
                  sub={agents ? (agents[id] ? 'Installed' : 'Not detected') : (checkFailed ? 'Check failed' : 'Checking…')}
                  disabled={!agents?.[id]}
                />
                <div className="mt-3 space-y-3 pl-7">
                  <p className="text-[13px] leading-5 text-dim">
                    {id === 'codex' ? (agents?.codex ? 'Reuse your Terminal login. By default, Knowiz skips your personal Codex configuration and connected tools. API charges may apply.' : 'Install Codex once to sign in with ChatGPT in Knowiz or use your Terminal login.') : 'Install Claude Code separately and sign in through Terminal. Anthropic Console bills API usage separately from Claude subscriptions.'}
                  </p>
                  {id === 'codex' && selected && agents?.codex && (
                    <label className="flex cursor-pointer items-start gap-2 text-[13px] leading-5">
                      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]"
                        checked={s.useCodexProfile} onChange={e => void update({ useCodexProfile: e.target.checked })} />
                      <span>Use my Codex profile and connected tools
                        <span className="block text-xs text-dim">Your provider and billing settings apply. Services such as Notion may read or change data during research. Switching providers turns this off.</span>
                      </span>
                    </label>
                  )}
                  <ToolGuide id={id} installed={!!agents?.[id]} checking={!agents && !checkFailed} check={checkTools}
                    choose={() => update({ provider: meta.provider })} selected={selected} />
                  {agents?.[id] && meta.models.length > 1 && (
                    <select value={s[modelKey]} onChange={(e) => update({ [modelKey]: e.target.value })} className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] outline-none">
                      {meta.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            )
          })}
          <div className={`rounded-xl border px-4 py-3 transition ${s.provider === 'demo' ? 'border-accent/60 bg-accent/5' : 'border-line bg-panel'}`}>
            <Radio selected={s.provider === 'demo'} onClick={() => update({ provider: 'demo' })} title="Demo mode" sub="No account. Rough keyword-based extraction only." />
          </div>
        </div>

        <details className="group mt-5" onToggle={e => { if (e.currentTarget.open) void refresh() }} open={s.provider === 'anthropic' || s.provider === 'openai'}>
          <summary className="cursor-pointer text-[13px] font-medium text-accent hover:underline">Use an API key</summary>
          <p className="mt-2 text-xs text-faint">Direct API usage is billed by Anthropic or OpenAI. Environment keys take precedence over saved keys.</p>
          <div className="mt-3 space-y-3">
            {keyError && <button onClick={refresh} className="text-xs text-bad">Could not check secure storage. Retry</button>}
            {!status && !keyError && <p role="status" className="text-xs text-dim">Checking secure storage…</p>}
            {status && PROVIDERS.map((p) => {
              const selected = s.provider === p.id
              const connected = status[p.id]
              return (
                <div key={p.id} className={`rounded-xl border px-4 py-3 transition ${selected ? 'border-accent/60 bg-accent/5' : 'border-line bg-panel'}`}>
                  <Radio selected={selected} onClick={() => connected && update({ provider: p.id })} title={p.name} sub={p.sub} disabled={!connected} />
                  <div className="mt-2 space-y-2 pl-7">
                    <KeyField provider={p.id} connected={connected} onChange={refresh} />
                    {p.id === 'anthropic' && (
                      <select value={s.anthropicModel} onChange={(e) => update({ anthropicModel: e.target.value })} className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] outline-none">
                        {ANTHROPIC_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} — {m.note}
                          </option>
                        ))}
                      </select>
                    )}
                    {p.id === 'openai' && (
                      <input value={s.openaiModel} onChange={(e) => update({ openaiModel: e.target.value })} placeholder="Model id, e.g. gpt-5" className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-mono text-xs outline-none" />
                    )}
                  </div>
                </div>
              )
            })}
            <p className="flex items-start gap-2 text-xs text-faint">
              <Lock size={12} className="mt-0.5 shrink-0" />
              Knowiz encrypts saved keys using your operating system’s secure storage.
              {status && !status.encryption && ' (Encryption is unavailable on this system, so keys cannot be saved.)'}
            </p>
          </div>
        </details>

        </Section>

        <Section id="research" title="Research">
          <Research s={s} update={update} />
        </Section>

        <Section id="sources" title="Sources & access">
        <h3 className="mb-3 label">Literature sources</h3>
        <div className="divide-y divide-line rounded-xl border border-line bg-panel">
          {(
            [
              ['openalex', 'OpenAlex', '250M+ works, authors and citation links. Needed for snowballing.'],
              ['arxiv', 'arXiv', 'Preprints in CS, physics, maths, quantitative biology.'],
              ['semanticScholar', 'Semantic Scholar', 'Broad coverage; heavily rate-limited without a key.'],
            ] as const
          ).map(([id, name, sub]) => (
            <label key={id} className="flex cursor-pointer items-center gap-3 px-4 py-3">
              <input
                type="checkbox"
                checked={s.sources[id]}
                onChange={(e) => update({ sources: { ...s.sources, [id]: e.target.checked } })}
                className="size-4 accent-[var(--color-accent)]"
              />
              <span className="flex-1">
                <span className="text-sm font-medium">{name}</span>
                <span className="block text-xs text-faint">{sub}</span>
              </span>
            </label>
          ))}
        </div>

        <h3 className="mt-6 mb-3 label">Full-text access</h3>
        <div className="divide-y divide-line rounded-xl border border-line bg-panel text-sm">
          <p className="px-4 py-3 text-xs leading-relaxed text-dim">Opening a link does not share the document with AI. Research starts with abstracts. In Library you can import PDFs locally and choose to send selected passages for analysis.</p>
          <form className="space-y-2 px-4 py-3" onSubmit={e => {
            e.preventDefault()
            void update({ unpaywallEmail: email.trim() })
          }}>
            <label htmlFor="unpaywall">Unpaywall {s.unpaywallEmail && <span className="text-xs text-accent">· Enabled</span>}</label>
            <p className="text-xs text-faint">Find free copies with any contact email. Knowiz stores it locally in plain text and sends it with the DOI to Unpaywall when you check a paper. LibKey never receives this email from Knowiz.</p>
            <div className="flex flex-wrap gap-2">
              <input id="unpaywall" type="email" required pattern=".+@.+[.].+" maxLength={254} value={email} onChange={e => setEmail(e.target.value)}
                placeholder="you@example.com" className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2 text-xs" />
              <button className="rounded-lg border border-line px-3 text-xs disabled:opacity-50" disabled={!email.trim() || email.trim() === s.unpaywallEmail}>
                {s.unpaywallEmail ? 'Save email' : 'Enable'}
              </button>
              {s.unpaywallEmail && <button type="button" className="text-xs text-dim" onClick={() => {
                setEmail('')
                void update({ unpaywallEmail: '' })
              }}>Disable and clear</button>}
            </div>
          </form>
          <LibrarySettings enabled={s.libKey} library={s.library} update={update} />
        </div>
        </Section>

        <Section id="updates" title="Updates">
          <UpdateDefaults s={s} update={update} />
        </Section>
        </div>
        </div>
      </div>
    </div>
  )
}
