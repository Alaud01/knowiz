import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

interface Turn {
  question: string
  answer: string
}

function excerpt(text: string) {
  return text.slice(0, 800).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*(?:#+|[-*>])\s+/gm, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim()
}

export function ChatContents({ reader, turns }: { reader: RefObject<HTMLDivElement | null>; turns: Turn[] }) {
  const list = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(turns.length - 1)
  const [preview, setPreview] = useState<number | null>(null)
  const [top, setTop] = useState(0)
  const selected = preview === null ? null : turns[preview]

  useLayoutEffect(() => {
    const el = reader.current
    if (!el) return
    const update = () => {
      const questions = el.querySelectorAll<HTMLElement>('[data-chat-question]')
      const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 2
      const threshold = el.getBoundingClientRect().top + 56
      let index = bottom ? questions.length - 1 : 0
      let end = questions.length
      while (!bottom && index + 1 < end) {
        const mid = Math.floor((index + end) / 2)
        if (questions[mid].getBoundingClientRect().top <= threshold) index = mid
        else end = mid
      }
      setActive(index)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    el.addEventListener('scroll', update)
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [reader, turns.length])

  useLayoutEffect(() => {
    const el = list.current
    if (!el || el.matches(':hover, :has(:focus-visible)')) return
    el.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  useLayoutEffect(() => {
    const el = list.current
    if (!el || preview === null) return
    const marker = el.children[preview] as HTMLElement | undefined
    if (!marker) return
    const position = () => {
      const y = marker.offsetTop + marker.offsetHeight / 2 - el.scrollTop
      setTop(Math.min(el.clientHeight, Math.max(0, y)))
    }
    position()
    el.addEventListener('scroll', position)
    return () => el.removeEventListener('scroll', position)
  }, [preview])

  if (!turns.length) return null
  return (
    <nav aria-label="Chat contents"
      className="absolute top-1/2 right-[var(--scrollbar-size)] z-10 -translate-y-1/2"
      onMouseLeave={() => setPreview(null)}
      onKeyDown={e => {
        if (e.key === 'Escape' && selected) {
          e.preventDefault()
          setPreview(null)
        }
      }}>
      <div ref={list} className="relative max-h-[60dvh] overflow-y-auto overscroll-contain [scrollbar-width:none]">
        {turns.map(({ question }, i) => (
          <button key={i} aria-label={question} aria-current={active === i ? 'location' : undefined}
            className="group flex h-2.5 w-9 items-center justify-end pr-2"
            onMouseEnter={() => setPreview(i)}
            onClick={() => {
              reader.current?.querySelectorAll<HTMLElement>('[data-chat-question]')[i]?.scrollIntoView({ block: 'start' })
              setActive(i)
            }}>
            <span className={`h-0.5 rounded-full transition-all ${i === active ? 'w-5 bg-ink' : 'w-2.5 bg-faint/40 group-hover:w-4 group-hover:bg-accent group-focus-visible:w-4 group-focus-visible:bg-accent'}`} />
          </button>
        ))}
      </div>
      {selected && (
        <div role="tooltip" style={{ top }}
          className="pointer-events-none absolute right-full w-80 max-w-[calc(100vw-4rem)] -translate-y-1/2 rounded-xl border border-line bg-panel px-3.5 py-3 text-[13px] shadow-xl shadow-ink/10">
          <div className="truncate font-medium text-ink">{selected.question}</div>
          {selected.answer && <div className="mt-1 line-clamp-3 leading-relaxed wrap-anywhere text-dim">{excerpt(selected.answer)}</div>}
        </div>
      )}
    </nav>
  )
}
