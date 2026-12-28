// Small d3-style forces for the Atlas graph (a force is a function of alpha with an
// initialize(nodes) hook). Written here rather than pulling in d3-force for three helpers.

export interface SimNode {
  x?: number
  y?: number
  vx?: number
  vy?: number
}

type Force<N> = ((alpha: number) => void) & { initialize: (nodes: N[]) => void }

/** Keep nodes from overlapping: pairs closer than the sum of their radii are pushed apart. */
export function collide<N extends SimNode>(radius: (n: N) => number, strength = 0.7): Force<N> {
  let nodes: N[] = []
  let radii: number[] = []
  const force = ((_alpha: number) => {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j]
        const min = radii[i] + radii[j]
        let dx = b.x! + b.vx! - (a.x! + a.vx!)
        let dy = b.y! + b.vy! - (a.y! + a.vy!)
        let d2 = dx * dx + dy * dy
        if (d2 >= min * min) continue
        if (d2 === 0) {
          dx = Math.random() - 0.5
          dy = Math.random() - 0.5
          d2 = dx * dx + dy * dy
        }
        const d = Math.sqrt(d2)
        const push = ((min - d) / d) * strength * 0.5
        dx *= push
        dy *= push
        b.vx! += dx
        b.vy! += dy
        a.vx! -= dx
        a.vy! -= dy
      }
    }
  }) as Force<N>
  force.initialize = (ns) => {
    nodes = ns
    radii = ns.map(radius)
  }
  return force
}

/** Pull each node toward a circle of the given radius around the origin (null: leave it alone). */
export function radial<N extends SimNode>(radius: (n: N) => number | null, strength = 0.35): Force<N> {
  let nodes: N[] = []
  const force = ((alpha: number) => {
    for (const n of nodes) {
      const r = radius(n)
      if (r === null) continue
      const dx = n.x! || 1e-6
      const dy = n.y! || 1e-6
      const d = Math.hypot(dx, dy)
      const k = ((r - d) * strength * alpha) / d
      n.vx! += dx * k
      n.vy! += dy * k
    }
  }) as Force<N>
  force.initialize = (ns) => {
    nodes = ns
  }
  return force
}

/** Pull nodes toward a target x and/or y (null: no pull on that axis). */
export function toward<N extends SimNode>(target: (n: N) => { x: number | null; y: number | null }, strength = 0.3): Force<N> {
  let nodes: N[] = []
  const force = ((alpha: number) => {
    for (const n of nodes) {
      const t = target(n)
      if (t.x !== null) n.vx! += (t.x - n.x!) * strength * alpha
      if (t.y !== null) n.vy! += (t.y - n.y!) * strength * alpha
    }
  }) as Force<N>
  force.initialize = (ns) => {
    nodes = ns
  }
  return force
}
