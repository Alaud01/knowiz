import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

// A side panel whose width the user can drag. The width is clamped to [min, max],
// remembered per `id`, reset by double-clicking the handle, and adjustable with the
// arrow keys when the handle is focused.

const KEY = (id: string) => `knowiz-panel-width:${id}`

// Share one rAF-coalesced window resize listener across all mounted panels.
// Always read live `window.innerWidth` in getViewport so panels mounting after an unsubscribed
// resize never see a stale cached width.
let viewportFrame = 0
const viewportListeners = new Set<() => void>()

function onWindowResize() {
  if (viewportFrame) return
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = 0
    for (const listener of viewportListeners) listener()
  })
}

function subscribeViewport(listener: () => void) {
  if (viewportListeners.size === 0) window.addEventListener('resize', onWindowResize, { passive: true })
  viewportListeners.add(listener)
  return () => {
    viewportListeners.delete(listener)
    if (viewportListeners.size === 0) {
      window.removeEventListener('resize', onWindowResize)
      if (viewportFrame) {
        cancelAnimationFrame(viewportFrame)
        viewportFrame = 0
      }
    }
  }
}

const getViewport = () => (typeof window === 'undefined' ? 1280 : window.innerWidth)

function readWidth(id: string, min: number, max: number) {
  try {
    const v = Number(localStorage.getItem(KEY(id)))
    return v ? Math.min(max, Math.max(min, v)) : null
  } catch {
    return null
  }
}

function writeWidth(id: string, width: number) {
  try {
    localStorage.setItem(KEY(id), String(Math.round(width)))
  } catch {
    /* storage unavailable: width just won't persist */
  }
}

export function ResizablePanel({
  id,
  edge,
  defaultWidth,
  min,
  max,
  collapsed = false,
  collapsible = false,
  maxViewport = 0.36,
  placement = 'inline',
  shrink = false,
  scrollClassName,
  className = '',
  style,
  as: Tag = 'aside',
  children,
}: {
  id: string
  /** Which side of the panel the drag handle sits on (right for a left-hand panel). */
  edge: 'left' | 'right'
  defaultWidth: number | ((viewport: number) => number)
  min: number
  max: number
  /** Animate to zero width (content keeps its width, so nothing reflows while hiding). */
  collapsed?: boolean
  collapsible?: boolean
  /** Never wider than this share of the window, so panels can't crowd out the main content. */
  maxViewport?: number
  placement?: 'inline' | 'drawer' | 'flyout'
  /** Give up width, down to `min`, when the row it sits in runs out of room. */
  shrink?: boolean
  /** Scroll inside the frame so the handle remains fixed while reading. */
  scrollClassName?: string
  className?: string
  style?: CSSProperties
  as?: 'aside' | 'nav' | 'div'
  children: ReactNode
}) {
  const [width, setWidth] = useState(() => readWidth(id, min, max))
  const [dragging, setDragging] = useState(false)
  const viewport = useSyncExternalStore(subscribeViewport, getViewport, getViewport)
  const start = useRef({ x: 0, w: 0 })
  const handle = useRef<HTMLDivElement>(null)
  const dragFrame = useRef(0)
  const dragTarget = useRef(0)
  const dragWidth = useRef<number | null>(null)

  const limit = Math.max(min, Math.min(max, Math.floor(viewport * maxViewport)))
  const clamp = useCallback((w: number) => Math.min(limit, Math.max(min, w)), [min, limit])
  const clampRef = useRef(clamp)
  clampRef.current = clamp
  const idRef = useRef(id)
  idRef.current = id
  const preferred = typeof defaultWidth === 'function' ? defaultWidth(viewport) : defaultWidth
  const shown = clamp(width ?? preferred) // stored width is kept; only the rendered width is capped

  // Tell the content beside a drawer how much of it is covered, so it can make room.
  // Keep mount/unmount attribute lifecycle separate from width updates so dragging never removes
  // and re-adds the CSS variable or forces inline-style substring matching.
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const host = placement === 'drawer' ? body.current?.parentElement?.parentElement : null
    if (!host) return
    host.setAttribute('data-drawer-open', '')
    return () => {
      host.removeAttribute('data-drawer-open')
      host.style.removeProperty('--drawer-space')
    }
  }, [placement])
  useLayoutEffect(() => {
    const host = placement === 'drawer' ? body.current?.parentElement?.parentElement : null
    if (!host) return
    host.style.setProperty('--drawer-space', `${shown + 5}px`)
  }, [placement, shown])
  useEffect(() => () => {
    if (dragFrame.current) cancelAnimationFrame(dragFrame.current)
    if (dragWidth.current !== null) writeWidth(idRef.current, dragWidth.current)
  }, [])

  const reset = () => {
    setWidth(null)
    try {
      localStorage.removeItem(KEY(id))
    } catch {
      // The default still applies for this session.
    }
  }
  const position = placement === 'drawer' ? 'absolute inset-y-0 right-0 z-30 [anchor-name:--paper-drawer]' : 'relative'
  const inset = placement === 'flyout' ? '' : edge === 'right' ? 'my-[5px] ml-[5px]' : 'my-[5px] mr-[5px]'

  useEffect(() => {
    if (!dragging) return
    const { cursor, userSelect } = document.body.style
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    return () => {
      document.body.style.cursor = cursor
      document.body.style.userSelect = userSelect
    }
  }, [dragging])

  // A shrunk panel is narrower than its chosen width, so resize from what is on screen. Once the row
  // is full it cannot grow, and a width the user never saw must not be saved.
  const rendered = () => (shrink && body.current?.parentElement?.offsetWidth) || dragWidth.current || shown
  const canResize = (w: number) => {
    const row = shrink && body.current?.parentElement?.parentElement
    return !(row && row.scrollWidth > row.clientWidth && w > rendered())
  }
  const commitWidth = (next: number) => {
    setWidth(next)
    writeWidth(id, next)
  }
  const applyLiveWidth = (raw: number) => {
    const next = clampRef.current(raw)
    if (!canResize(next)) return
    dragWidth.current = next
    const panel = body.current?.parentElement
    if (panel) panel.style.width = `${next}px`
    if (collapsible && body.current) body.current.style.minWidth = `${next}px`
    const host = placement === 'drawer' ? panel?.parentElement : null
    if (host) host.style.setProperty('--drawer-space', `${next + 5}px`)
    handle.current?.setAttribute('aria-valuenow', String(Math.round(next)))
  }
  const resize = (w: number) => {
    if (!canResize(w)) return
    commitWidth(clamp(w))
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const initial = rendered()
    start.current = { x: e.clientX, w: initial }
    dragTarget.current = initial
    dragWidth.current = null
    setDragging(true)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return
    const dx = e.clientX - start.current.x
    dragTarget.current = start.current.w + (edge === 'right' ? dx : -dx)
    if (dragFrame.current) return
    dragFrame.current = requestAnimationFrame(() => {
      dragFrame.current = 0
      applyLiveWidth(dragTarget.current)
    })
  }
  const endDrag = () => {
    if (dragFrame.current) {
      cancelAnimationFrame(dragFrame.current)
      dragFrame.current = 0
      applyLiveWidth(dragTarget.current)
    }
    if (dragWidth.current !== null) {
      const final = clampRef.current(dragWidth.current)
      dragWidth.current = null
      commitWidth(final)
      // Reconcile DOM in case React's shown value already equals `final` after a viewport change.
      const panel = body.current?.parentElement
      if (panel) panel.style.width = collapsed ? '0px' : `${final}px`
      if (collapsible && body.current) body.current.style.minWidth = `${final}px`
      const host = placement === 'drawer' ? panel?.parentElement : null
      if (host) host.style.setProperty('--drawer-space', `${final + 5}px`)
      handle.current?.setAttribute('aria-valuenow', String(Math.round(final)))
    }
    setDragging(false)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16
    const grow = edge === 'right' ? 'ArrowRight' : 'ArrowLeft'
    const shrink = edge === 'right' ? 'ArrowLeft' : 'ArrowRight'
    if (e.key === grow) resize(rendered() + step)
    else if (e.key === shrink) resize(rendered() - step)
    else if (e.key === 'Home') commitWidth(min)
    else if (e.key === 'End') resize(limit)
    else return
    e.preventDefault()
  }

  return (
    <Tag
      data-panel={id}
      className={`${position} ${inset} ${shrink ? 'shrink' : 'shrink-0'} rounded-[14px] border border-line/60 ${collapsed ? 'overflow-hidden border-transparent' : ''} ${className}`}
      style={{
        ...style,
        width: collapsed ? 0 : shown,
        ...(shrink ? { minWidth: min } : null),
        ...(collapsed ? { borderWidth: 0 } : null),
        transition: dragging ? 'none' : 'width 200ms cubic-bezier(0.2, 0, 0, 1)',
      }}
      aria-hidden={collapsed || undefined}
    >
      {/* For collapsible panels the inner box keeps its width while the panel animates shut. */}
      <div ref={body} className={`flex min-h-0 w-full flex-col overflow-hidden rounded-[13px] ${placement === 'flyout' ? 'max-h-[calc(100dvh-5rem)]' : 'h-full'}`} style={collapsible ? { minWidth: shown } : undefined}>
        {scrollClassName ? (
          <div className={`min-h-0 flex-1 overflow-y-auto fade-scroll-top overscroll-contain ${scrollClassName}`}>{children}</div>
        ) : children}
      </div>

      {!collapsed && (
        <div
          ref={handle}
          role="separator"
          data-dragging={dragging || undefined}
          aria-orientation="vertical"
          aria-label="Resize panel"
          aria-valuemin={min}
          aria-valuemax={limit}
          aria-valuenow={Math.round(shown)}
          tabIndex={0}
          title="Drag to resize · double-click to reset"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onDoubleClick={reset}
          onKeyDown={onKeyDown}
          className={`no-drag group absolute inset-y-0 z-30 w-2 touch-none cursor-col-resize rounded-[inherit] outline-none ${edge === 'right' ? '-right-1' : '-left-1'}`}
        >
          {/* Give the border room to follow the panel corners while keeping the drag target narrow. */}
          <div
            className={`pointer-events-none absolute -inset-y-px w-8 rounded-[inherit] transition-colors
              ${edge === 'right' ? 'right-[3px] border-r-2' : 'left-[3px] border-l-2'}
              ${dragging ? 'border-accent/70' : 'border-transparent group-hover:border-accent/40 group-focus-visible:border-accent/60'}`}
          />
        </div>
      )}
    </Tag>
  )
}
