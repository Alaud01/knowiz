import type { ChatOptions, AtlasChatMessage, AtlasResult, BriefEdit, BriefSection, ChatContext, Paper, PaperInsight, AtlasChatReply, AtlasViewChange, BriefResult, MatrixResult, ProgressEvent, PrototypeId, ResearchCorpus, ResearchViews, SavedRunMeta, TopicDocument } from '@shared/types'
import { sectionVersion, type ChatProposal } from '@shared/chat'
import type { DefaultColumn, YearWindow } from '@shared/preferences'
const api = window.knowiz

export const views = ['atlas', 'brief', 'matrix'] as const
type Job = PrototypeId | 'collect' | 'edit'

/** How often streamed reply text is redrawn: smooth to read, and cheap next to the model. */
const STREAM_MS = 40
const NO_MESSAGES: AtlasChatMessage[] = []

interface PendingTurn {
  runId: string
  user: string
  text: string
  status: string | null
}

type Result = ResearchViews[PrototypeId]
const message = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function withoutCorpus({ corpus: _, ...view }: Result) {
  return view
}

// ---------- Accepted Brief edits ----------

const sameHeading = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const CITATION_GROUP = /\[((?:P\d+)(?:\s*[,;]\s*P\d+)*)\]/g

/** Position of section `index` among the sections that share its heading. */
function occurrenceOf(sections: BriefSection[], index: number) {
  return sections.slice(0, index).filter((s) => sameHeading(s.heading, sections[index].heading)).length
}

/** The section an edit targets: the same heading, and the same one among duplicates. */
function findEdited(sections: BriefSection[], edit: Pick<BriefEdit, 'heading' | 'occurrence'>) {
  let seen = 0
  for (let i = 0; i < sections.length; i++) {
    if (!sameHeading(sections[i].heading, edit.heading)) continue
    if (seen++ === edit.occurrence) return i
  }
  return -1
}

/** P# key -> paper id for every key cited in `text`. */
function citesOf(text: string, paperKeys: Record<string, string>) {
  const cites: Record<string, string> = {}
  for (const [, group] of text.matchAll(CITATION_GROUP)) for (const k of group.match(/P\d+/g) ?? []) if (paperKeys[k]) cites[k] = paperKeys[k]
  return cites
}

/** Rewrite an edit's [P#] citations for a regenerated Brief, or null if a cited paper is gone. */
function remapCites(edit: BriefEdit, paperKeys: Record<string, string>) {
  const keyOf = new Map(Object.entries(paperKeys).map(([k, id]) => [id, k]))
  let missing = false
  const text = edit.text.replace(CITATION_GROUP, (group) => group.replace(/P\d+/g, (k) => {
    const id = edit.cites[k]
    if (!id) return k
    const next = keyOf.get(id)
    if (!next) missing = true
    return next ?? k
  }))
  return missing ? null : { text, cites: citesOf(text, paperKeys) }
}

function editedBody(body: string, mode: BriefEdit['mode'], text: string) {
  return mode === 'append' ? `${body.trimEnd()}\n\n${text}` : text
}

/**
 * Reapply accepted edits to a regenerated Brief, in the order they were accepted. A rewrite is
 * reapplied only if its section came back unchanged; otherwise (and when its section or a cited
 * paper is gone) the edit is kept aside as a conflict for the user to restore or discard, and
 * later edits of that section wait with it. Additions are reapplied to the new text.
 */
export function reconcileBrief<B extends Pick<BriefResult, 'sections' | 'paperKeys'>>(brief: B, edits: BriefEdit[]): { brief: B; edits: BriefEdit[] } {
  const sections = brief.sections.slice()
  const blocked = new Set<string>()
  const slot = (e: BriefEdit) => `${e.heading.trim().toLowerCase()}\0${e.occurrence}`
  const conflict = (e: BriefEdit, reason: string): BriefEdit => {
    blocked.add(slot(e))
    return { ...e, status: 'conflict', reason: e.status === 'conflict' ? e.reason : reason }
  }
  const next = edits.map((e): BriefEdit => {
    if (e.status === 'conflict') return conflict(e, e.reason ?? '')
    if (blocked.has(slot(e))) return conflict(e, 'An earlier edit to this section needs your review first.')
    const index = findEdited(sections, e)
    if (index < 0) return conflict(e, 'The rebuilt Brief no longer has this section.')
    const remapped = remapCites(e, brief.paperKeys ?? {})
    if (!remapped) return conflict(e, 'A paper this edit cites is no longer in the Brief.')
    const section = sections[index]
    const version = sectionVersion(section)
    if (version === e.result) return e // the rebuilt section already contains this edit
    if (e.mode === 'replace' && version !== e.base) return conflict(e, 'The section was rewritten when the Brief was rebuilt.')
    const updated = { ...section, body: editedBody(section.body, e.mode, remapped.text) }
    sections[index] = updated
    return { ...e, ...remapped, base: version, result: sectionVersion(updated), status: 'applied', reason: undefined }
  })
  return { brief: { ...brief, sections }, edits: next }
}

/** A topic owns the jobs, so navigating away never cancels a sibling view. */
export class Topic {
  corpus?: ResearchCorpus
  results: Partial<ResearchViews> = {}
  jobs: Partial<Record<Job, string>> = {}
  errors: Partial<Record<Job | 'save' | 'load', string>> = {}
  progress: Partial<Record<Job, ProgressEvent>> = {}
  view: PrototypeId | null = null
  // Chat is a presentation mode. Keep the research view for citations and context.
  private fullscreenContext?: { view: PrototypeId; selection?: object }
  get chatFullscreen() {
    return !!this.fullscreenContext
  }
  /** The Updates panel is open, optionally on one update (by id). */
  updates: string | true | null = null
  paperId: string | null = null
  loading = false
  deleted = false
  onFirstSave?: () => void
  private awaitingFirstSave = false
  private initialRun = false
  /** The publication window of the initial search, kept for a retry. */
  years: YearWindow = null
  /** The user's default Matrix columns when the search started. */
  defaultColumns: DefaultColumn[] = []
  private saveRevision = 0
  private generationPending = false
  updating = false
  private savesInFlight = 0
  pendingChat: PendingTurn | null = null
  /** The proposal being applied, if any. */
  applying: string | null = null
  chatError: { user: string; message: string } | null = null
  chatView?: AtlasViewChange
  // Views expose only their current selection, never DOM text or other topics.
  chatSelection: Partial<Record<PrototypeId, () => object>> = {}
  private chatListeners = new Set<() => void>()
  private chatTimer: ReturnType<typeof setTimeout> | undefined
  private chatShown = -Infinity
  private extras: Pick<TopicDocument, 'chat' | 'removed' | 'customColumns' | 'briefEdits'> = {}

  readonly viewKey: string
  meta: SavedRunMeta
  readonly legacy: SavedRunMeta[]
  private notify: () => void

  constructor(meta: SavedRunMeta, notify: () => void, legacy: SavedRunMeta[] = []) {
    this.viewKey = meta.id
    this.meta = { ...meta }
    this.notify = notify
    this.legacy = legacy
  }

  get active() {
    return this.view ?? views.find((v) => this.results[v]) ?? 'matrix'
  }
  /** Still gathering papers or building its first views, as opposed to later chat or edits. */
  get researching() {
    return this.initialRun && this.busy
  }
  get busy() {
    return !!this.applying || this.updating || this.loading || this.savesInFlight > 0 || !!this.pendingChat || Object.keys(this.jobs).length > 0
  }

  // The notebook only needs metadata. Keep unsaved work and background jobs
  // resident until their final save has actually succeeded.
  releaseIfIdle() {
    if (!this.corpus || this.busy || this.errors.save || this.errors.load) return
    this.fullscreenContext = undefined
    this.corpus = undefined
    this.results = {}
    this.extras = {}
    this.progress = {}
    this.chatView = undefined
  }

  setChatFullscreen(full: boolean) {
    if (full === this.chatFullscreen || (full && !this.corpus)) return
    // Activity disconnects the view's selection callback when it hides.
    this.fullscreenContext = full ? { view: this.active, selection: this.chatSelection[this.active]?.() } : undefined
    if (full) this.updates = null
    this.notify()
  }

  showUpdates(edition: string | true = true) {
    this.fullscreenContext = undefined
    this.updates = edition
    this.notify()
  }

  select(view: PrototypeId) {
    this.fullscreenContext = undefined
    this.view = view
    this.updates = null
    try {
      localStorage.setItem('knowiz-view:' + this.meta.id, view)
    } catch {
      /* session only */
    }
    this.notify()
  }

  selectPaper = (id: string | null) => {
    this.paperId = id
    this.notify()
  }

  async load() {
    if (this.loading || this.corpus || this.jobs.collect || this.errors.collect) return
    this.loading = true
    delete this.errors.load
    this.notify()
    try {
      // Once a legacy group is edited, its combined document supersedes the originals.
      const sources = this.meta.prototype === 'topic' ? [this.meta] : this.legacy
      const files = await Promise.all(sources.map((m) => api.loadRun(m.id)))
      for (const file of files) {
        if (!file) continue
        const { meta, result } = file
        this.corpus ??= result.corpus
        if ('views' in result) {
          const { views: saved, corpus, ...extras } = result
          this.extras = extras
          for (const v of views) if (saved[v]) Object.assign(this.results, { [v]: { ...saved[v], corpus } })
        } else if (meta.prototype !== 'topic' && !this.results[meta.prototype]) {
          Object.assign(this.results, { [meta.prototype]: { ...result, corpus: this.corpus } })
        }
      }
      if (!this.corpus) throw new Error('This topic is no longer available.')
      try {
        const last = localStorage.getItem('knowiz-view:' + this.meta.id)
        this.view ??= views.find((v) => v === last) ?? null
      } catch {
        /* no stored preference */
      }
    } catch (e) {
      this.errors.load = message(e)
    } finally {
      this.loading = false
      this.notify()
    }
  }

  async save(generateMissing = false) {
    if (!this.corpus || this.deleted) return
    if (this.meta.prototype !== 'topic') {
      // Preserve old single-view files. A new document supersedes them in the library.
      this.meta = { ...this.meta, id: crypto.randomUUID(), prototype: 'topic', legacyIds: this.legacy.map((m) => m.id) }
    }
    // A later chat save can be the first successful write after an expansion.
    // Keep the rebuild request until the latest snapshot reaches disk.
    this.generationPending ||= generateMissing
    const revision = ++this.saveRevision
    this.savesInFlight++
    const data: TopicDocument = { corpus: this.corpus, views: {}, ...this.extras }
    for (const v of views) {
      const result = this.results[v]
      if (result) Object.assign(data.views, { [v]: withoutCorpus(result) })
    }
    this.meta.paperCount = this.corpus.papers.length
    delete this.errors.save
    try {
      await api.saveRun(this.meta, data)
      this.awaitingFirstSave = false
      const onSaved = this.onFirstSave
      this.onFirstSave = undefined
      if (!this.deleted) onSaved?.()
      if (revision === this.saveRevision && this.generationPending) {
        this.generationPending = false
        for (const v of views) if (!this.results[v]) void this.generate(v)
      }
      return true
    } catch (e) {
      if (revision === this.saveRevision) this.errors.save = message(e)
      return false
    } finally {
      this.savesInFlight--
      this.notify()
    }
  }

  private async run<T>(key: Job, fn: (id: string) => Promise<T>, accept: (data: T) => void | Promise<void>) {
    if (this.updating || this.deleted || this.jobs[key]) return
    const id = crypto.randomUUID()
    this.jobs[key] = id
    delete this.errors[key]
    delete this.progress[key]
    this.notify()
    try {
      const data = await fn(id)
      if (this.jobs[key] === id && !this.deleted) await accept(data)
    } catch (e) {
      if (this.jobs[key] === id) this.errors[key] = message(e)
    } finally {
      if (this.jobs[key] === id) delete this.jobs[key]
      if (!this.awaitingFirstSave && !Object.keys(this.jobs).length) this.initialRun = false
      this.notify()
    }
  }

  cancel(key: Job) {
    const id = this.jobs[key]
    if (!id) return
    delete this.jobs[key]
    void api.cancel(id)
    this.errors[key] = 'Cancelled'
    this.notify()
  }

  /** Run now, or once the topic's initial search has been saved. */
  whenSaved(fn: () => void) {
    if (this.awaitingFirstSave) this.onFirstSave = fn
    else fn()
  }

  collect() {
    this.awaitingFirstSave = true
    this.initialRun = true
    return this.run(
      'collect',
      (id) => api.collectCorpus(id, this.meta.topic, this.years),
      async (corpus) => {
        // A new topic starts with the user's default columns, saved with it until its first Matrix
        // is built. Later rebuilds use the topic's own columns, so removed ones stay removed.
        if (this.defaultColumns.length) this.extras.customColumns = this.defaultColumns.map((c) => ({ ...c, id: crypto.randomUUID(), builtIn: false }))
        this.corpus = corpus
        await this.saveAndGenerate()
      },
    )
  }

  include(paper: Paper, insight?: PaperInsight) {
    return this.includeAll([{ paper, insight }])
  }

  /** Add papers (or apply analyses to papers already present) and rebuild every view in one pass. */
  async includeAll(entries: { paper: Paper; insight?: PaperInsight }[]) {
    if (this.busy || this.deleted) throw new Error('Wait for this topic to finish first.')
    await this.load()
    if (!this.corpus || this.deleted || this.busy || this.errors.save) throw new Error('Topic unavailable or busy.')
    let papers = this.corpus.papers
    let insights = this.corpus.insights
    let id: string | undefined
    for (const { paper, insight } of entries) {
      const match = papers.find(p => p.id === paper.id || (p.doi && p.doi.toLowerCase() === paper.doi?.toLowerCase()))
      if (match && !insight) continue
      const key = match?.id ?? paper.id
      if (!match) papers = [...papers, paper]
      if (insight) insights = { ...insights, [key]: { ...insight, paperId: key } }
      id ??= key
    }
    if (!id) throw new Error(entries.length === 1 ? 'This paper is already in the topic.' : 'These papers are already in the topic.')
    // Stage replacements separately. An offline provider, a cancellation or a
    // failed custom column must leave the last complete notebook intact.
    const draft = new Topic(this.meta, () => {}, this.legacy)
    draft.view = this.active
    draft.extras = { ...this.extras }
    if (this.results.atlas) {
      draft.extras.chat = this.results.atlas.chat
      draft.extras.removed = this.results.atlas.removed
    }
    if (this.results.matrix) draft.extras.customColumns = this.results.matrix.columns.filter(c => !c.builtIn)
    draft.corpus = { ...this.corpus, papers, insights }
    const revision = this.saveRevision
    this.updating = true
    this.notify()
    try {
      await Promise.all(views.map(v => draft.generate(v, true)))
      const failure = views.find(v => !draft.results[v])
      if (failure) throw new Error(draft.errors[failure] ?? 'Could not rebuild this topic.')
      if (this.deleted || this.saveRevision !== revision || this.pendingChat || Object.keys(this.jobs).length)
        throw new Error('The topic changed during the update. Please try again.')
      if (!await draft.save()) throw new Error(draft.errors.save || 'Unable to save the updated topic.')
      this.meta = draft.meta
      this.corpus = draft.corpus
      this.results = draft.results
      this.extras = draft.extras
      this.paperId = id
      this.errors = {}
      this.saveRevision++
    } finally {
      this.updating = false
      this.notify()
    }
  }

  saveAndGenerate() {
    // Start missing views before releasing the save guard so the topic cannot
    // be unloaded between persisting the shared snapshot and starting the jobs.
    return this.save(true)
  }

  async generate(v: PrototypeId, staged = false) {
    if (this.updating || !this.corpus || this.results[v] || this.errors.save || this.deleted) return
    const source = this.meta.id
    const corpus = this.corpus
    await this.run(
      v,
      async (id) => {
        const result = await api.fromSaved(id, source, v, staged ? corpus : undefined)
        if ('columns' in result) {
          let matrix = { ...result, corpus }
          for (const col of this.extras.customColumns ?? []) {
            if (this.jobs[v] !== id) break
            matrix = await api.matrixAddColumn(id, matrix, col.label, col.question)
          }
          return matrix
        }
        if ('nodes' in result) {
          const removed = new Set(this.extras.removed)
          return {
            ...result,
            chat: this.extras.chat ?? result.chat,
            removed: this.extras.removed ?? result.removed,
            nodes: result.nodes.filter((n) => !removed.has(n.id)).map((n) => ({ ...n, paperIds: n.paperIds.filter((id) => !removed.has(id)) })),
            links: result.links.filter((l) => !removed.has(l.source) && !removed.has(l.target)),
          }
        }
        return result
      },
      async (generated) => {
        let result = generated
        if (v === 'brief' && 'sections' in result && this.extras.briefEdits?.length) {
          // A rebuilt Brief starts from fresh text. Reapply what the user accepted.
          const reconciled = reconcileBrief(result, this.extras.briefEdits)
          result = reconciled.brief
          this.extras.briefEdits = reconciled.edits
        }
        Object.assign(this.results, { [v]: { ...result, corpus: this.corpus } })
        if (!this.view && !this.chatFullscreen && !this.updates) this.select(v)
        if (v === 'matrix') delete this.extras.customColumns
        if (v === 'atlas') {
          delete this.extras.chat
          delete this.extras.removed
        }
        this.notify()
        if (!staged) await this.save()
      },
    )
  }

  editMatrix(fn: (id: string) => Promise<MatrixResult>) {
    return this.run('edit', fn, (result) => this.update('matrix', result))
  }

  async update<K extends 'atlas' | 'matrix'>(key: K, result: ResearchViews[K]) {
    if (this.deleted || !this.corpus) return
    delete this.errors.edit
    const previous = this.corpus.papers
    const next = result.corpus.papers
    if (previous.some((p, i) => next[i]?.id !== p.id)) {
      this.errors.edit = 'The paper set changed while editing. Please repeat the edit on the updated topic.'
      this.notify()
      return
    }
    if (next.length > previous.length) {
      // An expansion invalidates sibling analyses, but retain user-authored content.
      for (const v of views) this.cancel(v)
      if (key !== 'matrix' && this.results.matrix) this.extras.customColumns = this.results.matrix.columns.filter((c) => !c.builtIn)
      if (key !== 'atlas' && this.results.atlas) {
        this.extras.chat = this.results.atlas.chat
        this.extras.removed = this.results.atlas.removed
      }
      this.corpus = result.corpus
      this.results = {}
      this.results[key] = result
      this.notify()
      await this.saveAndGenerate()
    } else {
      // IPC clones the entire result. Share the existing paper set for edits
      // that only changed chat, graph nodes or matrix columns.
      this.results[key] = { ...result, corpus: this.corpus }
      this.notify()
      await this.save()
    }
  }

  subscribeChat = (listener: () => void) => {
    this.chatListeners.add(listener)
    return () => this.chatListeners.delete(listener)
  }

  private updateChat(turn: PendingTurn | null) {
    this.pendingChat = turn
    clearTimeout(this.chatTimer)
    this.chatTimer = undefined
    this.chatShown = performance.now()
    for (const listener of this.chatListeners) listener()
  }

  /** Models can send hundreds of pieces a second. Keep all the text, but redraw at most every STREAM_MS. */
  private streamChat(turn: PendingTurn) {
    const wait = this.chatShown + STREAM_MS - performance.now()
    if (wait <= 0) return this.updateChat(turn)
    this.pendingChat = turn
    this.chatTimer ??= setTimeout(() => this.updateChat(this.pendingChat), wait)
  }

  get messages() {
    return this.results.atlas?.chat ?? this.extras.chat ?? NO_MESSAGES
  }

  async clearChat() {
    if (this.pendingChat || this.applying || this.updating) return
    this.chatError = null
    if (this.results.atlas) {
      this.results.atlas = { ...this.results.atlas, chat: [] }
      delete this.extras.chat
    } else {
      this.extras.chat = []
    }
    this.notify()
    await this.save()
  }

  // The model sees a bounded summary; the main process serves everything else through
  // notebook tools. Send the view data those tools read, never rendered DOM text.
  private chatContext(options: ChatOptions): ChatContext {
    const { brief, matrix } = this.results
    let selection: string | undefined
    try {
      const value = this.fullscreenContext ? this.fullscreenContext.selection : this.chatSelection[this.active]?.()
      selection = value ? JSON.stringify(value).slice(0, 4000) : undefined
    } catch {
      selection = undefined
    }
    return {
      ...options,
      view: this.fullscreenContext?.view ?? this.active,
      fullscreen: this.chatFullscreen,
      selection,
      paperId: this.paperId,
      notebookId: this.meta.id,
      hasAtlas: !!this.results.atlas,
      notebook: {
        brief: brief ? (withoutCorpus(brief) as Omit<BriefResult, 'corpus'>) : null,
        matrix: matrix ? { columns: matrix.columns, cells: matrix.cells } : null,
      },
    }
  }

  async sendChat(user: string, options: ChatOptions = {}) {
    const corpus = this.corpus
    if (this.updating || this.applying || !corpus || this.pendingChat || this.deleted) return
    const atlas = this.results.atlas
    // Brief-only and Matrix-only notebooks can answer before Atlas is generated.
    const map: AtlasResult = atlas ?? {
      corpus, nodes: [], links: [], themes: [], overview: '', chat: this.messages,
      paperKeys: Object.fromEntries(corpus.papers.map((p, i) => ['P' + (i + 1), p.id])),
    }
    const runId = crypto.randomUUID()
    this.chatError = null
    this.updateChat({ runId, user, text: '', status: null })
    this.notify()
    let reply: AtlasChatReply
    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = api.onChatDelta((event) => {
        const turn = this.pendingChat
        if (turn && event.runId === runId) this.streamChat({ ...turn, text: (event.reset ? '' : turn.text) + event.text })
      })
      reply = await api.atlasChat(runId, map, user, this.chatContext(options))
    } catch (e) {
      const reason = message(e)
      this.chatError = { user, message: reason === 'Cancelled' ? 'Stopped.' : reason }
      return
    } finally {
      unsubscribe?.()
      this.updateChat(null)
      this.notify()
    }
    if (this.deleted) return
    if (!atlas || atlas !== this.results.atlas) {
      // A sibling view may have regenerated the map while the answer streamed.
      const chat = reply.result.chat?.slice()
      const last = chat?.at(-1)
      if (atlas && chat && last?.role === 'assistant' && (last.changes?.length || Object.keys(reply.view).length)) {
        chat[chat.length - 1] = {
          role: 'assistant',
          text: 'The graph changed while I was replying. I couldn’t apply the requested changes. Please try again.',
        }
      }
      if (this.results.atlas) this.results.atlas = { ...this.results.atlas, chat }
      else this.extras.chat = chat
      this.notify()
      await this.save()
      return
    }
    this.chatView = reply.view
    await this.update('atlas', reply.result)
  }

  private setMessages(chat: AtlasChatMessage[]) {
    if (this.results.atlas) this.results.atlas = { ...this.results.atlas, chat }
    else this.extras.chat = chat
  }

  private markProposal(id: string, patch: Partial<ChatProposal>, change?: string) {
    const chat = this.messages.map((m) => {
      if (!m.proposals?.some((p) => p.id === id)) return m
      return {
        ...m,
        proposals: m.proposals.map((p) => (p.id === id ? { ...p, ...patch } : p)),
        ...(change ? { changes: [...(m.changes ?? []), change] } : {}),
      }
    })
    this.setMessages(chat)
    return chat
  }

  /** Apply or dismiss a change the assistant proposed. Nothing is applied without this confirmation. */
  async resolveProposal(id: string, accept: boolean) {
    const proposal = this.messages.flatMap((m) => m.proposals ?? []).find((p) => p.id === id)
    if (this.applying || this.pendingChat || this.updating || !proposal || proposal.status !== 'pending' || !this.corpus || this.deleted) return
    if (!accept) {
      this.markProposal(id, { status: 'dismissed' })
      this.notify()
      await this.save()
      return
    }
    if (this.busy) {
      this.errors.edit = 'Wait for the current work on this topic to finish, then apply the change.'
      this.notify()
      return
    }
    this.applying = id
    this.notify()
    try {
      await this.applyChange(id, proposal)
    } finally {
      this.applying = null
      this.notify()
    }
  }

  private async applyChange(id: string, proposal: ChatProposal) {
    const change = proposal.change
    const fail = async (note: string) => {
      this.markProposal(id, { status: 'failed', note })
      this.notify()
      await this.save()
    }
    switch (change.op) {
      case 'edit_brief': {
        const brief = this.results.brief
        if (!brief) return fail('Generate the Brief first.')
        // Edit exactly the section the assistant read, and only if it is unchanged since.
        if (change.index === undefined || change.base === undefined) return fail('This suggestion is out of date. Ask again to edit the current Brief.')
        const section = brief.sections[change.index]
        if (!section || section.heading !== change.section) return fail('That Brief section no longer exists.')
        const base = sectionVersion(section)
        if (base !== change.base) return fail('That Brief section changed after this edit was proposed. Ask again to edit the current text.')
        const sections = brief.sections.slice()
        sections[change.index] = { ...section, body: editedBody(section.body, change.mode, change.text) }
        const edit: BriefEdit = {
          id: crypto.randomUUID(), proposal: id, heading: section.heading, occurrence: occurrenceOf(sections, change.index), mode: change.mode, text: change.text,
          cites: citesOf(change.text, brief.paperKeys ?? {}), base, result: sectionVersion(sections[change.index]), status: 'applied',
        }
        this.results.brief = { ...brief, sections }
        this.extras.briefEdits = [...(this.extras.briefEdits ?? []), edit]
        this.markProposal(id, { status: 'applied' }, `Edited the Brief section “${change.section}”`)
        this.notify()
        await this.save()
        return
      }
      case 'add_matrix_column': {
        const matrix = this.results.matrix
        if (!matrix) return fail('Generate the Matrix first.')
        // Persist the new column and its confirmation in one snapshot.
        await this.run('edit', (run) => api.matrixAddColumn(run, matrix, change.label, change.question), async result => {
          this.markProposal(id, { status: 'applied' }, `Added the Matrix column “${change.label}”`)
          await this.update('matrix', result)
        })
        if (this.errors.edit && this.errors.edit !== 'Cancelled') return fail(this.errors.edit)
        return
      }
      default: {
        const atlas = this.results.atlas
        if (!atlas) return fail('Generate Atlas first.')
        let applied: Awaited<ReturnType<typeof api.atlasApply>> | undefined
        await this.run('edit', (run) => api.atlasApply(run, atlas, change), (reply) => {
          applied = reply
        })
        if (!applied && this.errors.edit === 'Cancelled') return // stays pending
        if (!applied) return fail(this.errors.edit ?? 'The change was not applied.')
        if (atlas !== this.results.atlas) return fail('Atlas changed while applying. Please ask again.')
        // Nothing found or nothing to change is reported as such, not as applied.
        if (!applied.changed) return fail(applied.change)
        const chat = this.markProposal(id, { status: 'applied', note: applied.change }, applied.change)
        this.chatView = applied.view
        await this.update('atlas', { ...applied.result, chat })
      }
    }
  }

  /** Accepted Brief edits that could not be reapplied after the Brief was rebuilt. */
  get briefConflicts() {
    return (this.extras.briefEdits ?? []).filter((e) => e.status === 'conflict')
  }

  /**
   * Apply a kept-aside Brief edit to the current Brief, as the user asked. Its section is found
   * again by heading (and position among duplicates); a missing section is added at the end.
   */
  async restoreBriefEdit(id: string) {
    const edit = this.extras.briefEdits?.find((e) => e.id === id && e.status === 'conflict')
    const brief = this.results.brief
    if (!edit || !brief || this.deleted) return
    if (this.busy) {
      this.errors.edit = 'Wait for the current work on this topic to finish, then restore the edit.'
      this.notify()
      return
    }
    const sections = brief.sections.slice()
    let index = findEdited(sections, edit)
    if (index < 0) {
      sections.push({ heading: edit.heading, body: '' })
      index = sections.length - 1
    }
    // Citations follow their papers; keys of papers no longer present stay as written.
    const text = remapCites(edit, brief.paperKeys ?? {})?.text ?? edit.text
    const base = sectionVersion(sections[index])
    sections[index] = { ...sections[index], body: editedBody(sections[index].body, edit.mode, text).trimStart() }
    const restored: BriefEdit = {
      ...edit, text, cites: citesOf(text, brief.paperKeys ?? {}), occurrence: occurrenceOf(sections, index),
      base, result: sectionVersion(sections[index]), status: 'applied', reason: undefined,
    }
    delete this.errors.edit
    this.results.brief = { ...brief, sections }
    // Now applied last, so a later rebuild reapplies it after the edits already in place.
    this.extras.briefEdits = [...this.extras.briefEdits!.filter((e) => e.id !== id), restored]
    this.notify()
    await this.save()
  }

  /** Drop a kept-aside Brief edit; the rebuilt Brief stays as generated. */
  async discardBriefEdit(id: string) {
    if (!this.extras.briefEdits?.some((e) => e.id === id && e.status === 'conflict') || this.deleted) return
    this.extras.briefEdits = this.extras.briefEdits.filter((e) => e.id !== id)
    this.notify()
    await this.save()
  }

  onProgress(event: ProgressEvent) {
    if (this.pendingChat?.runId === event.runId && event.stage !== 'done' && event.stage !== 'error') {
      this.updateChat({ ...this.pendingChat, status: event.message })
      return
    }
    for (const key of Object.keys(this.jobs) as Job[]) {
      if (this.jobs[key] === event.runId) {
        this.progress[key] = event
        this.notify()
      }
    }
  }
}

export function library(runs: SavedRunMeta[], notify: () => void) {
  const hidden = new Set(runs.flatMap((r) => r.legacyIds ?? []))
  const groups = new Map<string, SavedRunMeta[]>()
  for (const run of runs) {
    if (hidden.has(run.id)) continue
    let key = run.prototype === 'topic' ? run.id : (run.corpusKey ?? run.id)
    // Two editions of the same view may contain different chat or custom columns.
    if (groups.get(key)?.some((m) => m.prototype === run.prototype)) key = run.id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(run)
  }
  return Array.from(groups.values(), (group) => new Topic(group[0], notify, group[0].prototype === 'topic' ? [] : group))
}
