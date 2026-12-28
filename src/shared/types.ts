// Types shared by the Electron main process, preload bridge and renderer.

// claude-code / codex use the user's own CLI sign-ins; anthropic / openai use API keys.
export type ProviderId = 'chatgpt' | 'claude-code' | 'codex' | 'anthropic' | 'openai' | 'demo'
export type AgentId = 'claude' | 'codex'

export type PrototypeId = 'atlas' | 'brief' | 'matrix'

export type AccessResult = { href: string } | 'missing' | 'limited' | 'busy' | 'error'

export interface Settings {
  unpaywallEmail: string
  libKey: boolean
  library: { id: string; name: string } | null
  provider: ProviderId
  claudeCodeModel: string // '' = the user's Claude Code default
  codexModel: string // '' = Codex default
  useCodexProfile: boolean
  anthropicModel: string
  openaiModel: string
  dockIcon?: 'light' | 'dark' | 'black' | 'white'
  maxPapers: number
  theme: import('./preferences').Theme
  textSize: import('./preferences').TextSize
  /** Free text added to the prompts that search, write and chat. Never to evidence extraction. */
  researchPreferences: string
  /** Questions added as columns to each new topic's Matrix. */
  matrixColumns: import('./preferences').DefaultColumn[]
  /** Default publication window for new searches. */
  recentYears: import('./preferences').YearWindow
  /** Starting schedule when following a topic. */
  followDefaults: import('./follow').FollowDefaults
  /** Linux: stay running after the last window closes, so scheduled updates continue. */
  keepRunning: boolean
  /** Ask GitHub about new Knowiz releases at launch and about once a day. */
  checkForUpdates: boolean
  sources: { openalex: boolean; arxiv: boolean; semanticScholar: boolean }
}

export interface AppVersion {
  current: string
  latest: string | null // a later release, once one has been found
}

export interface ProviderStatus {
  anthropic: boolean // a key is stored
  openai: boolean
  encryption: boolean // OS keychain-backed encryption is available
}

export interface Author {
  id: string
  name: string
}

export interface Paper {
  id: string // stable id inside a run (OpenAlex W-id, arXiv id, or S2 id)
  openAlexId: string | null
  title: string
  abstract: string
  year: number | null
  venue: string | null
  url: string | null
  pdfUrl: string | null
  doi: string | null
  citationCount: number
  authors: Author[]
  concepts: string[]
  source: 'openalex' | 'arxiv' | 'semanticscholar' | 'library'
  references: string[] // OpenAlex ids this paper cites (only filled for OpenAlex results)
}

/** What the LLM pulls out of each abstract. Every field is required so the schema works with both providers' strict modes. */
export interface PaperInsight {
  evidence?: import('./library').Reference[]
  paperId: string
  tldr: string
  problem: string
  studyType: string // e.g. "empirical study", "survey", "new method", "benchmark", "theory"
  methods: string[] // methodologies / approaches
  algorithms: string[] // named algorithms / models / architectures
  datasets: string[]
  metrics: string[]
  findings: string[]
  limitations: string[]
}

export interface EntityNote {
  name: string
  kind: 'method' | 'algorithm' | 'dataset'
  description: string
}

export interface ResearchCorpus {
  topic: string
  queries: string[]
  papers: Paper[]
  insights: Record<string, PaperInsight>
}

// ---------- Prototype A: Atlas (knowledge graph) ----------

export type NodeKind = 'topic' | 'paper' | 'author' | 'method' | 'algorithm' | 'dataset' | 'concept'

export interface GraphNode {
  id: string
  kind: NodeKind
  label: string
  weight: number // drives node size
  paperIds: string[]
  description?: string
}

export interface GraphLink {
  source: string
  target: string
  kind: 'about' | 'wrote' | 'uses' | 'implements' | 'evaluates-on' | 'cites' | 'tagged'
}

export interface AtlasResult {
  corpus: ResearchCorpus
  nodes: GraphNode[]
  links: GraphLink[]
  overview: string // markdown, cites as [P3]
  themes: { name: string; summary: string; paperIds: string[] }[]
  paperKeys: Record<string, string> // "P1" -> paper id
  chat?: AtlasChatMessage[] // the map's chat, saved with it
  removed?: string[] // node ids the user asked to drop; they stay out when the graph is rebuilt
}

/** Per-message overrides for the configured research provider. */
export interface ChatOptions {
  model?: string
}

export interface ChatContext extends ChatOptions {
  view: PrototypeId
  hasAtlas: boolean
  /** Chat is fullscreen; `view` and `selection` describe the view it was opened from. */
  fullscreen?: boolean
  /** The active view's own selection, as JSON (bounded). */
  selection?: string
  /** The paper open in the side drawer, if any. */
  paperId?: string | null
  /**
   * The saved notebook (SavedRunMeta id) this chat belongs to. Linked Library PDFs are only
   * read for papers of that saved notebook, as stored by the main process; without it, or
   * before the notebook is saved, PDF text is unavailable.
   */
  notebookId?: string
  /** Brief and Matrix data for on-demand tool access. Never sent to a model wholesale. */
  notebook?: import('./chat').ChatNotebook
}

export interface AtlasChatMessage {
  role: 'user' | 'assistant'
  text: string // markdown; cites papers as [P3]
  changes?: string[] // what the reply did to the map, e.g. "Added 8 papers on “LoRA”"
  /** Changes the assistant proposed; each waits for the user's confirmation. */
  proposals?: import('./chat').ChatProposal[]
  /** Notebook lookups made for this reply, e.g. ["Searched papers ×2"]. */
  activity?: string[]
  usage?: import('./chat').ChatUsage
}

/** View-only changes a chat reply asks for (they are not saved with the map). */
export interface AtlasViewChange {
  showKinds?: NodeKind[]
  select?: string // node id
  thread?: number // index into AtlasResult.themes
}

export interface AtlasChatReply {
  result: AtlasResult // the map with the reply (and any graph edits) applied
  view: AtlasViewChange
}

/** A piece of streamed reply text for chat run `runId`. */
export interface ChatDelta {
  runId: string
  text: string
  /** Replace the streamed text so far (a new answer round started after tool calls). */
  reset?: boolean
}

// ---------- Prototype B: Brief (readable survey page) ----------

export interface BriefSection {
  heading: string
  body: string // markdown, cites papers as [P3]
}

export interface BriefResult {
  corpus: ResearchCorpus
  title: string
  dek: string
  keyTakeaways: string[]
  sections: BriefSection[]
  timeline: { year: number; event: string; paperIds: string[] }[]
  methodComparison: { approach: string; bestFor: string; tradeoffs: string; paperIds: string[] }[]
  openProblems: string[]
  readingPath: { paperId: string; why: string }[]
  paperKeys: Record<string, string> // "P1" -> paper id
}

// ---------- Prototype C: Matrix (evidence table + snowballing) ----------

export interface MatrixColumn {
  id: string
  label: string
  question: string
  builtIn: boolean
}

export interface MatrixResult {
  corpus: ResearchCorpus
  columns: MatrixColumn[]
  cells: Record<string, Record<string, string>> // paperId -> columnId -> value
}

// ---------- Progress + runs ----------

export interface ProgressEvent {
  runId: string
  stage: 'plan' | 'search' | 'extract' | 'synthesize' | 'done' | 'error'
  message: string
  progress: number // 0..1
}

/**
 * A Brief edit the user accepted from chat. Kept with the topic, apart from the generated
 * Brief, so it is reapplied when the Brief is rebuilt (Matrix/Atlas expansion, Library
 * additions). An edit that cannot be reapplied safely is kept as a conflict for the user.
 */
export interface BriefEdit {
  id: string
  /** The chat proposal that made it. */
  proposal?: string
  heading: string
  /** Position among sections with the same heading (0 = first), to tell duplicates apart. */
  occurrence: number
  mode: 'replace' | 'append'
  /** The accepted text, citing papers as [P#]. */
  text: string
  /** P# key -> paper id when accepted, so citations follow their papers. */
  cites: Record<string, string>
  /** sectionVersion of the section before and after the edit was last applied. */
  base: string
  result: string
  status: 'applied' | 'conflict'
  /** Why a conflict could not be reapplied automatically. */
  reason?: string
}

export type ResearchViews = { atlas: AtlasResult; brief: BriefResult; matrix: MatrixResult }
export type GeneratedView = { [K in PrototypeId]: Omit<ResearchViews[K], 'corpus'> }[PrototypeId]
export type TopicDocument = {
  corpus: ResearchCorpus
  views: { [K in PrototypeId]?: Omit<ResearchViews[K], 'corpus'> }
  // Retain user-authored data if an expanded corpus needs a view rebuilt.
  customColumns?: MatrixColumn[]
  chat?: AtlasChatMessage[]
  removed?: string[]
  /** Accepted Brief edits, reapplied after the Brief is regenerated. */
  briefEdits?: BriefEdit[]
}

export interface SavedRunMeta {
  saveId?: string
  legacyIds?: string[]
  corpusKey?: string
  id: string
  prototype: PrototypeId | 'topic'
  topic: string
  createdAt: number
  paperCount: number
}

export interface KnowizApi {
  library: import('./library').LibraryApi
  /** Followed topics and their scheduled updates. */
  follows: import('./follow').FollowApi
  /** `process.platform` of the app, e.g. 'darwin'. */
  platform: string
  /** The running version of Knowiz, and whether a later one can be downloaded. */
  appVersion: {
    get(): Promise<AppVersion>
    check(): Promise<AppVersion>
    openDownload(): Promise<void>
    onChange(cb: (version: AppVersion) => void): () => void
  }
  setWindowTheme(mode: 'light' | 'dark'): Promise<void>
  /** Start moving the window with the cursor (until windowDragEnd). */
  windowDragStart(): Promise<void>
  windowDragEnd(): Promise<void>
  /** Zoom / minimize / nothing, per the OS title-bar double-click setting. */
  titleBarDoubleClick(): Promise<void>
  getSettings(): Promise<Settings>
  saveSettings(s: Settings): Promise<Settings>
  /** Whether the system opens Knowiz at login. null where that cannot be set. */
  opensAtLogin(): Promise<boolean | null>
  setOpensAtLogin(on: boolean): Promise<boolean | null>
  providerStatus(): Promise<ProviderStatus>
  setKey(provider: 'anthropic' | 'openai', key: string): Promise<{ ok: boolean; error?: string }>
  clearKey(provider: 'anthropic' | 'openai'): Promise<void>
  lookupUnpaywall(doi: string): Promise<AccessResult>
  openLibKey(doi: string): Promise<void>
  openExternal(url: string): Promise<void>
  chatGPTAccount(action: 'status' | 'login' | 'logout'): Promise<'connected' | 'disconnected' | 'cancelled' | 'error'>
  cancelChatGPTLogin(): Promise<void>
  copySetupCommand(text: import('./setup').SetupCommand): Promise<void>
  installedAgents(): Promise<Record<AgentId, boolean>>

  /** Send a chat message about an Atlas map; the reply streams through onChatDelta. */
  chatModels(): Promise<string[]>
  atlasChat(runId: string, result: AtlasResult, message: string, context: ChatContext): Promise<AtlasChatReply>
  onChatDelta(cb: (e: ChatDelta) => void): () => void
  /** Apply one confirmed Atlas proposal (add papers, expand, remove, group). */
  atlasApply(runId: string, result: AtlasResult, change: import('./chat').ChangeProposal): Promise<AtlasChatReply & { change: string; changed: boolean }>
  /** `years` limits the search to papers published in that many years. */
  collectCorpus(runId: string, topic: string, years?: import('./preferences').YearWindow): Promise<ResearchCorpus>
  matrixAddColumn(runId: string, result: MatrixResult, label: string, question: string): Promise<MatrixResult>
  matrixSnowball(runId: string, result: MatrixResult, paperId: string, direction: 'references' | 'citations'): Promise<MatrixResult>
  cancel(runId: string): Promise<void>

  fromSaved(runId: string, sourceId: string, view: PrototypeId, draft?: ResearchCorpus): Promise<GeneratedView>
  listRuns(): Promise<SavedRunMeta[]>
  loadRun(id: string): Promise<{ meta: SavedRunMeta; result: AtlasResult | BriefResult | MatrixResult | TopicDocument } | null>
  saveRun(meta: SavedRunMeta, result: AtlasResult | BriefResult | MatrixResult | TopicDocument): Promise<void>
  deleteRun(id: string): Promise<void>
  exportFile(defaultName: string, content: string): Promise<boolean>

  onProgress(cb: (e: ProgressEvent) => void): () => void
}
