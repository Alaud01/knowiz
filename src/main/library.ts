import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { doiPath } from '../shared/doi'
import type { DocumentAnalysis, LibraryItem, LibraryPage, LibraryQuery, PdfImport } from '../shared/library'
import type { Paper, ResearchCorpus, SavedRunMeta } from '../shared/types'

const short = z.string().max(4096)
export const paperSchema = z.object({
  id: short.min(1), title: short.min(1), doi: short.nullable(), url: short.nullable(), pdfUrl: short.nullable(),
  source: z.enum(['openalex', 'arxiv', 'semanticscholar', 'library']),
  abstract: z.string().max(200000), year: z.number().nullable(), venue: short.nullable(),
  authors: z.array(z.object({ id: short, name: short })).max(10000),
  concepts: z.array(short).max(1000), references: z.array(short).max(20000),
  openAlexId: short.nullable(), citationCount: z.number(),
})
export const hashSchema = z.string().regex(/^[a-f0-9]{64}$/)
export const maxPdf = 32 * 1024 * 1024
export const newPaper = (title: string): Paper => ({
  id: 'local:' + randomUUID(), title, doi: null, abstract: '', authors: [], year: null,
  source: 'library', openAlexId: null, venue: null, url: null, pdfUrl: null, citationCount: 0, concepts: [], references: [],
})

function keys(p: Paper) {
  const values = [p.source + ':' + p.id]
  if (p.doi) values.unshift('doi:' + p.doi.trim().replace(/^https?:\/\/doi\.org\//i, '').toLowerCase())
  if (p.openAlexId) values.push('openalex:' + p.openAlexId)
  if (p.url && p.source === 'library') values.push('url:' + p.url)
  return values
}

const analysisLevel = 'CASE WHEN analysis IS NOT NULL THEN 2 ELSE EXISTS(SELECT 1 FROM membership WHERE paper=p.id AND analyzed=1) END'
const localPdf = 'EXISTS(SELECT 1 FROM files WHERE paper=p.id)'
const indexedPdf = 'EXISTS(SELECT 1 FROM files JOIN pages USING(hash) WHERE paper=p.id)'
const orders = {
  saved: 'saved DESC,added DESC,id DESC',
  added: 'added DESC,id DESC',
  year: 'year DESC,added DESC,id DESC',
  citations: "json_extract(data,'$.citationCount') DESC,added DESC,id DESC",
  title: 'title COLLATE NOCASE ASC,id ASC',
}

function selection(q: LibraryQuery) {
  const parts = ['hidden=0']
  const args: (string | number)[] = []
  const add = (sql: string, value: string | number) => { parts.push(sql); args.push(value) }
  if (q.search.trim()) add('instr(search,?)', q.search.trim().toLowerCase())
  if (q.filter === 'recent') parts.push('added > unixepoch()*1000-604800000')
  if (q.favorite) add('saved=?', Number(q.favorite === 'saved'))
  if (q.reading) add('read=?', Number(q.reading === 'read'))
  if (q.access === 'local') parts.push(localPdf)
  if (q.access === 'indexed') parts.push(indexedPdf)
  if (q.access === 'linked') parts.push("json_extract(data,'$.pdfUrl') IS NOT NULL")
  if (q.access === 'abstract' || q.access === 'reference') {
    parts.push('NOT ' + localPdf, "json_extract(data,'$.pdfUrl') IS NULL")
    add("(length(trim(json_extract(data,'$.abstract'), char(9,10,13,32)))>0) = ?", Number(q.access === 'abstract'))
  }
  if (q.analysis) add(analysisLevel + '=?', { none: 0, abstract: 1, pdf: 2 }[q.analysis])
  if (q.notes) add('(length(trim(notes, char(9,10,13,32)))>0) = ?', Number(q.notes === 'yes'))
  if (q.source) add("json_extract(data,'$.source')=?", q.source)
  if (q.from) add('year>=?', q.from)
  if (q.to) add('year<=?', q.to)
  if (q.topic === ':unassigned') parts.push('NOT EXISTS(SELECT 1 FROM membership WHERE paper=p.id)')
  else if (q.topic) add('EXISTS(SELECT 1 FROM membership WHERE paper=p.id AND topic=?)', q.topic)
  return { where: parts.join(' AND '), args, order: orders[q.sort ?? 'saved'] }
}

export class Catalog {
  db: DatabaseSync
  dir: string
  constructor(root: string) {
    this.dir = join(root, 'documents')
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const database = join(root, 'library.db')
    this.db = new DatabaseSync(database)
    if (process.platform !== 'win32') chmodSync(database, 0o600)
    this.db.exec(`
      PRAGMA busy_timeout=3000;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS papers(
        id TEXT PRIMARY KEY, data TEXT NOT NULL, title TEXT, authors TEXT, year INTEGER, search TEXT, added INTEGER,
        saved INTEGER DEFAULT 0, read INTEGER DEFAULT 0, notes TEXT DEFAULT '', hidden INTEGER DEFAULT 0, analysis TEXT);
      CREATE INDEX IF NOT EXISTS by_saved_added ON papers(saved DESC,added DESC,id DESC) WHERE hidden=0;
      DROP INDEX IF EXISTS by_added;
      CREATE TABLE IF NOT EXISTS aliases(key TEXT PRIMARY KEY, paper TEXT REFERENCES papers ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS alias_paper ON aliases(paper);
      CREATE TABLE IF NOT EXISTS topics(id TEXT PRIMARY KEY, name TEXT, count INTEGER);
      CREATE TABLE IF NOT EXISTS membership(topic TEXT REFERENCES topics ON DELETE CASCADE, paper TEXT REFERENCES papers ON DELETE CASCADE,
        analyzed INTEGER, PRIMARY KEY(topic,paper));
      CREATE INDEX IF NOT EXISTS by_paper ON membership(paper);
      CREATE TABLE IF NOT EXISTS files(hash TEXT PRIMARY KEY, paper TEXT REFERENCES papers ON DELETE CASCADE, bytes INTEGER, pages INTEGER, origin TEXT);
      CREATE INDEX IF NOT EXISTS files_paper ON files(paper);
      CREATE TABLE IF NOT EXISTS pages(hash TEXT REFERENCES files ON DELETE CASCADE, page INTEGER, text TEXT, PRIMARY KEY(hash,page));
    `)
    if (!this.db.prepare('PRAGMA table_info(topics)').all().some(column => column.name === 'saveId'))
      this.db.exec('ALTER TABLE topics ADD COLUMN saveId TEXT')
  }

  private storage?: { bytes: number; fileCount: number; textBytes: number }

  clearIndex() {
    this.db.exec('DELETE FROM pages')
    this.storage = undefined
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private metadata(id: string, paper: Paper) {
    const authors = paper.authors.map(a => a.name).join(', ').slice(0, 12000)
    const search = [paper.title, authors, paper.doi, paper.venue, paper.year, paper.concepts.join(' ')].join(' ').toLowerCase()
    this.db.prepare('UPDATE papers SET data=?,title=?,authors=?,year=?,search=? WHERE id=?')
      .run(JSON.stringify(paper), paper.title, authors, paper.year, search, id)
  }

  private upsert(p: Paper, explicit: boolean) {
    const aliases = keys(p)
    const existing = this.lookup(p)
    const id = existing ?? randomUUID()
    if (!existing) {
      this.db.prepare("INSERT INTO papers(id,data,added) VALUES(?,'{}',?)").run(id, Date.now())
      this.metadata(id, p)
    } else {
      const old = JSON.parse(this.db.prepare('SELECT data FROM papers WHERE id=?').get(id)!.data as string) as Paper
      if ((!old.abstract && p.abstract) || (!old.pdfUrl && p.pdfUrl) || (!old.doi && p.doi)) {
        const base = !old.abstract && p.abstract ? p : old
        this.metadata(id, { ...base, title: old.title === old.doi ? base.title : old.title, doi: old.doi ?? p.doi, pdfUrl: old.pdfUrl ?? p.pdfUrl, url: old.url ?? p.url })
      }
      if (explicit) this.db.prepare('UPDATE papers SET hidden=0 WHERE id=? AND hidden=1').run(id)
    }
    const add = this.db.prepare('INSERT OR IGNORE INTO aliases VALUES(?,?)')
    for (const key of aliases) add.run(key, id)
    return id
  }

  find(paper: Paper) {
    return this.item(this.transaction(() => this.upsert(paper, true)))
  }

  sync(meta: SavedRunMeta, corpus: ResearchCorpus) {
    this.transaction(() => {
      this.dropTopic(meta.id)
      this.db.prepare('INSERT INTO topics(id,name,count,saveId) VALUES(?,?,?,?)').run(meta.id, meta.topic, corpus.papers.length, meta.saveId ?? '')
      const add = this.db.prepare('INSERT OR REPLACE INTO membership VALUES(?,?,?)')
      for (const value of corpus.papers) {
        const p = paperSchema.safeParse(value).data
        if (p) add.run(meta.id, this.upsert(p, false), Number(!!corpus.insights?.[p.id]))
      }
    })
  }

  dropTopic(id: string) {
    this.db.prepare('DELETE FROM topics WHERE id=?').run(id)
  }

  item(id: string): LibraryItem {
    const row = this.db.prepare('SELECT * FROM papers WHERE id=? AND hidden=0').get(id)
    if (!row) throw new Error('This paper is no longer in your Library.')
    const topics = this.db.prepare('SELECT id,name,analyzed FROM membership JOIN topics ON topics.id=membership.topic WHERE paper=?').all(id)
    const files = this.db.prepare(`SELECT files.*, EXISTS(SELECT 1 FROM pages WHERE pages.hash=files.hash) AS "indexed"
      FROM files WHERE paper=? ORDER BY rowid DESC`).all(id).map(f => ({ ...f, missing: !existsSync(this.path(f.hash as string)) }))
    return { id, paper: JSON.parse(row.data as string), saved: !!row.saved, read: !!row.read, notes: row.notes,
      topics, files, analysis: row.analysis ? JSON.parse(row.analysis as string) : undefined } as LibraryItem
  }

  // Lists and exports share the predicates and deterministic ordering. Only
  // the list applies pagination. Bind all values, including the selection.
  matchingIds(query: LibraryQuery, ids?: string[]) {
    const { where, args, order } = selection(query)
    const subset = ids ? ' AND p.id IN (SELECT value FROM json_each(?))' : ''
    if (ids) args.push(JSON.stringify(ids))
    return this.db.prepare(`SELECT p.id FROM papers p WHERE ${where}${subset} ORDER BY ${order}`)
      .all(...args).map(row => String(row.id))
  }

  // Resolve the same aliases used when a topic was indexed, without creating or restoring papers.
  private aliasLookup?: ReturnType<DatabaseSync['prepare']>
  lookup(paper: Paper) {
    const find = this.aliasLookup ??= this.db.prepare('SELECT paper FROM aliases WHERE key=?')
    for (const key of keys(paper)) {
      const id = find.get(key)?.paper
      if (typeof id === 'string') return id
    }
  }

  list(query: LibraryQuery): LibraryPage {
    const { where, args, order } = selection(query)
    const total = this.db.prepare('SELECT COUNT(*) AS n FROM papers p WHERE ' + where).get(...args)!.n
    const rows = this.db.prepare(`SELECT id,title,substr(authors,1,180) authors,year,saved,read,
      (SELECT count(*) FROM files WHERE paper=p.id) files,
      EXISTS(SELECT 1 FROM files JOIN pages USING(hash) WHERE paper=p.id) AS "indexed",
      (SELECT count(*) FROM membership WHERE paper=p.id) topics,
      ${analysisLevel} analyzed,
      json_extract(data,'$.pdfUrl') IS NOT NULL hasLink
      FROM papers p WHERE ${where} ORDER BY ${order} LIMIT 40 OFFSET ?`).all(...args, query.offset)
    this.storage ??= this.db.prepare(`SELECT COUNT(*) fileCount,coalesce(sum(bytes),0) bytes,
      (SELECT coalesce(sum(octet_length(text)),0) FROM pages) textBytes FROM files`).get() as typeof this.storage
    return { rows, total, ...this.storage } as unknown as LibraryPage
  }

  // Reuse the existing flag so previously marked papers keep their status.
  setOpened(ids: string[], opened: boolean) {
    this.db.prepare('UPDATE papers SET read=? WHERE hidden=0 AND id IN (SELECT value FROM json_each(?))')
      .run(Number(opened), JSON.stringify(ids))
  }

  edit(id: string, patch: { saved?: boolean; read?: boolean; notes?: string; title?: string }) {
    const item = this.item(id)
    if (patch.title) this.metadata(id, { ...item.paper, title: patch.title })
    this.db.prepare('UPDATE papers SET saved=?,read=?,notes=? WHERE id=?')
      .run(Number(patch.saved ?? item.saved), Number(patch.read ?? item.read), patch.notes ?? item.notes, id)
    return this.item(id)
  }

  private path(hash: string) {
    return join(this.dir, hashSchema.parse(hash) + '.pdf')
  }

  file(hash: string) {
    const path = this.path(hash)
    if (!this.db.prepare('SELECT 1 FROM files WHERE hash=?').get(hash) || !existsSync(path) || !lstatSync(path).isFile() || lstatSync(path).size > maxPdf)
      throw new Error('PDF unavailable. Reimport the original file.')
    return path
  }

  importPdf(input: PdfImport) {
    this.storage = undefined
    const bytes = Buffer.from(input.bytes)
    if (bytes.length > maxPdf || bytes.toString('ascii', 0, 5) !== '%PDF-') throw new Error('Expected a PDF up to 32 MB.')
    const hash = createHash('sha256').update(bytes).digest('hex')
    const existing = this.db.prepare('SELECT paper FROM files WHERE hash=?').get(hash)?.paper as string | undefined
    if (existing && input.target && existing !== input.target) throw new Error('This PDF already belongs to another Library paper.')
    const path = this.path(hash)
    if (input.target) this.item(input.target)
    const fresh = !existsSync(path)
    // Windows readers can deny replacement while still allowing reads.
    // Compare bytes so re-indexing leaves a healthy managed copy untouched.
    try {
      const current = fresh ? undefined : lstatSync(path)
      if (current && !current.isFile()) throw new Error('Invalid managed file.')
      if (current?.size !== bytes.length || !readFileSync(path).equals(bytes)) {
        const temporary = join(this.dir, randomUUID() + '.tmp')
        try {
          writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 })
          renameSync(temporary, path)
        } finally {
          rmSync(temporary, { force: true })
        }
      }
    } catch {
      throw new Error('Could not save the PDF. Close any open copy and check available disk space and permissions.')
    }
    try {
      const id = this.transaction(() => {
        const paper = newPaper(input.title)
        if (input.doi && doiPath(input.doi)) {
          paper.doi = input.doi
          paper.url = 'https://doi.org/' + doiPath(input.doi)
        }
        paper.year = input.year
        if (input.author) paper.authors = [{ name: input.author, id: 'name:' + input.author }]
        const id = existing ?? input.target ?? this.upsert(paper, true)
        this.db.prepare('INSERT OR IGNORE INTO files VALUES(?,?,?,?,?)').run(hash, id, bytes.length, input.pages.length, input.origin)
        this.db.prepare('DELETE FROM pages WHERE hash=?').run(hash)
        const add = this.db.prepare('INSERT INTO pages VALUES(?,?,?)')
        input.pages.forEach((text, i) => { if (text.trim()) add.run(hash, i + 1, text) })
        return id
      })
      return this.item(id)
    } catch (e) {
      if (fresh) rmSync(path, { force: true })
      throw e
    }
  }

  passages(id: string, hash: string, question: string) {
    this.file(hash)
    const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu))].slice(0, 16)
    const best: { page: number; text: string; score: number }[] = []
    const rows = this.db.prepare('SELECT hash,page,text FROM pages JOIN files USING(hash) WHERE hash=? AND paper=? ORDER BY page')
    for (const row of rows.iterate(hash, id)) {
      const text = String(row.text)
      for (let i = 0; i < text.length; i += 1800) {
        const part = text.slice(i, i + 1800)
        const lower = part.toLowerCase()
        const score = words.filter(w => lower.includes(w)).length * 3 + Number(/results|limitations|methods|conclusion/i.test(part)) + Number(i === 0)
        best.push({ page: Number(row.page), text: part, score })
        best.sort((a, b) => b.score - a.score)
        if (best.length > 10) best.pop()
      }
    }
    if (!best.length) throw new Error('No indexed text. Re-index this PDF or import a searchable copy.')
    return best
  }

  // ---- Chat evidence: indexed PDF text of Library papers matching a notebook's papers ----
  // Papers are resolved through existing aliases only (never created), so a chat can read
  // documents linked to its own papers and nothing else. No hashes or paths leave here.

  private readonly evidenceSalt = randomUUID()
  private documentId(hash: string) {
    return createHash('sha256').update(this.evidenceSalt + hash).digest('hex').slice(0, 24)
  }

  private evidenceRows?: ReturnType<DatabaseSync['prepare']>
  private linked(paper: Paper) {
    const id = this.lookup(paper)
    if (!id) return null
    return this.db.prepare('SELECT 1 FROM papers WHERE id=? AND hidden=0').get(id) ? id : null
  }

  evidenceAvailable(papers: Paper[]) {
    const indexed = this.db.prepare('SELECT EXISTS(SELECT 1 FROM files JOIN pages USING(hash) WHERE paper=?) AS ok')
    return papers.map(p => {
      const id = this.linked(p)
      return !!id && !!indexed.get(id)?.ok
    })
  }

  evidenceSearch(papers: Paper[], query: string, limit: number) {
    const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 16)
    const phrase = query.trim().toLowerCase()
    if (!words.length) return []
    const rows = this.evidenceRows ??= this.db.prepare(`SELECT hash,page,text FROM pages JOIN files USING(hash)
      WHERE paper=? ORDER BY files.rowid DESC, page`)
    const best: { index: number; document: string; page: number; text: string; score: number }[] = []
    papers.slice(0, 200).forEach((paper, index) => {
      const id = this.linked(paper)
      if (!id) return
      const mine: typeof best = []
      for (const row of rows.iterate(id)) {
        const text = String(row.text)
        for (let i = 0; i < text.length; i += 1000) {
          const part = text.slice(i, i + 1200)
          const lower = part.toLowerCase()
          let score = 0
          for (const w of words) {
            const n = lower.split(w).length - 1
            if (n) score += 2 + Math.min(n, 4)
          }
          if (phrase.length > 6 && lower.includes(phrase)) score += 6
          if (score > 0) mine.push({ index, document: this.documentId(String(row.hash)), page: Number(row.page), text: part, score })
        }
      }
      // At most three passages per paper, so one long document cannot crowd out the rest.
      best.push(...mine.sort((a, b) => b.score - a.score).slice(0, 3))
    })
    return best.sort((a, b) => b.score - a.score).slice(0, Math.min(limit, 12)).map(({ index, document, page, text }) => ({ index, document, page, text }))
  }

  evidencePage(paper: Paper, page: number, document?: string) {
    const id = this.linked(paper)
    if (!id) return null
    const files = this.db.prepare('SELECT hash FROM files WHERE paper=?').all(id)
    const file = document ? files.find(f => this.documentId(String(f.hash)) === document) : files.length === 1 ? files[0] : null
    if (!file) return null
    const row = this.db.prepare(`SELECT text,files.pages AS pages FROM pages JOIN files USING(hash)
      WHERE paper=? AND hash=? AND page=?`).get(id, file.hash, page)
    return row ? { text: String(row.text), pages: Number(row.pages) } : null
  }

  record(id: string, analysis: DocumentAnalysis) {
    const result = this.db.prepare('UPDATE papers SET analysis=? WHERE id=? AND EXISTS(SELECT 1 FROM files WHERE hash=? AND paper=?)')
      .run(JSON.stringify(analysis), id, analysis.hash, id)
    if (!result.changes) throw new Error('Document removed during analysis.')
    return this.item(id)
  }

  remove(id: string) {
    this.storage = undefined
    const item = this.item(id)
    this.transaction(() => {
      this.db.prepare('DELETE FROM files WHERE paper=?').run(id)
      if (item.topics.length) this.db.prepare("UPDATE papers SET hidden=1,notes='',saved=0,read=0,analysis=NULL WHERE id=?").run(id)
      else this.db.prepare('DELETE FROM papers WHERE id=?').run(id)
    })
    for (const file of item.files) rmSync(this.path(file.hash), { force: true })
  }
}
