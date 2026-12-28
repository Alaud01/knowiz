import { memo, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D, { type ForceGraphMethods, type NodeObject, type LinkObject } from 'react-force-graph-2d'
import { ChartNoAxesGantt, Network, Orbit, ChevronDown, CircleHelp, Maximize2, Minimize2, Minus, Scan, PanelRight, PanelLeft, Plus, Search, X } from 'lucide-react'
import type { AtlasResult, GraphNode, NodeKind, Paper } from '@shared/types'
import { collide, radial, toward } from '@/lib/graphForces'
import { IconButton } from '@/components/AtlasChat'
import { KIND_COLOR, KIND_LABEL } from '@/lib/kinds'
import { useCanvasColors, withAlpha } from '@/lib/theme'
import { useStable } from '@/lib/useStable'
import type { Topic } from '@/lib/topics'
import { PaperDetail, authorLine } from '@/components/PaperDetail'
import { CitedMarkdown } from '@/components/CitedMarkdown'
import { ViewTools } from '@/components/ViewTools'
import { ResizablePanel } from '@/components/ResizablePanel'

type FGNode = NodeObject<GraphNode>
type FGLink = LinkObject<GraphNode, { kind: string }>

const ALL_KINDS: NodeKind[] = ['paper', 'author', 'method', 'algorithm', 'dataset', 'concept']

const nodeRadius = (n: GraphNode) => Math.sqrt(Math.max(1, n.weight)) * 3.2

const isHub = (n: GraphNode) => n.kind !== 'paper' && n.kind !== 'author'

// How the graph is arranged. "web" is the free force layout; "rings" puts each kind of node on its
// own circle around the topic; "timeline" spreads papers left to right by year.
type Layout = 'web' | 'rings' | 'timeline'
const LAYOUTS: { id: Layout; label: string }[] = [
  { id: 'web', label: 'Web' },
  { id: 'rings', label: 'Rings by type' },
  { id: 'timeline', label: 'Timeline' },
]
const RING: Record<NodeKind, number> = { topic: 0, concept: 110, paper: 230, method: 350, algorithm: 350, dataset: 350, author: 460 }
const LAYOUT_KEY = 'knowiz-atlas-layout'
function readLayout(): Layout {
  try {
    const v = localStorage.getItem(LAYOUT_KEY)
    return v === 'rings' || v === 'timeline' ? v : 'web'
  } catch {
    return 'web'
  }
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 800, height: 600 })
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => {
      const width = Math.round(e.contentRect.width)
      const height = Math.round(e.contentRect.height)
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    })
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export function Atlas({ topic, result, active, chatSlot, setMapExpanded, sidebar }: { topic: Topic; result: AtlasResult; active: boolean; chatSlot: (el: HTMLDivElement | null) => void; setMapExpanded: (value: boolean) => void; sidebar: boolean }) {
  const [threadsOpen, setThreadsOpen] = useState(true)
  const [papersOpen, setPapersOpen] = useState(true)
  const fg = useRef<ForceGraphMethods<FGNode, FGLink> | undefined>(undefined)
  // Pausing alone leaves both the visible and hit-test canvases at Retina
  // resolution. Shrink their backing stores while retaining the graph and camera.
  const [windowVisible, setWindowVisible] = useState(!document.hidden)
  useEffect(() => {
    const sync = () => setWindowVisible(!document.hidden)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])
  const drawing = active && windowVisible
  useLayoutEffect(() => {
    const graph = fg.current
    if (drawing) graph?.resumeAnimation()
    else graph?.pauseAnimation()
    return () => { graph?.pauseAnimation() }
  }, [drawing])
  const graphPanel = useRef<HTMLDivElement>(null)
  const shortcutsId = useId()
  const shortcuts = useRef<HTMLDivElement>(null)
  const [showShortcuts, setShowShortcuts] = useState(false)
  useEffect(() => {
    if (!showShortcuts) return
    const dismiss = (event: Event) => {
      if (!shortcuts.current?.contains(event.target as Node)) setShowShortcuts(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setShowShortcuts(false)
      shortcuts.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape, true)
    }
  }, [showShortcuts])
  const [fullscreen, setFullscreen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (!expanded) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [expanded])
  useEffect(() => {
    const sync = () => {
      setExpanded(false)
      setFullscreen(document.fullscreenElement === graphPanel.current)
    }
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  useLayoutEffect(() => {
    if (!active && expanded) setExpanded(false)
    if (!active && graphPanel.current && document.fullscreenElement === graphPanel.current) {
      void document.exitFullscreen()
    }
    setMapExpanded(active && (expanded || fullscreen))
    return () => setMapExpanded(false)
  }, [active, expanded, fullscreen, setMapExpanded])
  const toggleFullscreen = () => {
    if (fullscreen) {
      void document.exitFullscreen()
      return
    }
    // A preview may deny the request or leave it pending. Expand immediately in either case.
    setExpanded(!expanded)
    if (!expanded && document.fullscreenEnabled) {
      void graphPanel.current?.requestFullscreen().catch(() => {
        // Keep the window-sized view until Escape or the exit button.
      })
    }
  }
  const fullscreenLabel = fullscreen || expanded ? 'Exit fullscreen' : 'Enter fullscreen'
  const colors = useCanvasColors()
  const [wrapRef, size] = useSize<HTMLDivElement>()
  const [kinds, setKinds] = useState<Set<NodeKind>>(new Set(ALL_KINDS))
  const [node, setNode] = useState<string | null>(null)
  const selected = topic.paperId ?? node
  const setSelected = (id: string | null) => {
    const paper = id && result.corpus.papers.some(p => p.id === id)
    setNode(paper ? null : id)
    topic.selectPaper(paper ? id : null)
  }
  const [hover, setHover] = useState<string | null>(null)
  const [theme, setTheme] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [layout, setLayoutState] = useState<Layout>(readLayout)
  const setLayout = (l: Layout) => {
    setLayoutState(l)
    try {
      localStorage.setItem(LAYOUT_KEY, l)
    } catch {
      /* not persisted */
    }
  }

  const navigated = useRef(false)
  const zoomBy = (factor: number) => {
    const view = fg.current
    if (!view) return
    navigated.current = true
    view.zoom(view.zoom() * factor)
  }
  const handleWheel = (event: MouseEvent) => {
    const view = fg.current
    if (!(event instanceof WheelEvent) || !view) return true

    navigated.current = true
    event.preventDefault()
    // Chromium reports a touchpad pinch as Ctrl+wheel. Let the graph handle
    // pointer-anchored zoom and its scale limits for modified scrolls.
    if (event.ctrlKey || event.metaKey) return true

    const { x, y } = view.centerAt()
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? size.height : 1
    const step = unit / view.zoom()
    const sideways = event.shiftKey && !event.deltaX
    view.centerAt(x + (sideways ? event.deltaY : event.deltaX) * step, y + (sideways ? 0 : event.deltaY) * step)
    return false
  }

  const fitPadding = Math.min(size.width < size.height - 50 ? 64 : 90, size.width / 5, size.height / 5)
  const autoFit = useEffectEvent((duration: number) => {
    if (drawing && !selected && !navigated.current) fg.current?.zoomToFit(duration, fitPadding)
  })

  // Defer hidden resizes until the canvas is full size again. Switching
  // views without a resize should leave the camera exactly where it was.
  const lastSize = useRef<typeof size | null>(null)
  useEffect(() => {
    if (!drawing || !size.width || !size.height) return
    if (lastSize.current?.width === size.width && lastSize.current.height === size.height) return
    const t = setTimeout(() => {
      lastSize.current = size
      autoFit(300)
    }, 250)
    return () => clearTimeout(t)
  }, [drawing, size])

  const papers = useMemo(() => new Map(result.corpus.papers.map((p) => [p.id, p])), [result])
  const papersByKey = useMemo(() => Object.fromEntries(Object.entries(result.paperKeys).map(([k, id]) => [k, papers.get(id)])), [result, papers])
  const nodeById = useMemo(() => new Map(result.nodes.map((n) => [n.id, n])), [result])

  useLayoutEffect(() => {
    if (!active) return
    topic.chatSelection.atlas = () => ({
      node: selected ? nodeById.get(selected)?.label : undefined,
      thread: theme === null ? undefined : result.themes[theme]?.name,
      visibleKinds: [...kinds],
    })
    return () => { delete topic.chatSelection.atlas }
  }, [active, topic, selected, nodeById, theme, result.themes, kinds])

  // Nodes keep their positions across rebuilds (filter changes, chat edits), so only new ones move.
  const prevGraph = useRef<{ nodes: FGNode[] }>({ nodes: [] })
  const graph = useMemo(() => {
    const old = new Map(prevGraph.current.nodes.map((n) => [n.id, n]))
    const nodes: FGNode[] = result.nodes
      .filter((n) => n.kind === 'topic' || kinds.has(n.kind))
      .map((n) => {
        const o = old.get(n.id)
        return o?.x !== undefined ? { ...n, x: o.x, y: o.y } : { ...n }
      })
    const ids = new Set(nodes.map((n) => n.id))
    const links = result.links.filter((l) => ids.has(l.source) && ids.has(l.target)).map((l) => ({ ...l }))
    const g = { nodes, links }
    prevGraph.current = g
    return g
  }, [result.nodes, result.links, kinds])

  // Once the user takes over, pending auto-fits should leave the camera alone.
  useEffect(() => {
    navigated.current = false
  }, [graph, layout, size.width, size.height])

  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const l of result.links) {
      if (!m.has(l.source)) m.set(l.source, new Set())
      if (!m.has(l.target)) m.set(l.target, new Set())
      m.get(l.source)!.add(l.target)
      m.get(l.target)!.add(l.source)
    }
    return m
  }, [result])

  // Which nodes are "lit": the focus node + neighbours, a theme's papers, or search matches.
  const lit = useMemo(() => {
    const focus = hover ?? selected
    if (focus) return new Set([focus, ...(neighbours.get(focus) ?? [])])
    if (theme !== null) {
      const ps = new Set(result.themes[theme]?.paperIds ?? [])
      const s = new Set<string>(ps)
      for (const p of ps) for (const n of neighbours.get(p) ?? []) if (nodeById.get(n)?.kind !== 'concept') s.add(n)
      return s
    }
    if (query.trim()) {
      const q = query.toLowerCase()
      return new Set(result.nodes.filter((n) => n.label.toLowerCase().includes(q)).map((n) => n.id))
    }
    return null
  }, [hover, selected, theme, query, neighbours, result, nodeById])

  // Timeline: one evenly spaced column per publication year that has papers, so a few old
  // outliers don't squash the busy recent years together.
  const yearX = useMemo(() => {
    const years = [...new Set(result.corpus.papers.map((p) => p.year).filter((y): y is number => !!y))].sort((a, b) => a - b)
    if (years.length === 0) return null
    const gap = Math.max(70, Math.min(160, 1400 / years.length))
    const index = new Map(years.map((y, i) => [y, i]))
    return { years, x: (y: number) => ((index.get(y) ?? 0) - (years.length - 1) / 2) * gap }
  }, [result.corpus.papers])
  const placedLabels = useRef<number[][]>([]) // label boxes drawn so far in the current frame

  useEffect(() => {
    const f = fg.current
    if (!f) return
    const yearOf = new Map(result.corpus.papers.map((p) => [p.id, p.year]))
    f.d3Force('charge')?.strength?.(layout === 'web' ? -110 : layout === 'timeline' ? -90 : -45)
    const link = f.d3Force('link')
    link?.distance?.((l: FGLink) => (l.kind === 'about' ? 90 : l.kind === 'cites' ? 50 : 36))
    // d3's default strength (1 / the smaller endpoint degree), loosened when another force sets positions.
    const degree = new Map<string, number>()
    for (const l of graph.links) for (const end of [l.source, l.target]) {
      const id = typeof end === 'object' ? (end as FGNode).id : end
      degree.set(id as string, (degree.get(id as string) ?? 0) + 1)
    }
    const idOf = (end: unknown) => (typeof end === 'object' ? (end as FGNode).id : end) as string
    link?.strength?.((l: FGLink) => (layout === 'web' ? 1 : 0.25) / Math.min(degree.get(idOf(l.source)) ?? 1, degree.get(idOf(l.target)) ?? 1))
    // Always on: nodes (plus room for the labels drawn under some of them) never overlap.
    f.d3Force('collide', collide<FGNode>((n) => nodeRadius(n) + (n.kind === 'topic' ? 46 : isHub(n) ? 20 : n.kind === 'paper' ? 11 : 5)) as never)
    // A gentle pull to the middle so loosely linked nodes don't drift off and shrink the fitted view.
    f.d3Force('topicCenter', (layout === 'web' ? toward<FGNode>(n =>
      n.kind === 'topic' ? { x: 0, y: 0 } : { x: null, y: null }, 0.9) : null) as never)
    f.d3Force('gravity', (layout === 'rings' ? null : toward<FGNode>(() => ({ x: layout === 'timeline' ? null : 0, y: 0 }), 0.04)) as never)
    f.d3Force('rings', (layout === 'rings' ? radial<FGNode>((n) => RING[n.kind]) : null) as never)
    f.d3Force(
      'timeline',
      (layout === 'timeline' && yearX
        ? toward<FGNode>((n) => {
            const y = n.kind === 'paper' ? yearOf.get(n.id) : null
            return { x: y ? yearX.x(y) : null, y: null }
          }, 0.6)
        : null) as never,
    )
    f.d3ReheatSimulation()
  }, [graph, layout, yearX, result.corpus.papers])
  // Re-frame after switching layouts (onEngineStop frames it again once it settles).
  useEffect(() => {
    const t = setTimeout(() => autoFit(500), 1500)
    return () => clearTimeout(t)
  }, [layout])

  const counts = useMemo(() => {
    const c: Partial<Record<NodeKind, number>> = {}
    for (const n of result.nodes) c[n.kind] = (c[n.kind] ?? 0) + 1
    return c
  }, [result])

  const focusRequestedNode = useEffectEvent((id: string) => focusNode(id))
  const chatView = topic.chatView
  useEffect(() => {
    if (!chatView || !drawing) return
    if (chatView.showKinds) setKinds(new Set(chatView.showKinds))
    if (chatView.thread !== undefined) {
      setSelected(null)
      setTheme(chatView.thread)
    }
    const id = chatView.select
    if (!id) {
      topic.chatView = undefined
      return
    }
    setTheme(null)
    const timer = setTimeout(() => {
      topic.chatView = undefined
      focusRequestedNode(id)
    }, 300)
    return () => clearTimeout(timer)
  }, [drawing, chatView, topic])
  const sel = selected ? nodeById.get(selected) : null
  // With the chat docked in a small window the panels can be wider than the row, which then scrolls.
  // Bring the right-hand panel into view when it opens or shows a newly selected node.
  const row = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(true)
  useEffect(() => {
    const opened = papersOpen && !wasOpen.current
    wasOpen.current = papersOpen
    const el = row.current
    if (!el || !(opened || (selected && papersOpen)) || el.scrollWidth <= el.clientWidth) return
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    el.scrollTo({ left: el.scrollWidth, behavior })
  }, [selected, papersOpen])
  const focusNode = (id: string) => {
    setPapersOpen(true)
    setSelected(id)
    const n = graph.nodes.find((x) => x.id === id) as FGNode | undefined
    if (n?.x !== undefined && n.y !== undefined) {
      fg.current?.centerAt(n.x, n.y, 600)
      fg.current?.zoom(2.4, 600)
    }
  }

  const focusStable = useStable(focusNode)
  const focusPaper = useStable((paper: Paper) => focusNode(paper.id))
  const mostCited = useMemo(() => result.corpus.papers.filter((p) => nodeById.has(p.id)).sort((a, b) => b.citationCount - a.citationCount), [result.corpus.papers, nodeById])

  const LayoutIcon = { web: Network, rings: Orbit, timeline: ChartNoAxesGantt }[layout]
  const mapControls = (
    <>
      <div className="no-drag flex min-w-0 items-center gap-2 rounded-lg border border-line bg-panel/90 px-2.5 py-1.5 backdrop-blur">
        <Search size={14} className="text-faint" />
        <input
          value={query}
          onChange={(e) => {
            setSelected(null)
            setQuery(e.target.value)
            setTheme(null)
          }}
          placeholder="Find a node…"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
        />
        {query && (
          <button aria-label="Clear search" onClick={() => setQuery('')}>
            <X size={13} className="text-faint" />
          </button>
        )}
      </div>
      <div className="no-drag relative flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-dim transition-colors hover:bg-raised hover:text-ink focus-within:ring-1 focus-within:ring-accent">
        <LayoutIcon size={15} className="shrink-0 text-faint" />
        <select
          aria-label="Graph layout"
          value={layout}
          onChange={(e) => setLayout(e.target.value as Layout)}
          className="absolute inset-0 size-full cursor-pointer appearance-none rounded-lg bg-transparent pr-8 pl-[33px] outline-none"
        >
          {LAYOUTS.map((l) => (
            <option key={l.id} value={l.id}>{l.label}</option>
          ))}
        </select>
        <ChevronDown size={14} className="pointer-events-none ml-auto text-faint" />
      </div>
    </>
  )
  const legend = (
    <>
      <div className="px-2 atlas-caption">Show</div>
      <div className="-mt-2 space-y-0.5">
        {ALL_KINDS.map((k) => (
          <button
            key={k}
            aria-pressed={kinds.has(k)}
            onClick={() => setKinds((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])))}
            className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-raised ${kinds.has(k) ? '' : 'opacity-40'}`}
          >
            <span className="size-2.5 rounded-full" style={{ background: KIND_COLOR[k] }} />
            <span className="flex-1 text-left">{KIND_LABEL[k]}</span>
            <span className="font-mono text-[11px] text-faint">{counts[k] ?? 0}</span>
          </button>
        ))}
      </div>
    </>
  )
  const threadList = (
    <div className="space-y-1">
      {result.themes.map((t, i) => (
        <button
          key={i}
          aria-pressed={theme === i}
          onClick={() => {
            setSelected(null)
            setTheme(theme === i ? null : i)
          }}
          className={`w-full rounded-lg px-2.5 py-2 text-left transition ${theme === i ? 'bg-sidebar-selected' : 'hover:bg-raised'}`}
        >
          <div className="text-[13px] font-medium">{t.name}</div>
          <div className="mt-0.5 line-clamp-2 text-xs text-faint">
            {t.summary === `${t.paperIds.length} papers tagged with “${t.name}”.` ? `${t.paperIds.length} papers` : t.summary}
          </div>
        </button>
      ))}
    </div>
  )

  return (
    <div ref={row} className="flex h-full overflow-x-auto overflow-y-hidden">
      {active && (
        <>
          <ViewTools icon={PanelLeft} label={threadsOpen ? 'Hide threads' : 'Show threads'} onClick={() => setThreadsOpen(open => !open)} />
          <ViewTools icon={PanelRight} label={papersOpen ? 'Hide papers' : 'Show papers'} onClick={() => {
            setPapersOpen(!papersOpen)
          }} />
        </>
      )}
      {threadsOpen && (
        <ResizablePanel id="atlas-threads" edge="right" defaultWidth={248} min={200} max={380} maxViewport={0.26} shrink className="bg-sidebar">
          <div className="shrink-0 space-y-2 px-3 py-2">{mapControls}</div>
          <div className="shrink-0 space-y-4 px-3 pt-2 pb-2">
            {legend}
            <div className="px-2 atlas-caption">Research threads</div>
          </div>
          <div role="region" aria-label="Research threads" className="min-h-0 flex-1 overflow-y-auto fade-scroll-top overscroll-contain px-3 pb-4">
            {threadList}
          </div>
        </ResizablePanel>
      )}
      <div ref={graphPanel} className={expanded ? 'fixed inset-0 z-[60] bg-bg' : 'relative min-w-[340px] flex-1 bg-bg'}>
        {(expanded || fullscreen) && <ViewTools label="Map tools" fullscreen>{mapControls}{legend}<div className="px-2 atlas-caption">Research threads</div>{threadList}</ViewTools>}
        <div ref={wrapRef} className="atlas-graph absolute inset-0 [anchor-name:--atlas-map]">
          <ForceGraph2D<GraphNode, { kind: string }>
            ref={fg}
            width={drawing ? size.width : 1}
            height={drawing ? size.height : 1}
            graphData={graph}
            enableZoomInteraction={handleWheel}
            backgroundColor="rgba(0,0,0,0)"
            cooldownTicks={layout === 'web' ? 140 : 320} // positional layouts need longer to settle
            onEngineStop={() => drawing && !selected && !navigated.current && fg.current?.zoomToFit(500, fitPadding)}
            onRenderFramePre={(ctx, scale) => {
              placedLabels.current.length = 0
              // Timeline: faint year rules behind the papers.
              if (layout !== 'timeline' || !yearX || yearX.years.length < 2) return
              let top = Infinity
              let bottom = -Infinity
              for (const n of graph.nodes) {
                if (n.y === undefined) continue
                top = Math.min(top, n.y)
                bottom = Math.max(bottom, n.y)
              }
              if (!Number.isFinite(top)) return
              const step = Math.max(1, Math.ceil(yearX.years.length / 12))
              ctx.save()
              ctx.lineWidth = 1 / scale
              ctx.strokeStyle = withAlpha(colors.ink, 0.08)
              ctx.fillStyle = withAlpha(colors.ink, 0.45)
              ctx.font = `500 ${11 / scale}px "Inter Variable", sans-serif`
              ctx.textAlign = 'center'
              ctx.textBaseline = 'bottom'
              for (let i = 0; i < yearX.years.length; i += step) {
                const y = yearX.years[i]
                const x = yearX.x(y)
                ctx.beginPath()
                ctx.moveTo(x, top - 30)
                ctx.lineTo(x, bottom + 30)
                ctx.stroke()
                ctx.fillText(String(y), x, top - 34)
              }
              ctx.restore()
            }}
            nodeRelSize={4}
            nodeVal={(n) => n.weight}
            linkColor={(l) => {
              const s = typeof l.source === 'object' ? (l.source as FGNode).id : l.source
              const t = typeof l.target === 'object' ? (l.target as FGNode).id : l.target
              const on = !lit || (lit.has(s as string) && lit.has(t as string))
              if (l.kind === 'cites') return withAlpha(colors.accent, on ? (lit ? 0.65 : 0.18) : 0.07)
              return withAlpha(colors.ink, on ? (lit ? 0.32 : 0.085) : 0.03)
            }}
            linkDirectionalArrowLength={(l) => (lit && l.kind === 'cites' ? 3 : 0)}
            linkDirectionalArrowRelPos={1}
            onNodeHover={(n) => setHover(n ? (n.id as string) : null)}
            onNodeClick={(n) => focusNode(n.id as string)}
            onBackgroundClick={() => {
              setSelected(null)
              setTheme(null)
            }}
            nodeCanvasObject={(n, ctx, scale) => {
              const r = nodeRadius(n)
              const dim = lit && !lit.has(n.id as string)
              ctx.globalAlpha = dim ? 0.12 : 1
              ctx.beginPath()
              ctx.arc(n.x!, n.y!, r, 0, 2 * Math.PI)
              ctx.fillStyle = colors.kind[n.kind]
              ctx.fill()
              if (n.id === selected) {
                ctx.lineWidth = 2 / scale
                ctx.strokeStyle = colors.ink
                ctx.stroke()
              }
              const showLabel =
                n.kind === 'topic' ||
                (!dim && (n.id === hover || n.id === selected || (lit && lit.size < 40))) ||
                (n.kind !== 'paper' && scale > 1.4 && !dim) ||
                (n.kind === 'concept' && !dim)
              if (showLabel) {
                const label = n.label.length > 48 ? n.label.slice(0, 46) + '…' : n.label
                const fs = (n.kind === 'topic' ? 15 : 11) / Math.min(scale, 3)
                ctx.font =
                  n.kind === 'topic' || n.kind === 'concept'
                    ? `400 ${fs}px "Libre Baskerville", Georgia, serif`
                    : `500 ${fs}px "Inter Variable", sans-serif`
                // Declutter: skip a label that would overlap one already drawn this frame
                // (the hovered and selected nodes always get theirs).
                const w = ctx.measureText(label).width
                const box = [n.x! - w / 2, n.y! + r, n.x! + w / 2, n.y! + r + fs * 1.25]
                const forced = n.id === hover || n.id === selected || n.kind === 'topic'
                const clash = placedLabels.current.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])
                if (clash && !forced) {
                  ctx.globalAlpha = 1
                  return
                }
                placedLabels.current.push(box)
                ctx.textAlign = 'center'
                ctx.textBaseline = 'top'
                ctx.lineWidth = 3 / scale
                ctx.strokeStyle = withAlpha(colors.bg, 0.9)
                ctx.strokeText(label, n.x!, n.y! + r + 2 / scale)
                ctx.fillStyle = colors.ink
                ctx.fillText(label, n.x!, n.y! + r + 2 / scale)
              }
              ctx.globalAlpha = 1
            }}
            nodePointerAreaPaint={(n, color, ctx) => {
              ctx.fillStyle = color
              ctx.beginPath()
              ctx.arc(n.x!, n.y!, nodeRadius(n) + 2, 0, 2 * Math.PI)
              ctx.fill()
            }}
          />
        </div>

        <div
          role="group"
          aria-label="Graph navigation"
          className="no-drag absolute right-3 bottom-4 z-30 flex flex-col gap-0.5 rounded-xl border border-line bg-panel/95 p-1 shadow-md backdrop-blur"
        >
          <IconButton title="Zoom in" onClick={() => zoomBy(1.25)} icon={<Plus size={16} />} />
          <IconButton title="Zoom out" onClick={() => zoomBy(1 / 1.25)} icon={<Minus size={16} />} />
          <IconButton title="Fit graph" onClick={() => fg.current?.zoomToFit(600, fitPadding)} icon={<Scan size={15} />} />
          <IconButton title={fullscreenLabel} onClick={toggleFullscreen} icon={fullscreen || expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />} />
          <div className="mx-1 my-0.5 border-t border-line" />
          <div ref={shortcuts}>
            <button
              aria-controls={shortcutsId}
              aria-expanded={showShortcuts}
              onClick={() => setShowShortcuts(open => !open)}
              title="Navigation shortcuts"
              aria-label="Navigation shortcuts"
              className="grid size-7 place-items-center rounded-md text-dim hover:bg-raised hover:text-ink aria-expanded:bg-raised aria-expanded:text-ink"
            >
              <CircleHelp size={16} />
            </button>
            <div
              id={shortcutsId}
              hidden={!showShortcuts}
              className="absolute right-full mr-3 w-72 overflow-y-auto rounded-xl border border-line bg-panel p-4 text-xs text-ink shadow-xl"
              style={{
                bottom: !sidebar ? 64 : 0,
                maxHeight: Math.max(100, size.height - (!sidebar ? 96 : 32)),
                maxWidth: Math.max(208, size.width - 76),
              }}
            >
              <h3 className="mb-3 text-sm font-semibold">Navigate the graph</h3>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2.5 [&_dd]:text-dim">
                <dt>Pan</dt><dd>Two-finger scroll or drag the background</dd>
                <dt>Zoom</dt><dd>Pinch or Ctrl / ⌘ + scroll</dd>
                <dt>Vertical pan</dt><dd>Mouse wheel</dd>
                <dt>Sideways pan</dt><dd>Shift + wheel</dd>
                <dt>Focus</dt><dd>Click a node</dd>
                <dt>Fit graph</dt><dd className="flex items-center gap-1.5"><Scan size={14} /> Show all nodes</dd>
              </dl>
            </div>
          </div>
        </div>

        <div ref={chatSlot} />
      </div>

      {papersOpen && (
        <ResizablePanel id="atlas-inspector" edge="left" defaultWidth={340} min={260} maxViewport={0.32} max={640} shrink className="bg-sidebar">
          <div className="flex shrink-0 items-center gap-2 py-2 pr-2 pl-5">
            {sel && <span className="size-2.5 rounded-full" style={{ background: KIND_COLOR[sel.kind] }} />}
            <span className="flex-1 atlas-caption">{sel ? KIND_LABEL[sel.kind].replace(/s$/, '') : 'Overview'}</span>
            <IconButton
              title={sel ? 'Close details' : 'Close papers panel'}
              onClick={() => sel ? setSelected(null) : setPapersOpen(false)}
              icon={<X size={14} />}
            />
          </div>
          <div key={sel?.id ?? 'overview'} className="min-h-0 flex-1 [overflow-wrap:anywhere] overflow-y-auto fade-scroll-top px-5 pb-6">
            {sel ? (
              <Inspector node={sel} result={result} papers={papers} onSelect={focusNode} />
            ) : (
              <div>
                <CitedMarkdown
                  markdown={result.overview}
                  papersByKey={papersByKey}
                  onCite={focusPaper}
                  className="prose-brief text-[13.5px] leading-relaxed text-dim"
                />
                <div className="mt-6 atlas-caption">Papers by citation count</div>
                <PaperList papers={mostCited} onSelect={focusStable} />
              </div>
            )}
          </div>
        </ResizablePanel>
      )}
    </div>
  )
}

const PaperList = memo(function PaperList({ papers, onSelect }: { papers: Paper[]; onSelect: (id: string) => void }) {
  return (
    <div className="mt-2 space-y-1">
      {papers.map((p) => (
        <button key={p.id} onClick={() => onSelect(p.id)} className="w-full rounded-lg px-2 py-1.5 text-left hover:bg-raised">
          <div className="line-clamp-2 text-[13px] leading-snug">{p.title}</div>
          <div className="mt-0.5 text-[11px] text-faint">
            {authorLine(p, 1)} · <span className="whitespace-nowrap">{p.year ?? 'n.d.'} · {p.citationCount.toLocaleString()} cites</span>
          </div>
        </button>
      ))}
    </div>
  )
})

function Inspector({ node, result, papers, onSelect }: { node: GraphNode; result: AtlasResult; papers: Map<string, Paper>; onSelect: (id: string) => void }) {
  if (node.kind === 'paper') {
    const p = papers.get(node.id)!
    const citedBy = result.links.filter((l) => l.kind === 'cites' && l.target === node.id).map((l) => papers.get(l.source)!)
    const cites = result.links.filter((l) => l.kind === 'cites' && l.source === node.id).map((l) => papers.get(l.target)!)
    return (
      <div>
        <PaperDetail paper={p} insight={result.corpus.insights[p.id]} />
        {cites.length > 0 && (
          <>
            <div className="mt-6 atlas-caption">Cites (in this map)</div>
            <PaperList papers={cites} onSelect={onSelect} />
          </>
        )}
        {citedBy.length > 0 && (
          <>
            <div className="mt-6 atlas-caption">Cited by (in this map)</div>
            <PaperList papers={citedBy} onSelect={onSelect} />
          </>
        )}
      </div>
    )
  }
  const related = node.paperIds.map((id) => papers.get(id)).filter((p): p is Paper => !!p)
  return (
    <div>
      <h3 className="font-serif text-xl leading-snug">{node.label}</h3>
      {node.description && <p className="mt-2 text-[13.5px] leading-relaxed text-dim">{node.description}</p>}
      {node.kind === 'author' && <p className="mt-1 text-xs text-faint">{related.length} papers in this map</p>}
      <div className="mt-6 atlas-caption">{node.kind === 'topic' ? 'All papers' : 'Papers'}</div>
      <PaperList papers={related.sort((a, b) => b.citationCount - a.citationCount)} onSelect={onSelect} />
    </div>
  )
}
