import { memo, useMemo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import type { Paper } from '@shared/types'
import { streamBlocks } from '@/lib/streamBlocks'
import { CiteChip } from './CiteChip'

/** Turn "[P3]", "[P3, P7]" and "[P3][P7]" into markdown links the renderer below can intercept. */
export function linkCitations(md: string): string {
  return md.replace(/(\S)[ \t]+(?=\[P\d+(?:[,; ]+P\d+)*\](?!\())/g, '$1\u00a0').replace(/\[((?:P\d+)(?:\s*[,;]\s*P\d+)*)\]/g, (_m, keys: string) =>
    keys
      .split(/\s*[,;]\s*/)
      .map((k) => `[${k}](#cite-${k})`)
      .join(''),
  )
}

const CITATION = /\[(P\d+(?:\s*[,;]\s*P\d+)*)\]/
const keysIn = (group: string) => group.split(/\s*[,;]\s*/)

/** Every paper key cited in the text, including grouped ones such as "[P3, P7]". */
export const citedKeys = (text: string) => new Set([...(text ?? '').matchAll(new RegExp(CITATION, 'g'))].flatMap((m) => keysIn(m[1])))

/** The text without its citations, for places that can only show plain text. */
export const withoutCitations = (text: string) => (text ?? '').replace(new RegExp(`\\s*${CITATION.source}`, 'g'), '')

/** One line of plain text with its [P#] citations as chips. Without `onCite` they are labels, for use inside a button. */
export function CitedText({ text, papersByKey, onCite }: { text: string; papersByKey: Record<string, Paper | undefined>; onCite?: (paper: Paper) => void }) {
  // Topics saved by older versions can lack a field.
  // split() with a capture group alternates between text and citation groups.
  return (text ?? '').split(CITATION).map((part, i) => {
    if (i % 2 === 0) return part
    return keysIn(part).map((key, j) => {
      const paper = Object.hasOwn(papersByKey, key) ? papersByKey[key] : undefined
      // An unknown paper gets CiteChip's plain fallback, which is not a button.
      return onCite || !paper
        ? <CiteChip key={`${i}-${j}`} paper={paper} label={key} onOpen={() => paper && onCite?.(paper)} />
        : <span key={`${i}-${j}`} className="mx-0.5 rounded bg-accent/15 px-1 text-[11.5px] font-semibold text-accent">{key.slice(1)}</span>
    })
  })
}

/** `papersByKey` and `onCite` must keep their identity between renders; parsing is skipped until one changes. */
export const CitedMarkdown = memo(function CitedMarkdown({
  markdown,
  papersByKey,
  onCite,
  className,
  streaming,
}: {
  markdown: string
  papersByKey: Record<string, Paper | undefined>
  onCite: (paper: Paper) => void
  className?: string
  /** The text is still arriving: parse only the block being written. */
  streaming?: boolean
}) {
  const components = useMemo<Components>(() => ({
    a: ({ href, children }) => {
      if (href?.startsWith('#cite-')) {
        const key = href.slice(6)
        // Links are model-written. A key like "constructor" must not find an inherited property.
        const paper = Object.hasOwn(papersByKey, key) ? papersByKey[key] : undefined
        return <CiteChip paper={paper} label={key} onOpen={() => paper && onCite(paper)} />
      }
      return (
        <a href={href} target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
          {children}
        </a>
      )
    },
  }), [papersByKey, onCite])
  return (
    <div className={className}>
      {streaming
        ? streamBlocks(markdown).map((text, i) => <Block key={i} text={text} components={components} />)
        : <Block text={markdown} components={components} />}
    </div>
  )
})

const Block = memo(function Block({ text, components }: { text: string; components: Components }) {
  return <Markdown components={components}>{linkCitations(text)}</Markdown>
})
