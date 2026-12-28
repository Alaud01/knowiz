import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { Paper } from '@shared/types'
import { authorLine } from './PaperDetail'

// Use the top layer so scrolling panels, masks and rounded corners cannot clip a citation.
function CitationPreview({ paper, anchor, dismiss }: { paper: Paper; anchor: HTMLElement; dismiss: () => void }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const tip = ref.current!
    tip.showPopover()
    const rect = anchor.getBoundingClientRect()
    const gap = 8
    const above = rect.top - gap - tip.offsetHeight
    const top = above >= gap ? above : rect.bottom + gap
    const left = rect.left + (rect.width - tip.offsetWidth) / 2
    tip.style.left = Math.max(gap, Math.min(left, innerWidth - tip.offsetWidth - gap)) + 'px'
    tip.style.top = Math.max(gap, Math.min(top, innerHeight - tip.offsetHeight - gap)) + 'px'
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    return () => {
      tip.hidePopover()
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [anchor, dismiss, paper])
  return (
    <span ref={ref} popover="manual" role="tooltip"
      className="pointer-events-none fixed inset-auto m-0 w-72 max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] rounded-lg border border-line bg-panel p-3 text-left font-sans text-xs font-normal wrap-anywhere text-ink shadow-xl">
      <span className="block font-semibold leading-snug">{paper.title}</span>
      <span className="mt-1 block text-faint">{authorLine(paper)} · {paper.year ?? 'n.d.'}</span>
    </span>
  )
}

export function CiteChip({ paper, label, onOpen }: { paper?: Paper; label: string; onOpen: () => void }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const dismiss = useCallback(() => setAnchor(null), [])
  if (!paper) return <sup className="text-faint">{label}</sup>
  return (
    <button
      aria-label={`Paper ${label.replace('P', '')}: ${paper.title}`}
      onMouseEnter={e => setAnchor(e.currentTarget)}
      onMouseLeave={dismiss}
      onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setAnchor(e.currentTarget) }}
      onBlur={dismiss}
      onClick={() => { dismiss(); onOpen() }}
      className="relative mx-0.5 inline-flex -translate-y-px items-center rounded bg-accent/15 px-1 font-sans text-[11.5px] leading-[17px] font-semibold not-italic text-accent align-middle hover:bg-accent hover:text-accent-ink"
    >
      {label.replace('P', '')}
      {anchor && <CitationPreview paper={paper} anchor={anchor} dismiss={dismiss} />}
    </button>
  )
}
