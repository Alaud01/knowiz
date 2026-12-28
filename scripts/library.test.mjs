import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtempSync, readdirSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from './test-support.mjs'

function libraryIpc(lib, { dialog, parent, context, store = { listRuns: async () => [] } }) {
  const ipc = {}
  const mocks = {
    electron: { app: { getPath: () => lib.dir }, dialog },
    './library': { ...module, Catalog: class { constructor() { return lib } } },
    './libraryNetwork': {},
    './store': store,
    './security': { ...loadModule('security.ts', { electron: {} }), handle: (name, fn) => { ipc[name] = fn } },
  }
  const create = () => {
    const worker = new EventEmitter()
    const parentPort = new EventEmitter()
    worker.postMessage = data => setImmediate(() => parentPort.emit('message', data))
    parentPort.postMessage = data => setImmediate(() => worker.emit('message', data))
    loadModule('libraryWorker.ts', {
      ...mocks, './runFiles': { ...store, loadRun: (_, id) => store.loadRun(id) },
      'node:worker_threads': { parentPort, workerData: lib.dir },
    })
    return worker
  }
  const { registerLibrary } = loadModule('libraryIpc.ts', { ...mocks, './libraryWorker?nodeWorker': create })
  registerLibrary((_, job) => job(context), job => job(), () => parent)
  return ipc
}

const module = loadModule('library.ts')
const { Catalog, newPaper } = module
const { publicUrl, resolveLink } = loadModule('libraryNetwork.ts', { './library': module, './sources/openalex': {} })
const all = { filter: 'all', search: '', topic: '', offset: 0 }
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'knowiz-lib-'))
  const lib = new Catalog(dir)
  t.after(() => { lib.db.close(); rmSync(dir, { recursive: true, force: true }) })
  return lib
}
const sample = {
  title: 'Study', author: 'Author', year: 2020, origin: 'import',
  bytes: new TextEncoder().encode('%PDF-1.7 example').buffer,
  pages: ['Introductory text', 'Results and methods with unique evidence.'],
}

test('cross-topic DOI aliases preserve independent snapshots and bookmarks', t => {
  const lib = fixture(t)
  const a = { ...newPaper('Alpha'), doi: '10.1234/foo' }
  const b = { ...newPaper('Beta'), doi: '10.1234/FOO', abstract: 'Text' }
  lib.sync({ id: 'a', topic: 'A' }, { papers: [a], insights: { [a.id]: {} } })
  lib.sync({ id: 'b', topic: 'B' }, { papers: [b], insights: {} })
  const item = lib.find(a)
  assert.equal(lib.list(all).total, 1)
  assert.equal(item.topics.length, 2)
  assert.equal(item.paper.abstract, 'Text')
  lib.edit(item.id, { saved: true, notes: 'private', read: true, title: 'Corrected' })
  assert.equal(lib.list({ ...all, favorite: 'saved', topic: 'b', search: 'corrected' }).total, 1)
  assert.equal(lib.list({ ...all, reading: 'unread' }).total, 0)
  lib.dropTopic('a')
  assert.equal(lib.find(b).notes, 'private')
  lib.remove(item.id)
  assert.equal(lib.list(all).total, 0)
  assert.equal(lib.find(a).topics.length, 1)
})
test('managed PDF deduplication, passage ranking, indexing, cleanup and reimport', t => {
  const lib = fixture(t)
  const item = lib.importPdf(sample)
  const { hash } = item.files[0]
  const path = lib.file(hash)
  writeFileSync(path, 'truncated')
  assert.equal(lib.importPdf(sample).id, item.id)
  assert.deepEqual(readFileSync(path), Buffer.from(sample.bytes))
  assert.equal(lib.list(all).fileCount, 1)
  assert.equal(lib.list({ ...all, access: 'indexed' }).rows[0].indexed, 1)
  assert.equal(lib.passages(item.id, hash, 'unique evidence')[0].page, 2)
  const other = lib.find(newPaper('Other'))
  assert.throws(() => lib.importPdf({ ...sample, target: other.id }))
  assert.throws(() => lib.passages(other.id, hash, 'evidence'))
  assert.throws(() => lib.file('../settings'))
  assert.throws(() => lib.importPdf({ ...sample, bytes: new ArrayBuffer(10) }))
  lib.clearIndex()
  assert.equal(lib.list({ ...all, access: 'indexed' }).total, 0)
  assert.equal(existsSync(path), true)
  lib.importPdf(sample)
  assert.equal(lib.item(item.id).files[0].indexed, 1)
  rmSync(path)
  assert.equal(lib.item(item.id).files[0].missing, true)
  lib.importPdf(sample)
  assert.equal(existsSync(path), true)
  lib.remove(item.id)
  assert.equal(existsSync(path), false)
  assert.equal(lib.list(all).textBytes, 0)
})
test('stars sort before pagination and within searches and filters, newest first per group', t => {
  const lib = fixture(t)
  const papers = Array.from({ length: 1100 }, (_, i) => newPaper('Study ' + i))
  lib.sync({ id: 't', topic: 'Topic' }, { papers, insights: {} })
  const ids = query => lib.list({ ...all, ...query }).rows.map(row => row.id)
  assert.equal(ids().length, 40)
  assert.equal(ids({ offset: 1080 }).length, 20)
  assert.equal(lib.list({ ...all, search: 'STUDY 1099' }).total, 1)
  assert.equal(lib.list({ ...all, filter: 'recent' }).total, papers.length)
  lib.db.exec('UPDATE papers SET added=rowid')
  const allIds = () => Array.from({ length: Math.ceil(papers.length / 40) }, (_, i) => ids({ offset: i * 40 })).flat()
  const original = allIds()
  const [oldest, next] = original.slice(-2).reverse()
  lib.edit(next, { saved: true })
  lib.edit(oldest, { saved: true })
  const expected = [next, oldest, ...original.slice(0, -2)]
  assert.deepEqual(allIds(), expected)
  assert.deepEqual(ids({ topic: 't', search: 'STUDY', reading: 'unread' }), expected.slice(0, 40))
  assert.deepEqual(ids({ favorite: 'saved' }), [next, oldest])
  lib.edit(next, { saved: false })
  assert.equal(ids()[0], oldest)
  lib.edit(oldest, { saved: false })
  assert.deepEqual(allIds(), original)
})

test('public link bookmarks retain URLs without contacting arbitrary sites', async () => {
  for (const url of ['file:///etc/passwd','http://public.example','https://localhost/','https://example.local/','https://127.1/','https://[::1]/','https://user@public.example/','https://public.example:8080/']) {
    assert.throws(() => publicUrl(url))
  }
  assert.equal((await resolveLink('https://repo.edu/paper.pdf')).pdfUrl, 'https://repo.edu/paper.pdf')
})

test('Library IPC verifies consent, provider and page evidence before saving', async t => {
  const lib = fixture(t)
  let consent = 0
  let calls = 0
  let evidence = [{ page: 1, quote: 'fabricated' }]
  const ctx = { settings: { provider: 'openai' }, brain: { label: 'test', document: async () => { calls++; return { evidence } } }, signal: new AbortController().signal }
  const ipc = libraryIpc(lib, { context: ctx, dialog: { showMessageBox: async () => ({ response: consent }) } })
  const { id, files: [{ hash }] } = await ipc['library:import'](sample)
  const ask = provider => ipc['library:analyze']('run', id, hash, 'Methods?', provider)
  await assert.rejects(ask('demo'), /Provider changed/)
  await assert.rejects(ask('openai'), /cancelled/)
  assert.equal(calls, 0)
  consent = 1
  await assert.rejects(ask('openai'), /verified/)
  evidence.push({ page: 2, quote: 'unique evidence' })
  assert.deepEqual((await ask('openai')).analysis.insight.evidence, [evidence[1]])
})

test('confirmed PDF DOI attaches to a known paper and separate PDF versions retain their citations', t => {
  const lib = fixture(t)
  const paper = { ...newPaper('Reference'), doi: '10.1234/ABC' }
  const ref = lib.find(paper)
  const first = lib.importPdf({ ...sample, doi: '10.1234/abc' })
  assert.equal(first.id, ref.id)
  const hash = first.files[0].hash
  lib.record(ref.id, { hash, insight: { paperId: paper.id, evidence: [{ page: 1, quote: 'Introductory text' }] } })
  const next = lib.importPdf({ ...sample, target: ref.id, bytes: new TextEncoder().encode('%PDF-1.7 second version').buffer })
  assert.equal(next.files.length, 2)
  assert.equal(next.analysis.hash, hash)
  assert.equal(lib.list(all).total, 1)
  assert.equal(lib.list(all).fileCount, 2)
  const reopened = new Catalog(join(lib.dir, '..'))
  try {
    assert.equal(reopened.item(ref.id).files.length, 2)
    assert.equal(reopened.item(ref.id).analysis.hash, hash)
  } finally {
    reopened.db.close()
  }
})

test('an open PDF can be re-indexed without replacing it and locked repairs do not leak paths', t => {
  const lib = fixture(t)
  const item = lib.importPdf(sample)
  const path = lib.file(item.files[0].hash)
  lib.clearIndex()
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('EPERM: ' + path) })
  assert.equal(lib.importPdf({ ...sample, target: item.id }).files[0].indexed, 1)
  assert.equal(rename.mock.callCount(), 0)
  writeFileSync(path, Buffer.alloc(sample.bytes.byteLength))
  assert.throws(() => lib.importPdf(sample), e => e.message.includes('Close any open copy') && !e.message.includes(path))
  assert.equal(rename.mock.callCount(), 1)
  assert.equal(readdirSync(lib.dir).length, 1)
  rename.mock.restore()
  lib.importPdf(sample)
  assert.deepEqual(readFileSync(path), Buffer.from(sample.bytes))
})

test('Library filters intersect, including access, reading, years, source, analysis, notes and topics', t => {
  const lib = fixture(t)
  const a = { ...newPaper('Zeta'), source: 'arxiv', year: 2023, citationCount: 18, pdfUrl: 'https://example.org/z.pdf' }
  const b = { ...newPaper('beta'), abstract: 'Abstract', year: 2024, citationCount: 9 }
  lib.sync({ id: 't', topic: 'Topic' }, { papers: [a, b], insights: { [a.id]: { findings: ['A'] } } })
  const c = lib.find(newPaper('Alpha'))
  const first = lib.find(a)
  lib.edit(first.id, { notes: 'private', saved: true, read: true })
  const titles = patch => lib.list({ ...all, ...patch }).rows.map(r => r.title)
  const combined = { search: 'ZET', topic: 't', favorite: 'saved', reading: 'read', from: 2023, to: 2023,
    source: 'arxiv', access: 'linked', analysis: 'abstract', notes: 'yes' }
  assert.deepEqual(titles(combined), ['Zeta'])
  for (const change of [{ reading: 'unread' }, { favorite: 'unsaved' }, { from: 2024 }, { notes: 'no' },
    { source: 'library' }, { analysis: 'none' }, { access: 'local' }, { topic: ':unassigned' }]) {
    assert.deepEqual(titles({ ...combined, ...change }), [])
  }
  assert.deepEqual(titles({ access: 'abstract' }), ['beta'])
  assert.deepEqual(titles({ access: 'reference' }), ['Alpha'])
  assert.deepEqual(titles({ topic: ':unassigned' }), ['Alpha'])
  assert.deepEqual(titles({ sort: 'title' }), ['Alpha', 'beta', 'Zeta'])
  assert.deepEqual(titles({ sort: 'year' }), ['beta', 'Zeta', 'Alpha'])
  assert.deepEqual(titles({ sort: 'citations' }), ['Zeta', 'beta', 'Alpha'])
  lib.db.prepare('UPDATE papers SET added=? WHERE id=?').run(Date.now() + 10000, c.id)
  assert.equal(titles({ sort: 'added' })[0], 'Alpha')
  for (const sort of ['saved', 'added', 'year', 'citations', 'title']) {
    const q = { ...all, sort }
    assert.deepEqual(lib.matchingIds(q), lib.list(q).rows.map(r => r.id))
  }
  const file = lib.importPdf({ ...sample, target: c.id }).files[0]
  lib.record(c.id, { hash: file.hash, insight: { tldr: 'PDF result' } })
  assert.deepEqual(titles({ access: 'indexed', analysis: 'pdf' }), ['Alpha'])
  lib.clearIndex()
  assert.deepEqual(titles({ access: 'indexed' }), [])
  assert.deepEqual(titles({ access: 'local' }), ['Alpha'])
})

const { formatRecord, writeLibrary } = loadModule('libraryExport.ts')
const defaults = { scope: 'all', query: all, format: 'csv', notes: false, findings: false, topics: false }

test('exports respect all pages, filtered order, cross-filter selections and private opt-ins', async t => {
  const lib = fixture(t)
  const papers = Array.from({ length: 87 }, (_, i) => ({ ...newPaper('Research ' + i), year: 2000 + i }))
  const corpus = { papers, insights: { [papers[0].id]: { tldr: 'AI summary', findings: ['Topic finding'] } } }
  lib.sync({ id: 't', topic: 'Private topic', paperCount: 87 }, corpus)
  const one = lib.find(papers[0])
  const last = lib.find(papers.at(-1))
  lib.edit(one.id, { notes: 'My notes' })
  const file = lib.importPdf({ ...sample, target: one.id }).files[0]
  lib.record(one.id, { hash: file.hash, insight: { findings: ['PDF result'], evidence: [{ quote: 'Private excerpt' }] } })
  const path = join(lib.dir, 'out.csv')
  const query = { ...all, offset: 40, from: 2040, sort: 'year' }
  const read = () => readFileSync(path, 'utf8')
  const noLoad = () => assert.fail('No topic reads without findings')
  assert.equal(await writeLibrary(lib, { ...defaults, query }, path, noLoad), 87)
  assert.doesNotMatch(read(), /My notes|AI summary|PDF result|Private excerpt/)
  assert.equal(await writeLibrary(lib, { ...defaults, query, scope: 'filtered' }, path, noLoad), 47)
  assert.match(read().split('\r\n')[1], /Research 86/)
  assert.doesNotMatch(read(), /Research 39/)
  const selected = { ...defaults, query, scope: 'selected', ids: [one.id, last.id] }
  for (const format of ['csv', 'ris', 'bib']) {
    await writeLibrary(lib, { ...selected, format }, path, noLoad)
    assert.doesNotMatch(read(), /Private topic|Private excerpt|My notes|AI summary|PDF result|Topic finding/)
  }
  await writeLibrary(lib, { ...selected, topics: true }, path, noLoad)
  assert.match(read(), /Private topic/)
  assert.doesNotMatch(read(), /My notes|PDF result|AI summary/)
  assert.equal(await writeLibrary(lib, { ...selected, notes: true }, path, noLoad), 2)
  assert.match(read(), /My notes/)
  assert.doesNotMatch(read(), /PDF result|AI summary/)
  for (const format of ['csv', 'ris', 'bib']) {
    let loads = 0
    await writeLibrary(lib, { ...selected, format, findings: true }, path, id => { loads++; assert.equal(id, 't'); return corpus })
    assert.equal(loads, 1)
    assert.match(read(), /PDF result/)
    assert.match(read(), /AI summary/)
    assert.match(read(), /Topic finding/)
    assert.doesNotMatch(read(), /Private excerpt|My notes|Research 42/)
  }
  const previous = read()
  await assert.rejects(writeLibrary(lib, { ...selected, findings: true }, path, () => {
    lib.edit(last.id, { read: true })
    return corpus
  }), /Library changed/)
  assert.equal(read(), previous)
  assert.ok(!readdirSync(lib.dir).some(name => name.endsWith('.tmp')))
  lib.remove(one.id)
  await assert.rejects(writeLibrary(lib, selected, path, noLoad), /Selection changed/)
  assert.equal(read(), previous)
  assert.equal(await writeLibrary(lib, defaults, path, noLoad), 86)
})

test('formatters protect spreadsheet cells and keep user metadata inside citation fields', t => {
  const lib = fixture(t)
  const item = lib.find({ ...newPaper(' =SUM(2,3) "test"'), year: 2020, venue: 'A & B', doi: '10.1234/foo_bar', url: 'https://example.org/~abc?a=1&b=2#test',
    authors: [{ id: '1', name: 'Jane Doe' }, { id: '2', name: 'Anna Lee' }], abstract: 'abc\nER  - \nTY  - JOUR\n}\\input{x} %' })
  item.notes = '\t+command'
  const csv = formatRecord(item, { ...defaults, notes: true })
  assert.ok(csv.startsWith('"\' =SUM(2,3) ""test"""'))
  assert.ok(csv.includes('"\'\t+command"'))
  assert.ok(formatRecord({ ...item, paper: { ...item.paper, title: '＝2+2' } }, defaults).startsWith('"\'＝'))
  const bib = formatRecord(item, { ...defaults, format: 'bib' })
  assert.match(bib, /^@article\{knowiz[a-f0-9]+,/)
  assert.ok(bib.includes('doi = {10.1234/foo_bar}'))
  assert.ok(bib.includes('url = {https://example.org/~abc?a=1&b=2#test}'))
  assert.ok(bib.includes('author = {Jane Doe and Anna Lee}'))
  assert.ok(bib.includes('journal = {A \\& B}'))
  assert.ok(!bib.includes('\\input'))
  const group = formatRecord({ ...item, paper: { ...item.paper, authors: [{ name: 'Arts and Science' }] } }, { ...defaults, format: 'bib' })
  assert.match(group, /Arts \{and\} Science/)
  const ris = formatRecord(item, { ...defaults, format: 'ris' })
  assert.match(ris, /^TY  - JOUR\r\n/)
  assert.match(ris, /AU  - Jane Doe\r\nAU  - Anna Lee\r\n/)
  assert.equal(ris.match(/^TY  - /gm).length, 1)
  assert.equal(ris.match(/^ER  - /gm).length, 1)
})

test('Library IPC validates filters and export scope before any save dialog and respects cancellation', async t => {
  const lib = fixture(t)
  let calls = 0
  let canceled = true
  const parent = { isDestroyed: () => false }
  const path = join(lib.dir, 'output.ris')
  const ipc = libraryIpc(lib, { parent, dialog: {
    async showSaveDialog(window) {
      assert.equal(window, parent)
      calls++
      return { canceled, filePath: path }
    },
  } })
  lib.find(newPaper('A reference'))
  for (const query of [{ sort: 'id; DELETE' }, { from: 2023, to: 2022 }, { source: 'bad' }, { notes: 'maybe' }]) {
    await assert.rejects(ipc['library:list']({ ...all, ...query }))
  }
  const save = ipc['library:export']
  for (const patch of [{ format: 'txt' }, { scope: 'selected', ids: [] }, { scope: 'selected', ids: ['invalid'] }, { path }, { notes: 1 }]) {
    await assert.rejects(save({ ...defaults, ...patch }))
  }
  assert.equal(calls, 0)
  assert.equal(await save(defaults), null)
  assert.equal(existsSync(path), false)
  canceled = false
  await assert.rejects(save(defaults), /ending in .csv/)
  const exporting = save({ ...defaults, format: 'ris' })
  await new Promise(resolve => setImmediate(resolve))
  const editing = ipc['library:edit'](lib.list(all).rows[0].id, { title: 'Changed afterwards' })
  assert.equal(await exporting, 1)
  assert.equal((await editing).paper.title, 'Changed afterwards')
  assert.match(readFileSync(path, 'utf8'), /TI  - A reference/)
})

test('blank notes and abstract metadata do not count as content', t => {
  const lib = fixture(t)
  for (const abstract of ['', ' \n\t', 'Abstract']) {
    for (const notes of ['', ' \t\r\n', 'note']) {
      const item = lib.find({ ...newPaper('Study'), abstract })
      lib.edit(item.id, { notes })
    }
  }
  for (const [access, yes, no] of [['reference', 2, 4], ['abstract', 1, 2]]) {
    assert.equal(lib.list({ ...all, access, notes: 'yes' }).total, yes)
    assert.equal(lib.list({ ...all, access, notes: 'no' }).total, no)
  }
})

test('opening Library details and marking papers new are reversible and preserve notes and stars', t => {
  const lib = fixture(t)
  const a = lib.find(newPaper('First'))
  const b = lib.find(newPaper('Second'))
  lib.edit(a.id, { notes: 'follow up', saved: true })
  const fresh = () => lib.list({ ...all, reading: 'unread' }).rows.map(row => row.id)
  assert.equal(fresh().length, 2)
  lib.setOpened([a.id], true)
  assert.deepEqual(fresh(), [b.id])
  lib.setOpened([a.id, b.id], true)
  assert.equal(fresh().length, 0)
  lib.setOpened([a.id, b.id], false)
  assert.equal(fresh().length, 2)
  assert.deepEqual(lib.item(a.id), { ...a, notes: 'follow up', saved: true })
})

test('Library refreshes same-size topic changes after restart and skips unchanged saves', async t => {
  const lib = fixture(t)
  const paper = newPaper('Study')
  const meta = { id: 'a', topic: 'Topic', paperCount: 1, saveId: 'before' }
  lib.sync(meta, { papers: [paper], insights: {} })
  let reads = 0
  function restart() {
    const ipc = libraryIpc(lib, { store: {
      listRuns: async () => [meta],
      loadRun() {
        reads++
        return { result: { corpus: { papers: [paper], insights: { [paper.id]: {} } } } }
      },
    } })
    return ipc['library:list']({ ...all, analysis: 'abstract' })
  }
  assert.equal((await restart()).total, 0)
  meta.saveId = 'after'
  assert.equal((await restart()).total, 1)
  assert.equal((await restart()).total, 1)
  assert.equal(reads, 1)
})

test('chat evidence reads only indexed PDFs linked to the given papers, without paths or hashes', t => {
  const lib = fixture(t)
  const mine = { ...newPaper('Mine'), doi: '10.1234/mine' }
  const other = { ...newPaper('Other'), doi: '10.1234/other' }
  lib.sync({ id: 'a', topic: 'A' }, { papers: [mine], insights: {} })
  lib.sync({ id: 'b', topic: 'B' }, { papers: [other], insights: {} })
  const target = lib.find(mine).id
  lib.importPdf({ ...sample, target, pages: ['Intro', 'The dropout ablation improved accuracy by 4 points.'] })
  lib.importPdf({ ...sample, bytes: new TextEncoder().encode('%PDF-1.7 other').buffer, target: lib.find(other).id, pages: ['Secret dropout notes from another topic.'] })
  const stranger = { ...newPaper('Not in library'), doi: '10.1234/none' }

  assert.deepEqual(lib.evidenceAvailable([mine, stranger]), [true, false])
  const hits = lib.evidenceSearch([mine, stranger], 'dropout accuracy', 5)
  assert.deepEqual(hits.map(h => [h.index, h.page]), [[0, 2]])
  assert.match(hits[0].text, /dropout ablation/)
  assert.doesNotMatch(JSON.stringify(hits), /Secret|[a-f0-9]{64}|\/documents\//)
  assert.deepEqual(lib.evidencePage(mine, 2), { text: 'The dropout ablation improved accuracy by 4 points.', pages: 2 })
  assert.equal(lib.evidencePage(mine, 9), null)
  assert.equal(lib.evidencePage(stranger, 1), null)
  assert.deepEqual(lib.evidenceSearch([mine], '!!', 5), [])
  lib.importPdf({ ...sample, bytes: new TextEncoder().encode('%PDF-1.7 second').buffer, target, pages: ['Intro', 'Second attachment.'] })
  const [hit] = lib.evidenceSearch([mine], 'dropout', 3)
  assert.ok(hit.document)
  assert.equal(lib.evidencePage(mine, 2), null)
  assert.match(lib.evidencePage(mine, hit.page, hit.document).text, /dropout/)
  assert.equal(lib.evidencePage(other, 1, hit.document), null)
  assert.equal(lib.evidencePage(mine, 2, 'unknown'), null)
  lib.remove(target)
  assert.deepEqual(lib.evidenceAvailable([mine]), [false])
  assert.deepEqual(lib.evidenceSearch([mine], 'dropout', 5), [])
})
