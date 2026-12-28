import { usePanelExit } from './usePanelExit'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { ArrowUp, ChevronDown, Loader2, Maximize2, Check, PanelBottom, PanelRight, Square, Trash2 } from 'lucide-react'
import type { AtlasChatMessage, ChatOptions, Paper, Settings } from '@shared/types'
import type { ChatProposal, ChatUsage } from '@shared/chat'
import type { Topic } from '@/lib/topics'
import { createPortal } from 'react-dom'
import { ChatContents } from './ChatContents'
import { CitedMarkdown } from './CitedMarkdown'
import { ViewTools } from './ViewTools'
import { ResizablePanel } from './ResizablePanel'
import { api } from '@/lib/api'

interface ThreadProps {
  messages: AtlasChatMessage[]
  topic: Topic
  composer: RefObject<HTMLDivElement | null>
  scrollPosition: RefObject<number | null>
  error: { user: string; message: string } | null
  papersByKey: Record<string, Paper | undefined>
  onCite: (paper: Paper) => void
}

/** Strip the trailing <actions> block (or the start of one) from text shown to the user. */
export function visibleReply(text: string) {
  const i = text.indexOf('<actions')
  if (i >= 0) return text.slice(0, i).trimEnd()
  // A tag that is still arriving, e.g. "…\n<act".
  return text.replace(/<a?c?t?i?o?n?s?$/, '').trimEnd()
}

export function ChatThread({ messages, topic, composer, scrollPosition, error, papersByKey, onCite }: ThreadProps) {
  // Stream only into the thread. Avoid rebuilding the graph and parsing all
  // completed markdown messages on each token.
  const pending = useSyncExternalStore(topic.subscribeChat, () => topic.pendingChat)
  const applyingId = topic.applying
  const applyingStatus = topic.progress.edit?.message ?? 'Applying…'
  const applying = useMemo(() => (applyingId ? { id: applyingId, status: applyingStatus } : null), [applyingId, applyingStatus])
  const locked = !!pending || !!applying || topic.updating
  const resolve = useCallback((id: string, accept: boolean) => void topic.resolveProposal(id, accept), [topic])
  const history = useMemo(() => messages.map((m, i) => m.role === 'user'
    ? <UserBubble key={i} text={m.text} />
    : <AssistantTurn key={i} text={m.text} changes={m.changes} papersByKey={papersByKey} onCite={onCite}
        proposals={m.proposals} activity={m.activity} usage={m.usage} applying={applying}
        onProposal={locked ? undefined : resolve} />
  ), [messages, papersByKey, onCite, applying, locked, resolve])
  const full = topic.chatFullscreen
  const turns = useMemo(() => full ? messages.flatMap((message, i) => {
    const reply = messages[i + 1]
    return message.role === 'user' ? [{ question: message.text, answer: reply?.role === 'assistant' ? reply.text : '' }] : []
  }) : [], [full, messages])
  const ref = useRef<HTMLDivElement>(null)
  // The floating input should only cover its own footprint. Leave enough scroll
  // space for the last reply, even as the draft grows or wraps on window resize.
  useLayoutEffect(() => {
    const reader = ref.current
    const input = composer.current
    if (!full || !reader || !input) return
    const fit = () => {
      reader.style.setProperty('--composer-height', input.offsetHeight + 'px')
      if (scrollPosition.current === null) reader.scrollTop = reader.scrollHeight
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(input)
    return () => {
      observer.disconnect()
      reader.style.removeProperty('--composer-height')
    }
  }, [composer, full, scrollPosition])

  // Keep a single scroll offset when the hidden thread releases its DOM.
  // A null offset follows the latest reply.
  useLayoutEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = scrollPosition.current ?? el.scrollHeight
  }, [scrollPosition, full, messages.length, pending?.text, pending?.status, error])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget
          scrollPosition.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 ? null : el.scrollTop
        }}
        className={`selectable min-h-0 flex-1 overflow-y-auto fade-scroll-top ${full ? 'centered-scroll pb-[calc(var(--composer-height)+1rem)] scroll-pb-[calc(var(--composer-height)+1rem)]' : ''}`}
      >
        <div className={full ? 'reading-column space-y-4 py-4' : 'space-y-4 px-4 py-4'}>
          {messages.length === 0 && !pending && !error && (
            <div className="py-6 text-center text-[13px] text-faint">
              Ask about the papers, compare Matrix rows, or check a claim in the Brief.
            </div>
          )}
          {history}
          {pending && (
            <>
              <UserBubble text={pending.user} />
              <AssistantTurn text={visibleReply(pending.text)} papersByKey={papersByKey} onCite={onCite} streaming status={pending.status} />
            </>
          )}
          {error && (
            <>
              <UserBubble text={error.user} />
              <div className="rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-[13px] text-bad">{error.message}</div>
            </>
          )}
        </div>
      </div>
      {full && <ChatContents reader={ref} turns={pending
        ? [...turns, { question: pending.user, answer: visibleReply(pending.text) || pending.status || 'Thinking…' }]
        : error ? [...turns, { question: error.user, answer: error.message }] : turns} />}
    </div>
  )
}

function UserBubble({ text }: { text: string }) {
  return (
    <div data-chat-question className="flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-raised px-3.5 py-2 text-[13.5px] whitespace-pre-wrap">{text}</div>
    </div>
  )
}

function summarizeChanges(changes: string[]) {
  let papers = 0
  let removed = 0
  let threads = 0
  const notes = new Set<string>()
  for (const change of changes) {
    const added = change.match(/^Added (\d+) papers?\b/)
    const deleted = change.match(/^Removed (\d+) nodes?\b/)
    if (added) papers += Number(added[1])
    else if (deleted) removed += Number(deleted[1])
    else if (change.startsWith('New research thread:')) threads++
    else if (change.startsWith('No new papers')) notes.add('No new papers')
    else notes.add(change)
  }
  if (papers) {
    notes.delete('No new papers')
    notes.add(`Added ${papers} paper${papers === 1 ? '' : 's'}`)
  }
  if (removed) notes.add(`Removed ${removed} node${removed === 1 ? '' : 's'}`)
  if (threads) notes.add(`${threads} new thread${threads === 1 ? '' : 's'}`)
  return [...notes].join(' · ')
}

function usageTitle(u?: ChatUsage) {
  if (!u) return undefined
  const k = (n: number) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))
  return [
    `≈${k(u.contextTokens)} context tokens`,
    `${u.toolCalls} tool call${u.toolCalls === 1 ? '' : 's'}${u.rounds == null ? '' : ` in ${u.rounds} round${u.rounds === 1 ? '' : 's'}`}`,
    u.inputTokens !== undefined ? `${k(u.inputTokens)} input · ${k(u.outputTokens ?? 0)} output tokens reported` : 'token usage not reported',
  ].join('\n')
}

const statusLabel: Record<ChatProposal['status'], string> = { pending: '', applied: 'Applied', dismissed: 'Dismissed', failed: 'Not applied' }

type Applying = { id: string; status: string } | null

function Proposals({ proposals, onProposal, applying }: { proposals: ChatProposal[]; onProposal?: (id: string, accept: boolean) => void; applying?: Applying }) {
  return (
    <div className="mt-2 space-y-1.5" aria-label="Proposed changes">
      {proposals.map((p) => (
        <div key={p.id} className="rounded-lg border border-line bg-raised/40 px-2.5 py-1.5 text-[12.5px]">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1">{p.summary}</span>
            {applying?.id === p.id ? (
              <span className="flex max-w-[50%] shrink-0 items-center gap-1 truncate text-xs text-faint"><Loader2 size={12} className="shrink-0 animate-spin" /><span className="truncate">{applying.status}</span></span>
            ) : p.status === 'pending' && onProposal ? (
              <>
                <button type="button" onClick={() => onProposal(p.id, false)} className="shrink-0 rounded-md px-2 py-1 text-xs text-dim hover:bg-raised hover:text-ink">Dismiss</button>
                <button type="button" onClick={() => onProposal(p.id, true)} className="shrink-0 rounded-md bg-accent px-2 py-1 text-xs text-accent-ink">Apply</button>
              </>
            ) : (
              <span className={`shrink-0 text-xs ${p.status === 'failed' ? 'text-bad' : 'text-faint'}`} title={p.note}>{statusLabel[p.status]}</span>
            )}
          </div>
          {p.change.op === 'edit_brief' && p.status === 'pending' && (
            <div className="mt-1 line-clamp-3 text-xs whitespace-pre-wrap text-faint" title={p.change.text}>{p.change.text}</div>
          )}
          {p.status === 'failed' && p.note && <div className="mt-1 text-xs text-bad">{p.note}</div>}
        </div>
      ))}
    </div>
  )
}

function AssistantTurn({
  text,
  changes,
  papersByKey,
  onCite,
  streaming,
  status,
  proposals,
  activity,
  usage,
  onProposal,
  applying,
}: {
  text: string
  changes?: string[]
  papersByKey: Record<string, Paper | undefined>
  onCite: (paper: Paper) => void
  streaming?: boolean
  status?: string | null
  proposals?: ChatProposal[]
  activity?: string[]
  usage?: ChatUsage
  onProposal?: (id: string, accept: boolean) => void
  applying?: Applying
}) {
  return (
    <div className="text-[13.5px] leading-relaxed">
      {text ? (
        <CitedMarkdown markdown={text} papersByKey={papersByKey} onCite={onCite} streaming={streaming} className={`prose-brief text-ink ${streaming ? 'chat-caret' : ''}`} />
      ) : streaming ? (
        <div className="flex items-center gap-2 text-faint">
          <Loader2 size={13} className="animate-spin" /> {status || 'Thinking…'}
        </div>
      ) : null}
      {streaming && status && text && (
        <div className="mt-2 flex items-center gap-2 text-xs text-faint">
          <Loader2 size={12} className="animate-spin" /> {status}
        </div>
      )}
      {proposals && proposals.length > 0 && <Proposals proposals={proposals} onProposal={onProposal} applying={applying} />}
      {changes && changes.length > 0 && (
        <div className="mt-1 truncate text-[11px] leading-4 text-faint" title={changes.join('\n')}>
          {summarizeChanges(changes)}
        </div>
      )}
      {activity && activity.length > 0 && (
        <div className="mt-1 truncate text-[11px] leading-4 text-faint" title={usageTitle(usage)}>
          {activity.join(' · ')}
        </div>
      )}
    </div>
  )
}

function ChatComposer({ busy, onSend, onStop, text, setText, picker, reveal, disabled }: {
  busy: boolean
  onSend: (text: string) => void
  onStop: () => void
  text: string
  setText: (value: string) => void
  picker: ReactNode
  reveal: () => void
  disabled: boolean
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [text])
  const send = () => {
    const t = text.trim()
    if (!t || busy || disabled) return
    onSend(t)
    setText('')
    ref.current?.focus({ preventScroll: true })
  }
  return (
    <div className="flex shrink-0 items-end gap-1 p-1.5">
      <textarea
        ref={ref}
        rows={1}
        onFocus={reveal}
        onClick={reveal}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={4000}
        aria-label="Ask about this topic"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            send()
          }
        }}
        placeholder="Ask about this topic…"
        className="max-h-[140px] min-w-0 flex-1 resize-none bg-transparent py-1.5 pl-2.5 text-[13.5px] leading-snug outline-none placeholder:text-faint"
      />
      {picker}
      {busy ? (
        <button onClick={onStop} title="Stop" aria-label="Stop" className="grid size-8 shrink-0 place-items-center rounded-md bg-ink text-bg">
          <Square size={12} fill="currentColor" />
        </button>
      ) : (
        <button onClick={send} disabled={!text.trim() || disabled} title="Send (Enter)" aria-label="Send" className="grid size-8 shrink-0 place-items-center rounded-md bg-accent text-accent-ink disabled:bg-raised disabled:text-faint">
          <ArrowUp size={15} />
        </button>
      )}
    </div>
  )
}

/** Header buttons shared by both placements. */
export function ChatHeader({ children, onClear, canClear }: { children: ReactNode; onClear: () => void; canClear: boolean }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pr-2 pl-4">
      <span className="flex-1 text-[13px] font-medium">Chat</span>
      {canClear && <IconButton title="Clear chat" onClick={onClear} icon={<Trash2 size={14} />} />}
      {children}
    </div>
  )
}

export function IconButton({ title, onClick, icon }: { title: string; onClick: () => void; icon: ReactNode }) {
  return (
    <button onClick={onClick} title={title} aria-label={title} className="grid size-7 place-items-center rounded-md text-faint hover:bg-raised hover:text-ink">
      {icon}
    </button>
  )
}


const providerNames: Record<Settings['provider'], string> = {
  demo: 'Demo', 'claude-code': 'Claude Code', anthropic: 'Anthropic', chatgpt: 'ChatGPT', codex: 'Codex', openai: 'OpenAI',
}

function ModelPicker({ settings, model, change }: {
  settings: Settings
  model?: string
  change: (next: ChatOptions) => void
}) {
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  const [models, setModels] = useState<string[] | null>(null)
  const [custom, setCustom] = useState('')
  const fallback = settings.provider === 'openai' ? settings.openaiModel
    : settings.provider === 'claude-code' ? settings.claudeCodeModel
    : settings.provider === 'anthropic' ? settings.anthropicModel
    : settings.provider === 'codex' && settings.useCodexProfile ? settings.codexModel : ''
  const selected = model || fallback
  const provider = providerNames[settings.provider]
  const choices = new Set([selected, fallback, ...(models ?? [])].filter(Boolean))
  const choose = (value?: string) => {
    change(value ? { model: value } : {})
    menu.current?.hidePopover()
  }
  return (
    <>
      <button type="button" aria-label="Chat model" title={selected ? provider + ' · ' + selected : provider}
        popoverTarget={id} onClick={e => {
          const rect = e.currentTarget.getBoundingClientRect()
          const panel = menu.current!
          panel.style.right = Math.max(8, Math.min(innerWidth - rect.right, innerWidth - 248)) + 'px'
          panel.style.bottom = innerHeight - rect.top + 6 + 'px'
          if (!models?.length) void api.chatModels().then(setModels).catch(() => setModels([]))
        }}
        className="flex h-8 max-w-[38%] shrink-0 items-center gap-1 rounded-md px-2 text-xs text-dim hover:bg-raised hover:text-ink">
        <span className="truncate">{selected || provider}</span><ChevronDown size={12} className="shrink-0" />
      </button>
      <div ref={menu} id={id} popover="auto" className="fixed inset-auto m-0 max-h-[50dvh] w-60 overflow-y-auto rounded-xl border border-line bg-panel p-1.5 text-xs text-ink shadow-xl">
        <div className="flex items-center justify-between px-2 py-1.5 font-medium text-dim">
          {provider}
          {model && model !== fallback && (
            <button type="button" aria-label="Reset chat model" className="hover:text-ink" onClick={() => choose()}>Reset</button>
          )}
        </div>
        {[...choices].map(value => (
          <button key={value} type="button" aria-pressed={selected === value} onClick={() => choose(value)}
            className="flex w-full items-center justify-between gap-1 rounded-lg px-2 py-2 text-left hover:bg-raised aria-pressed:bg-sidebar-selected">
            <span className="break-all">{value}</span>
            {selected === value && <Check size={13} className="shrink-0" />}
          </button>
        ))}
        {models === null && <Loader2 size={13} className="m-2 animate-spin" />}
        <form className="mt-1 flex items-center border-t border-line pt-1" onSubmit={e => {
          e.preventDefault()
          if (custom) { choose(custom); setCustom('') }
        }}>
          <input aria-label="Custom model ID" placeholder="Custom model ID" value={custom} maxLength={80}
            onChange={e => setCustom(e.target.value.trim())} className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-2" />
          <button disabled={!/^[A-Za-z0-9._:-]{1,80}$/.test(custom)} className="px-2 text-accent disabled:text-faint">Use</button>
        </form>
      </div>
    </>
  )
}

// In Brief, match the text column (inside its 16px padding) wherever it moves. Elsewhere stay centred
// in the window so opening a pane never moves the chat box: a pane that would cover it only trims its
// right edge, and the box moves left just enough to keep a usable width.
function chatInset(from: string, to: string, gap: string) {
  return {
    left: `max(${from} + 1rem, min(50% - var(--reading-width) / 2, anchor(${to}, 100%) - ${gap} - 20rem))`,
    right: `max(50% - var(--reading-width) / 2, anchor(${to}, 0px) + ${gap})`,
  }
}
const CHAT_BESIDE_PAPER = chatInset('0px', '--paper-drawer left', '1rem')
// The gap beside the map leaves room for its zoom controls.
const MAP_CHAT_STYLE = chatInset('anchor(--atlas-map left)', '--atlas-map right', '4rem')
const BRIEF_CHAT_STYLE = {
  left: `calc(anchor(--brief-column left, calc(${CHAT_BESIDE_PAPER.left} - 16px)) + 16px)`,
  right: `max(anchor(--brief-column right, calc(${CHAT_BESIDE_PAPER.right} - 16px)) + 16px, anchor(--paper-drawer left, 0px) + 1rem)`,
}

export function TopicChat({ topic, settings, slot, map, hidden, mapExpanded, sidebar, setSidebar }: {
  topic: Topic
  settings: Settings
  /** Where to draw over an expanded map, which covers everything else. */
  slot: HTMLElement | null
  /** The Atlas map is showing beside its side panels. */
  map: boolean
  hidden: boolean
  mapExpanded: boolean
  sidebar: boolean
  setSidebar: (side: boolean) => void
}) {
  const [open, setOpen] = useState(!!topic.pendingChat || !!topic.chatError)
  const full = topic.chatFullscreen
  const [choices, setChoices] = useState<Partial<Record<Settings['provider'], ChatOptions>>>({})
  const options = choices[settings.provider] ?? {}
  const change = (next: ChatOptions) => setChoices(prev => ({ ...prev, [settings.provider]: next }))
  const [text, setText] = useState('')
  const scroll = useRef<number | null>(null)
  const composer = useRef<HTMLDivElement>(null)
  const pending = topic.pendingChat
  const expanded = open || full || sidebar
  const panel = usePanelExit(expanded && !hidden)
  const papers = topic.corpus!.papers
  const byKey = useMemo(() => Object.fromEntries(papers.map((p, i) => ['P' + (i + 1), p])), [papers])
  const openCited = useCallback((paper: Paper) => {
    topic.setChatFullscreen(false)
    if (topic.active === 'atlas') topic.chatView = { select: paper.id }
    topic.selectPaper(paper.id)
  }, [topic])
  const minimize = () => {
    topic.setChatFullscreen(false)
    setSidebar(false)
    setOpen(false)
  }
  useEffect(() => {
    if (hidden) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector(':popover-open')) return
      if (full) topic.setChatFullscreen(false)
      else if (open && !sidebar) setOpen(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [topic, full, open, sidebar, hidden])
  if (hidden) return null
  const canClear = !!topic.messages.length && !pending && !topic.updating && !topic.applying
  const clear = () => {
    scroll.current = null
    void topic.clearChat()
  }
  const surface = 'border border-line bg-panel shadow-xl focus-within:border-accent/60'
  const layout = full ? 'relative h-full bg-bg' : sidebar ? 'h-full bg-panel'
    : `chat-dock max-w-[var(--reading-width)] ${surface} rounded-xl`
  const card = (
    <section aria-label="Topic chat" className={`pointer-events-auto flex min-h-0 w-full flex-col overflow-hidden text-ink ${layout}`}>
      {panel.mounted && <div ref={panel.ref} inert={!expanded} className={full || sidebar ? 'flex min-h-0 flex-1 flex-col' :
        'chat-popup flex min-h-0 flex-col overflow-hidden'}>
        {full ? (
          canClear && <ViewTools label="Clear chat" icon={Trash2} onClick={clear} />
        ) : (
          <ChatHeader canClear={canClear} onClear={clear}>
            {!mapExpanded && <IconButton title={sidebar ? 'Dock chat' : 'Open as sidebar'} onClick={() => { setSidebar(!sidebar); setOpen(true) }}
              icon={sidebar ? <PanelBottom size={14} /> : <PanelRight size={14} />} />}
            <IconButton title="Fullscreen chat" onClick={() => { topic.setChatFullscreen(true); setOpen(true) }} icon={<Maximize2 size={14} />} />
            <IconButton title="Minimize chat" onClick={minimize} icon={<ChevronDown size={15} />} />
          </ChatHeader>
        )}
        <div className={full || sidebar ? 'flex min-h-0 flex-1 flex-col' : 'flex h-[min(46dvh,400px)] shrink-0 flex-col'}>
          <ChatThread messages={topic.messages} topic={topic} composer={composer} scrollPosition={scroll} error={topic.chatError} papersByKey={byKey}
            onCite={openCited} />
        </div>
      </div>}
      <div key="composer" ref={composer} className={full ? `reading-column absolute inset-x-0 bottom-4 rounded-xl ${surface}` : 'shrink-0 border-t ' + (expanded ? 'border-line' : 'border-transparent')}>
        <ChatComposer text={text} setText={setText} busy={!!pending} disabled={topic.updating || !!topic.applying}
          onSend={value => {
            scroll.current = null
            setOpen(true)
            void topic.sendChat(value, options)
          }}
          onStop={() => { if (pending) void api.cancel(pending.runId) }}
          reveal={() => {
            if (topic.messages.length || pending || topic.chatError) setOpen(true)
          }}
          picker={settings.provider !== 'demo' && (
            <ModelPicker key={settings.provider} settings={settings} model={options.model} change={change} />
          )} />
      </div>
    </section>
  )
  if (sidebar && !full) return (
    <ResizablePanel id="atlas-chat" edge="left" defaultWidth={360} min={290} max={600} maxViewport={0.42} className="bg-panel">
      {card}
    </ResizablePanel>
  )
  const overlay = <div
    className={full
      ? 'absolute inset-0 z-50 flex justify-center bg-bg'
      : `pointer-events-none absolute bottom-4 z-20 flex max-h-[calc(100%-2rem)] justify-center ${slot ? 'inset-x-0 px-16' : ''}`}
    style={full || slot ? undefined : map ? MAP_CHAT_STYLE : BRIEF_CHAT_STYLE}
  >{card}</div>
  return slot ? createPortal(overlay, slot) : overlay
}
