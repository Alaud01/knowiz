import type { BriefResult } from '@shared/types'
import { buildCorpus, digestOf, paperIds, type RunCtx } from './common'

/** Prototype B — a readable, cited literature brief with a timeline and an approach comparison. */
export async function runBrief(ctx: RunCtx, topic: string): Promise<BriefResult> {
  const corpus = await buildCorpus(ctx, topic)

  ctx.emit('synthesize', 'Writing the brief (this is the slow step)', 0.8)
  const { digest, keyToId } = digestOf(corpus)
  const draft = await ctx.brain.brief(digest, topic, ctx.signal)
  const ids = (keys: string[]) => paperIds(keyToId, keys)

  ctx.emit('done', 'Brief ready', 1)
  return {
    corpus,
    title: draft.title,
    dek: draft.dek,
    keyTakeaways: draft.keyTakeaways,
    sections: draft.sections,
    timeline: draft.timeline.map((t) => ({ year: t.year, event: t.event, paperIds: ids(t.paperKeys) })).sort((a, b) => a.year - b.year),
    methodComparison: draft.methodComparison.map((m) => ({ approach: m.approach, bestFor: m.bestFor, tradeoffs: m.tradeoffs, paperIds: ids(m.paperKeys) })),
    openProblems: draft.openProblems,
    readingPath: draft.readingPath.flatMap((r) => ids([r.paperKey]).map((paperId) => ({ paperId, why: r.why }))),
    paperKeys: keyToId,
  }
}
