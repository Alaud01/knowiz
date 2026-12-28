import csv from '../../public/examples/urban-heat/matrix.csv?raw'
import { parse } from './matrix'

// The home page demos replay the published urban heat example, so their papers,
// summaries and connections come from the Matrix file Knowiz exported.
const [head, ...body] = parse(csv)
const list = (value: string) => (value === '—' ? [] : value.split(' · '))

export const papers = body.map((row, i) => {
  const get = (name: string) => {
    const at = head!.indexOf(name)
    if (at < 0) throw new Error(`The example Matrix has no “${name}” column`)
    return row[at] ?? ''
  }
  const authors = get('Authors').replace(/ et al\.$/, '').split(', ')
  return {
    /** The number used in Brief citations. */
    id: i + 1,
    title: get('Title'),
    authors,
    byline: authors.length > 1 ? `${authors[0]} et al.` : authors[0]!,
    short: `${authors[0]!.split(' ').at(-1)} ${get('Year')}`,
    year: get('Year'),
    citations: Number(get('Citations')).toLocaleString('en-US'),
    venue: get('Venue'),
    tldr: get('TL;DR'),
    type: get('Study type'),
    methods: list(get('Methodology')),
    models: list(get('Algorithms / models')),
    data: list(get('Data')),
  }
})
export type Paper = (typeof papers)[number]
export const paper = (id: number) => papers[id - 1]!

interface Node {
  key: string
  kind: 'topic' | 'paper' | 'author' | 'method' | 'algorithm' | 'dataset'
  label: string
  x: number
  y: number
}

/** A small force layout, run at build time. It has no randomness, so every build matches. */
export function graph(width: number, height: number) {
  const nodes = new Map<string, Node>()
  const edges: [string, string][] = []
  const add = (kind: Node['kind'], label: string, id = label) => {
    const key = `${kind}:${id}`
    if (!nodes.has(key)) {
      const i = nodes.size
      nodes.set(key, { key, kind, label, x: Math.cos(i * 2.4) * 22 * Math.sqrt(i), y: Math.sin(i * 2.4) * 22 * Math.sqrt(i) })
    }
    return key
  }
  const topic = add('topic', 'How can cities reduce urban heat islands?')
  for (const p of papers) edges.push([topic, add('paper', p.short, String(p.id))])
  for (const p of papers) {
    const from = `paper:${p.id}`
    for (const name of p.methods.slice(0, 2)) edges.push([from, add('method', name)])
    for (const name of p.models.slice(0, 1)) edges.push([from, add('algorithm', name)])
    for (const name of p.data.slice(0, 1)) edges.push([from, add('dataset', name)])
    // Like Atlas, only show authors who connect papers.
    for (const name of p.authors) if (papers.filter((q) => q.authors.includes(name)).length > 1) edges.push([from, add('author', name)])
  }

  const all = [...nodes.values()]
  for (let step = 0; step < 500; step++) {
    const heat = 1 - step / 500
    const push = new Map(all.map((n) => [n, { x: -n.x * 0.012, y: -n.y * 0.012 }]))
    for (const a of all)
      for (const b of all) {
        if (a === b) continue
        const dx = a.x - b.x
        const dy = a.y - b.y
        const d2 = Math.max(dx * dx + dy * dy, 20)
        push.get(a)!.x += (dx / d2) * 34
        push.get(a)!.y += (dy / d2) * 34
      }
    for (const [from, to] of edges) {
      const a = nodes.get(from)!
      const b = nodes.get(to)!
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1
      const pull = from === topic ? (d - 130) * 0.03 : (d - 38) * 0.14
      const x = ((b.x - a.x) / d) * pull
      const y = ((b.y - a.y) / d) * pull
      push.get(a)!.x += x
      push.get(a)!.y += y
      push.get(b)!.x -= x
      push.get(b)!.y -= y
    }
    for (const n of all) {
      if (n.key === topic) continue
      const { x, y } = push.get(n)!
      const limit = Math.min(1, (14 * heat) / (Math.hypot(x, y) || 1))
      n.x += x * limit
      n.y += y * limit
    }
  }
  // Fit the frame, leaving room for labels.
  const pad = 44
  const reach = (axis: 'x' | 'y') => Math.max(...all.map((n) => Math.abs(n[axis] - nodes.get(topic)![axis])))
  const [sx, sy] = [(width / 2 - pad) / reach('x'), (height / 2 - pad) / reach('y')]
  const origin = { ...nodes.get(topic)! }
  for (const n of all) {
    n.x = Math.round(width / 2 + (n.x - origin.x) * sx)
    n.y = Math.round(height / 2 + (n.y - origin.y) * sy)
  }
  return { nodes: all, edges: edges.map(([a, b]) => [nodes.get(a)!, nodes.get(b)!] as const) }
}
