// Chat types shared by the main process (tool registry, providers) and the renderer (proposals UI).
import type { BriefResult, MatrixColumn, MatrixResult, NodeKind } from './types'

/** A change the assistant proposed. Nothing here is applied until the user confirms it in the app. */
export type ChangeProposal =
  | { op: 'add_papers'; query: string; count: number }
  | { op: 'expand'; paper: string; direction: 'references' | 'citations' }
  | { op: 'remove'; nodes: string[] }
  | { op: 'add_thread'; name: string; summary: string; papers: string[] }
  /**
   * `index` and `base` bind the edit to one exact Brief section (position and content
   * version, see sectionVersion) as the assistant saw it. Older proposals lack them and are
   * refused when confirmed, as is any edit whose section changed in the meantime.
   */
  | { op: 'edit_brief'; section: string; index?: number; base?: string; mode: 'replace' | 'append'; text: string }
  | { op: 'add_matrix_column'; label: string; question: string }

export type ProposalStatus = 'pending' | 'applied' | 'dismissed' | 'failed'

export interface ChatProposal {
  id: string
  change: ChangeProposal
  /** One line describing the change for the confirmation card. */
  summary: string
  status: ProposalStatus
  /** Outcome or failure reason once handled. */
  note?: string
}

/** What one chat turn cost. Token counts are only present when the provider reports them. */
export interface ChatUsage {
  inputTokens?: number
  outputTokens?: number
  rounds: number | null
  toolCalls: number
  /** Approximate tokens of the fixed per-turn context (system, summary, tool descriptions). */
  contextTokens: number
  transport: 'openai-tools' | 'codex-mcp' | 'claude-mcp' | 'structured' | 'demo'
}

/** The notebook state the renderer sends with each chat turn. Only data the user's views already hold. */
export interface ChatNotebook {
  brief?: Omit<BriefResult, 'corpus'> | null
  matrix?: { columns: MatrixColumn[]; cells: MatrixResult['cells'] } | null
}

export const ATLAS_KINDS = ['paper', 'author', 'method', 'algorithm', 'dataset', 'concept'] as const satisfies readonly NodeKind[]

/** Short past-tense labels for activity shown under a reply. */
export const TOOL_LABELS: Record<string, string> = {
  notebook_overview: 'Read notebook overview',
  search_papers: 'Searched papers',
  get_papers: 'Read paper details',
  read_brief: 'Read the Brief',
  query_matrix: 'Queried the Matrix',
  atlas_nodes: 'Listed Atlas nodes',
  atlas_neighbors: 'Traced Atlas relationships',
  citations: 'Checked citations',
  search_pdfs: 'Searched linked PDFs',
  read_pdf_page: 'Read a PDF page',
  search_chat: 'Searched earlier chat',
  set_view: 'Adjusted the view',
  propose_changes: 'Proposed changes',
}

export function describeChange(c: ChangeProposal): string {
  switch (c.op) {
    case 'add_papers': return `Search for up to ${c.count} papers on “${c.query}” and add them`
    case 'expand': return `Add papers ${c.direction === 'references' ? 'that ' + c.paper + ' cites' : 'citing ' + c.paper}`
    case 'remove': return `Remove ${c.nodes.slice(0, 6).join(', ')}${c.nodes.length > 6 ? ` and ${c.nodes.length - 6} more` : ''} from Atlas`
    case 'add_thread': return `Group ${c.papers.length} paper${c.papers.length === 1 ? '' : 's'} into the thread “${c.name}”`
    case 'edit_brief': return `${c.mode === 'append' ? 'Add to' : 'Rewrite'} the Brief section ${c.index === undefined ? '' : `${c.index + 1} `}“${c.section}”`
    case 'add_matrix_column': return `Add the Matrix column “${c.label}”`
  }
}

/**
 * A short content version of one Brief section (heading and body), used to detect that a
 * section changed between proposing, confirming and regenerating an edit. Not a security hash.
 */
export function sectionVersion(section: { heading: string; body: string }): string {
  const text = section.heading + '\0' + section.body
  let h1 = 0xdeadbeef ^ text.length
  let h2 = 0x41c6ce57 ^ text.length
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0') + ':' + section.body.length
}
