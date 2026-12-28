import { usePanelExit } from './usePanelExit'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ResizablePanel } from './ResizablePanel'
import type { Paper } from '@shared/types'

function YearHistogram({ papers, onPaper }: { papers: Paper[]; onPaper: (paper: Paper) => void }) {
  const [year, setYear] = useState<number | null>(null)
  const years = papers.map((p) => p.year).filter((y): y is number => !!y)
  if (!years.length) return null
  const max = Math.max(...years)
  const min = Math.max(Math.min(...years), max - 30)
  const bins = Array.from({ length: max - min + 1 }, (_, i) => years.filter((y) => y === min + i).length)
  const peak = Math.max(...bins)
  return (
    <div className="mt-2 shrink-0 border-t border-line px-2 pt-3">
      <div className="label">Papers by year</div>
      <div className="mt-2 flex h-12 gap-0.5">
        {bins.map((count, i) => {
          const y = min + i
          const label = `${y}: ${count} ${count === 1 ? 'paper' : 'papers'}`
          return (
            <button
              key={y}
              disabled={!count}
              title={label}
              aria-label={label}
              aria-pressed={year === y}
              onClick={() => setYear(year === y ? null : y)}
              className="flex min-w-0 flex-1 items-end text-accent/65 hover:text-accent aria-pressed:text-ink disabled:opacity-20"
            >
              <span className="w-full rounded-t-sm bg-current" style={{ height: `${Math.max(count ? 8 : 2, (count / peak) * 100)}%` }} />
            </button>
          )
        })}
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-faint">
        <span>{min}</span>
        {max !== min && <span>{max}</span>}
      </div>
      {year && (
        <div className="mt-2 max-h-[25dvh] overflow-y-auto fade-scroll-top overscroll-contain">
          <div className="label">
            {year} · {bins[year - min]} {bins[year - min] === 1 ? 'paper' : 'papers'}
          </div>
          {papers
            .filter((p) => p.year === year)
            .map((p) => (
              <button key={p.id} onClick={() => onPaper(p)} className="block w-full rounded-md p-1.5 text-left text-xs hover:bg-raised">
                {p.title}
              </button>
            ))}
        </div>
      )}
    </div>
  )
}

export function ContentsRail({
  items,
  article,
  papers,
  onPaper,
}: {
  items: { id: string; label: string }[]
  article?: RefObject<HTMLElement | null>
  papers: Paper[]
  onPaper: (paper: Paper) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const panel = usePanelExit(expanded)
  const [active, setActive] = useState(0)
  const rail = useRef<HTMLElement>(null)
  // Reserve the actual flyout width, including the trigger, so resizing
  // never covers the article or shifts the trigger away from the scrollbar.
  useLayoutEffect(() => {
    const nav = rail.current
    const reader = nav?.parentElement
    if (!expanded || !nav || !reader) return
    const update = () => reader.style.setProperty('--contents-space', nav.offsetWidth + 'px')
    update()
    const observer = new ResizeObserver(update)
    observer.observe(nav)
    return () => {
      observer.disconnect()
      reader.style.removeProperty('--contents-space')
    }
  }, [expanded])
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const root = article?.current
    const reader = root?.parentElement
    if (!reader || !root) return
    const sections = Array.from(root.querySelectorAll('section[id]'))
    const update = () => {
      const top = reader.getBoundingClientRect().top + 90
      const atEnd = reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 1
      const index = sections.findLastIndex((s) => s.getBoundingClientRect().top <= top)
      setActive(atEnd ? sections.length - 1 : Math.max(0, index))
    }
    update()
    reader.addEventListener('scroll', update)
    return () => reader.removeEventListener('scroll', update)
  }, [article, items])

  return (
    <nav
      ref={rail}
      aria-label="Brief contents"
      className="brief-contents absolute right-[var(--scrollbar-size)] top-1/2 z-20 flex -translate-y-1/2 items-center"
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={(e) => {
        if (!e.currentTarget.querySelector(':focus-visible')) setExpanded(false)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setExpanded(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          trigger.current?.focus()
          setExpanded(false)
        }
      }}
    >
      <button
        ref={trigger}
        aria-label="Contents"
        aria-expanded={expanded}
        onFocus={() => setExpanded(true)}
        onClick={() => setExpanded(true)}
        className="flex max-h-[60vh] w-10 flex-col items-end justify-center gap-2 overflow-hidden px-2 py-4"
      >
        {items.map((item, i) => (
          <span key={item.id} className={`h-0.5 rounded-full transition-all ${i === active ? 'w-6 bg-ink' : 'w-3.5 bg-faint/50'}`} />
        ))}
      </button>
      {panel.mounted && (
        <div ref={panel.ref} inert={!expanded} className="contents-popup order-first">
          <ResizablePanel
            as="div"
            id="brief-contents"
            edge="left"
            placement="flyout"
            defaultWidth={viewport => Math.min(288, viewport / 2 - 416)}
            min={194}
            max={440}
            maxViewport={0.35}
            className="bg-sidebar shadow-xl shadow-ink/10 [overflow-wrap:anywhere] [&>div:first-child]:p-3"
          >
            <div className="shrink-0 px-2 pb-2 label">Contents</div>
            <div className="min-h-0 overflow-y-auto fade-scroll-top overscroll-contain">
              {items.map((item, i) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  aria-current={i === active ? 'location' : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    document.getElementById(item.id)?.scrollIntoView({ block: 'start' })
                    setExpanded(false)
                  }}
                  className="block rounded-md px-2 py-1.5 text-[13px] text-dim hover:bg-raised aria-[current=location]:bg-raised aria-[current=location]:font-medium aria-[current=location]:text-ink"
                >
                  {item.label}
                </a>
              ))}
            </div>
            <YearHistogram papers={papers} onPaper={onPaper} />
          </ResizablePanel>
        </div>
      )}
    </nav>
  )
}
