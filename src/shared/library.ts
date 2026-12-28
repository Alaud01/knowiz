import type { Paper, PaperInsight } from './types'

export type Reference = { page: number; quote: string }
export type DocumentAnalysis = { insight: PaperInsight; question: string; provider: string; hash: string }
export type Attachment = { hash: string; bytes: number; pages: number; indexed: number; missing: boolean; origin: string }
export type LibraryItem = {
  id: string
  paper: Paper
  saved: boolean
  read: boolean
  notes: string
  topics: { id: string; name: string; analyzed: number }[]
  files: Attachment[]
  analysis?: DocumentAnalysis
}
export type LibraryQuery = {
  search: string
  filter: 'all' | 'recent'
  favorite?: 'saved' | 'unsaved'
  reading?: 'read' | 'unread'
  access?: 'local' | 'linked' | 'abstract' | 'indexed' | 'reference'
  analysis?: 'none' | 'abstract' | 'pdf'
  source?: Paper['source']
  notes?: 'yes' | 'no'
  from?: number
  to?: number
  sort?: 'saved' | 'added' | 'year' | 'citations' | 'title'
  topic: string
  offset: number
}
export type LibraryExport = {
  format: 'csv' | 'bib' | 'ris'
  notes: boolean
  findings: boolean
  topics: boolean
  query: LibraryQuery
} & ({ scope: 'all' | 'filtered' } | { scope: 'selected'; ids: string[] })
export type LibraryPage = {
  rows: { id: string; title: string; authors: string; year: number | null; saved: number; read: number; files: number; indexed: number; analyzed: number; topics: number; hasLink: number }[]
  total: number
  bytes: number
  textBytes: number
  fileCount: number
}
export type PdfImport = {
  bytes: ArrayBuffer
  title: string
  author: string
  year: number | null
  pages: string[]
  doi?: string
  target?: string
  origin: 'import' | 'download'
}
export interface LibraryApi {
  export(request: LibraryExport): Promise<number | null>
  list(query: LibraryQuery): Promise<LibraryPage>
  setOpened(ids: string[], opened: boolean): Promise<void>
  item(id: string): Promise<LibraryItem>
  find(paper: Paper): Promise<LibraryItem>
  link(input: string): Promise<LibraryItem>
  importPdf(input: PdfImport): Promise<LibraryItem>
  download(url: string): Promise<ArrayBuffer>
  file(hash: string): Promise<ArrayBuffer>
  open(hash: string): Promise<void>
  edit(id: string, patch: { saved?: boolean; read?: boolean; title?: string; notes?: string }): Promise<LibraryItem>
  remove(id: string): Promise<void>
  clearIndex(): Promise<void>
  analyze(run: string, id: string, hash: string, question: string, provider: string): Promise<LibraryItem>
}
