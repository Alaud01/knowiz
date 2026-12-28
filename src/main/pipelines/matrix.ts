import { randomUUID } from 'node:crypto'
import type { MatrixColumn, MatrixResult, Paper, PaperInsight } from '@shared/types'
import { citationsOf, normaliseAuthors, referencesOf } from '../sources'
import { buildCorpus, chunk, extractInsights, pool, type RunCtx } from './common'

/** Prototype C — an evidence matrix (papers × extracted fields) with custom columns and citation snowballing. */

const BUILT_IN: (MatrixColumn & { from: (i: PaperInsight) => string })[] = [
  { id: 'tldr', label: 'TL;DR', question: '', builtIn: true, from: (i) => i.tldr },
  { id: 'studyType', label: 'Study type', question: '', builtIn: true, from: (i) => i.studyType },
  { id: 'problem', label: 'Problem', question: '', builtIn: true, from: (i) => i.problem },
  { id: 'methods', label: 'Methodology', question: '', builtIn: true, from: (i) => i.methods.join(' · ') },
  { id: 'algorithms', label: 'Algorithms / models', question: '', builtIn: true, from: (i) => i.algorithms.join(' · ') },
  { id: 'datasets', label: 'Data', question: '', builtIn: true, from: (i) => i.datasets.join(' · ') },
  { id: 'metrics', label: 'Metrics', question: '', builtIn: true, from: (i) => i.metrics.join(' · ') },
  { id: 'findings', label: 'Key findings', question: '', builtIn: true, from: (i) => i.findings.join(' ') },
  { id: 'limitations', label: 'Limitations', question: '', builtIn: true, from: (i) => i.limitations.join(' ') },
]

const columns = (): MatrixColumn[] => BUILT_IN.map(({ from: _f, ...c }) => c)

function cellsFor(papers: Paper[], insights: Record<string, PaperInsight>) {
  const cells: MatrixResult['cells'] = {}
  for (const p of papers) {
    const ins = insights[p.id]
    cells[p.id] = Object.fromEntries(BUILT_IN.map((c) => [c.id, ins ? c.from(ins) || '—' : '—']))
  }
  return cells
}

export async function runMatrix(ctx: RunCtx, topic: string): Promise<MatrixResult> {
  const corpus = await buildCorpus(ctx, topic)
  ctx.emit('done', `Matrix ready: ${corpus.papers.length} papers`, 1)
  return { corpus, columns: columns(), cells: cellsFor(corpus.papers, corpus.insights) }
}

/** Answer every column for these papers. All the requests share one limit. */
async function answerFor(ctx: RunCtx, result: MatrixResult, papers: Paper[], cols: MatrixColumn[]) {
  const out: Record<string, Record<string, string>> = Object.fromEntries(cols.map((col) => [col.id, {}]))
  const batches = cols.flatMap((col) => chunk(papers, 10).map((batch) => ({ col, batch })))
  let done = 0
  await pool(batches, ctx.brain.parallel ?? 3, async ({ col, batch }) => {
    const keyed = batch.map((paper, i) => ({ key: `P${i + 1}`, paper, insight: result.corpus.insights[paper.id] }))
    const answers = await ctx.brain.answerColumn(col.question, keyed, ctx.signal)
    for (const a of answers) {
      const hit = keyed.find((k) => k.key === a.paperKey)
      if (hit) out[col.id][hit.paper.id] = a.answer
    }
    done++
    ctx.emit('extract', `Answered for ${Math.round((done / batches.length) * papers.length)} / ${papers.length} papers`, done / batches.length)
  })
  return out
}

export async function addColumn(ctx: RunCtx, result: MatrixResult, label: string, question: string): Promise<MatrixResult> {
  const col: MatrixColumn = { id: `custom-${randomUUID()}`, label, question, builtIn: false }
  const answers = await answerFor(ctx, result, result.corpus.papers, [col])
  const cells = { ...result.cells }
  for (const p of result.corpus.papers) cells[p.id] = { ...cells[p.id], [col.id]: answers[col.id][p.id] ?? '—' }
  ctx.emit('done', `Added “${label}”`, 1)
  return { ...result, columns: [...result.columns, col], cells }
}

export async function snowball(ctx: RunCtx, result: MatrixResult, paperId: string, direction: 'references' | 'citations'): Promise<MatrixResult> {
  const seed = result.corpus.papers.find((p) => p.id === paperId)
  if (!seed?.openAlexId) throw new Error('Snowballing needs a paper indexed by OpenAlex (look for the OpenAlex badge).')
  ctx.emit('search', `Fetching ${direction === 'references' ? 'papers it cites' : 'papers citing it'}`, 0.1)
  const found = direction === 'references' ? await referencesOf(seed.openAlexId, 12, ctx.signal) : await citationsOf(seed.openAlexId, 12, ctx.signal)
  const have = new Set(result.corpus.papers.map((p) => p.id))
  const fresh = found.filter((p) => !have.has(p.id) && p.abstract.length > 80).map(normaliseAuthors)
  if (fresh.length === 0) {
    ctx.emit('done', 'No new papers with abstracts found', 1)
    return result
  }
  const insights = { ...result.corpus.insights, ...(await extractInsights(ctx, fresh, result.corpus.topic, 0.2, 0.8)) }
  const cells = { ...result.cells, ...cellsFor(fresh, insights) }
  // Fill custom columns for the newcomers too.
  const custom = result.columns.filter((c) => !c.builtIn)
  const answers = await answerFor(ctx, result, fresh, custom)
  for (const p of fresh) for (const col of custom) cells[p.id] = { ...cells[p.id], [col.id]: answers[col.id][p.id] ?? '—' }
  ctx.emit('done', `Added ${fresh.length} papers via ${direction}`, 1)
  return { ...result, corpus: { ...result.corpus, papers: [...result.corpus.papers, ...fresh], insights }, cells }
}
