import { randomUUID } from 'node:crypto'
import { open, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { csvField } from '../shared/csv'
import type { LibraryExport, LibraryItem } from '../shared/library'
import type { PaperInsight, ResearchCorpus } from '../shared/types'
import type { Catalog } from './library'

export class LibraryExportError extends Error {}

const line = (s: string) => s.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ').trim()
const texEscapes: Record<string, string> = {
  '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
}
// BibTeX importers treat DOI and URL as verbatim fields.
const identifier = (s: string | null) => line(s ?? '').replace(/[{}\\^]/g, encodeURIComponent)
const tex = (s: string) => line(s).replace(/[\\{}%$&#_^~]/g, c => texEscapes[c] ?? '\\' + c)

function csv(values: (string | number | null)[]) {
  return values.map(value => csvField(typeof value === 'string' ? value.replaceAll('\0', '') : value)).join(',') + '\r\n'
}

function header(options: LibraryExport) {
  return '\ufeff' + csv(['Title', 'Authors', 'Year', 'Venue', 'DOI', 'URL', 'PDF URL', 'Source', 'Citations',
    'Abstract', ...(options.topics ? ['Topics'] : []), 'Starred', 'Opened', 'Local PDF', 'Analysis',
    ...(options.notes ? ['Notes'] : []), ...(options.findings ? ['Findings'] : [])])
}

function summary(insight?: PaperInsight) {
  return [insight?.tldr, ...(Array.isArray(insight?.findings) ? insight.findings : [])]
    .filter(v => typeof v === 'string' && v.trim()).join(' ')
}

type ExportRecord = Pick<LibraryItem, 'id' | 'paper' | 'notes' | 'analysis'> & {
  saved: boolean | number
  read: boolean | number
  local: boolean | number
  analyzed: boolean | number
  topics: Pick<LibraryItem['topics'][number], 'name' | 'analyzed'>[]
}

export function formatRecord(item: ExportRecord, options: LibraryExport, topicResults: string[] = []) {
  const { paper: p } = item
  const authors = p.authors.map(a => a.name)
  const findings = options.findings ? [...new Set([summary(item.analysis?.insight), ...topicResults].filter(Boolean))].join('\n') : ''
  if (options.format === 'csv') {
    return csv([p.title, authors.join('; '), p.year, p.venue, p.doi, p.url, p.pdfUrl, p.source, p.citationCount,
      p.abstract, ...(options.topics ? [item.topics.map(t => t.name).join('; ')] : []), item.saved ? 'Yes' : 'No', item.read ? 'Yes' : 'No',
      item.local ? 'Yes' : 'No', item.analyzed ? 'PDF' : item.topics.some(t => t.analyzed) ? 'Abstract' : 'None',
      ...(options.notes ? [item.notes] : []), ...(options.findings ? [findings] : [])])
  }
  const notes = [options.notes && item.notes, findings && 'Findings: ' + findings].filter(Boolean).join('\n')
  const url = p.url || p.pdfUrl
  if (options.format === 'bib') {
    const fields = [
      ['title', '{' + tex(p.title) + '}'], ['author', authors.map(name => tex(name).replace(/\band\b/gi, '{$&}')).join(' and ')],
      ['year', p.year ? String(p.year) : ''], ['journal', tex(p.venue ?? '')], ['doi', identifier(p.doi)],
      ['url', identifier(url)], ['abstract', tex(p.abstract)], ['note', tex(notes)],
    ].filter(([, value]) => value).map(([key, value]) => '  ' + key + ' = {' + value + '}')
    return '@' + (p.venue ? 'article' : 'misc') + '{knowiz' + item.id.replaceAll('-', '') + ',\n' + fields.join(',\n') + '\n}\n\n'
  }
  const tag = (key: string, value: string | null) => value ? key + '  - ' + line(value) + '\r\n' : ''
  return tag('TY', p.venue ? 'JOUR' : 'GEN') + tag('TI', p.title) + authors.map(a => tag('AU', a)).join('') +
    tag('PY', p.year ? String(p.year) : '') + tag('T2', p.venue) + tag('DO', p.doi) + tag('UR', url) +
    tag('AB', p.abstract) + tag('N1', notes) + 'ER  - \r\n\r\n'
}

// Topic insights live in saved runs. Read each relevant run at most once, only on explicit opt-in.
async function topicFindings(lib: Catalog, ids: string[], load: (id: string) => ResearchCorpus | undefined) {
  const results = new Map<string, string[]>()
  const wanted = new Set(ids)
  let bytes = 0
  const topics = lib.db.prepare('SELECT DISTINCT topic FROM membership WHERE analyzed=1 AND paper IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(ids))
  for (const row of topics) {
    const corpus = load(String(row.topic))
    if (!corpus) throw new LibraryExportError('A topic could not be read. Refresh the Library before exporting findings.')
    for (const paper of corpus.papers) {
      const text = summary(corpus.insights?.[paper.id])
      if (!text) continue
      const id = lib.lookup(paper)
      if (!id || !wanted.has(id)) continue
      bytes += Buffer.byteLength(text)
      if (bytes > 32 * 1024 * 1024) throw new LibraryExportError('Too many findings. Filter the Library or export without findings.')
      const list = results.get(id) ?? []
      list.push(text)
      results.set(id, list)
    }
    await new Promise<void>(resolve => setImmediate(resolve))
  }
  return results
}

export async function writeLibrary(lib: Catalog, options: LibraryExport, path: string, load: (id: string) => ResearchCorpus | undefined) {
  const changes = () => lib.db.prepare('SELECT total_changes() AS n').get()!.n
  const start = changes()
  const query = options.scope === 'filtered' ? options.query :
    { filter: 'all' as const, search: '', topic: '', offset: 0, sort: options.query.sort }
  const ids = lib.matchingIds(query, options.scope === 'selected' ? options.ids : undefined)
  if (!ids.length) throw new LibraryExportError('No papers to export.')
  if (options.scope === 'selected' && ids.length !== options.ids.length) throw new LibraryExportError('Selection changed. Clear it and select papers again.')
  const findings = options.findings ? await topicFindings(lib, ids, load) : undefined
  // Prepare once and avoid loading page indexes or checking file paths for each row.
  const record = lib.db.prepare(`SELECT data, saved, read, analysis IS NOT NULL AS analyzed,
    ${options.notes ? 'notes' : "''"} AS notes, ${options.findings ? 'analysis' : 'NULL'} AS analysis,
    EXISTS(SELECT 1 FROM files WHERE paper=p.id) AS local
    FROM papers p WHERE id=? AND hidden=0`)
  const membership = lib.db.prepare('SELECT name,analyzed FROM membership JOIN topics ON topics.id=membership.topic WHERE paper=?')
  const temp = join(dirname(path), '.knowiz-' + randomUUID() + '.tmp')
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      let buffer = options.format === 'csv' ? header(options) : ''
      for (const [i, id] of ids.entries()) {
        const row = record.get(id)
        if (!row) throw new LibraryExportError('Library changed during export. Please try again.')
        buffer += formatRecord({
          id, paper: JSON.parse(String(row.data)), saved: !!row.saved, read: !!row.read,
          local: !!row.local, analyzed: !!row.analyzed, notes: String(row.notes),
          analysis: row.analysis ? JSON.parse(String(row.analysis)) : undefined,
          topics: options.format === 'csv' ? membership.all(id) as ExportRecord['topics'] : [],
        }, options, findings?.get(id))
        if (buffer.length >= 65536 || i % 40 === 39) {
          await file.writeFile(buffer)
          buffer = ''
        }
      }
      if (buffer) await file.writeFile(buffer)
    } finally {
      await file.close()
    }
    if (changes() !== start) throw new LibraryExportError('Library changed during export. Please try again.')
    await rename(temp, path)
    return ids.length
  } finally {
    await unlink(temp).catch(() => {})
  }
}
