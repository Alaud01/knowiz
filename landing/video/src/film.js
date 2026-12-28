// Knowiz tour. Every frame is a pure function of time: seek(t) for t in [0, 24).
// Chapters: Ask 0s, Atlas 6s, Brief 12s, Matrix 18s. All screens are captures of the real app.
const NAVY = '#121531', TOPIC = '#1b1d43', CREAM = '#f3f0eb', ORANGE = '#e4551f'
const U = 1.5 // layout px per app px (captures hold 3 device px per app px)
const stage = document.getElementById('stage')
const { sin, cos, PI, min, max, hypot, exp } = Math

// ---------- time ----------
const clamp = (x) => min(1, max(0, x))
const lerp = (a, b, k) => a + (b - a) * k
const out = (k) => 1 - (1 - k) ** 4
const io = (k) => (k < 0.5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2)
const back = (k) => 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2
const seg = (t, a, b, e = io) => e(clamp((t - a) / (b - a)))
// Camera paths: linear between keys, then smoothed by a Gaussian so moves never stop dead.
const path = (keys, soft = 0.3) => {
  const at = (t) => {
    if (t <= keys[0][0]) return keys[0]
    for (let i = 1; i < keys.length; i++)
      if (t < keys[i][0]) {
        const k = (t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0])
        return keys[i].map((v, j) => lerp(keys[i - 1][j], v, k))
      }
    return keys[keys.length - 1]
  }
  return (t) => {
    const sum = keys[0].map(() => 0)
    let total = 0
    for (let i = -12; i <= 12; i++) {
      const w = exp(-((i / 5) ** 2) / 2)
      at(t + (i / 12) * soft * 2).forEach((v, j) => (sum[j] += v * w))
      total += w
    }
    return sum.map((v) => v / total)
  }
}

// ---------- elements ----------
const el = (parent, cls = 'abs', css = {}, html = '') => {
  const e = document.createElement('div')
  e.className = cls
  Object.assign(e.style, css)
  e.innerHTML = html
  parent.append(e)
  return e
}
const box = (x, y, w, h) => ({ left: x * U + 'px', top: y * U + 'px', width: w * U + 'px', height: h * U + 'px' })
// A piece of a real capture, placed where it sits in the app.
const crop = (parent, name, x, y, w, h, css = {}) =>
  el(parent, 'crop', {
    ...box(x, y, w, h),
    backgroundImage: `url(screens/${name}.png)`,
    backgroundSize: 1280 * U + 'px auto',
    backgroundPosition: `${-x * U}px ${-y * U}px`,
    ...css
  })
const headline = (parent, lines, css) => {
  const e = el(parent, 'h', css)
  e.innerHTML = lines
    .map((l) => `<span class="line">${l.split(' ').map((w) => `<span class="w">${[...w].map((c) => `<span class="c">${c}</span>`).join('')}</span>`).join(' ')}</span>`)
    .join('')
  e.chars = [...e.querySelectorAll('.c')]
  return e
}
// Letters rise into place, then leave upward.
const type = (h, t, inAt, outAt = 99, step = 0.022, dur = 0.75) => {
  const last = inAt + h.chars.length * step + dur
  h.style.visibility = t < inAt || t > outAt + 0.75 + h.chars.length * 0.008 ? 'hidden' : 'visible'
  h.chars.forEach((c, i) => {
    const a = seg(t, inAt + i * step, inAt + i * step + dur, out)
    const b = seg(t, outAt + i * 0.008, outAt + i * 0.008 + 0.5, (k) => k ** 3)
    c.style.transform = t > last && t < outAt ? 'none' : `translateY(${(1 - a) * 125 - b * 125}%) rotate(${(1 - a) * 7}deg)`
  })
}
// Put app point (fx, fy) at stage point (sx, sy), `z` stage px per app px.
const camera = (win, [, fx, fy, z, sx, sy, rx, ry, rz = 0, depth = 0]) =>
  (win.style.transform = `translate3d(${sx}px,${sy}px,${depth}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${z / U}) translate(${-fx * U}px,${-fy * U}px)`)
const show = (e, on) => (e.style.display = on ? '' : 'none')
// Where an app point currently lands on the stage, after perspective.
const probe = (win) => el(win, 'abs', { width: '0', height: '0' })
const project = (p, x, y) => {
  p.style.left = x * U + 'px'
  p.style.top = y * U + 'px'
  const r = p.getBoundingClientRect()
  return [r.left, r.top]
}
const hole = (e, x, y, r) => (e.style.clipPath = `circle(${max(0, r)}px at ${x}px ${y}px)`)

let film
async function build() {
  const geo = await (await fetch('screens/geometry.json')).json()

  // ===== backdrop art: used by the opening and the close, so the loop is seamless =====
  const art = el(stage, 'fill', { background: '#030718' })
  const paint = el(art, 'abs', {
    width: '2700px', height: '1125px', left: '-330px', top: '-22px',
    background: 'url(../../src/assets/dream-dark.avif) 0 0/100% 100%', transformOrigin: '68% 45%'
  })
  const sky = document.createElement('canvas')
  sky.width = 1920
  sky.height = 1080
  sky.style.cssText = 'position:absolute;inset:0'
  art.append(sky)
  const motes = Array.from({ length: 70 }, (_, i) => {
    const r = (n) => { const v = sin(i * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v) }
    return { x: r(1) * 1920, y: r(2) * 1080, s: 0.8 + r(3) * 2.2, p: r(4) * 2 * PI, n: 1 + Math.floor(r(5) * 3), warm: r(6) > 0.45 }
  })

  // ===== 1. Ask =====
  const ask = el(stage, 'fill')
  const h1 = headline(ask, ['Why do', 'we dream?'], { left: '128px', top: '318px', color: CREAM, fontSize: '172px' })
  const askWorld = el(ask, 'world')
  const home = el(askWorld, 'win shadow', { width: 1280 * U + 'px', height: 720 * U + 'px' })
  crop(home, 'home', 0, 0, 1280, 720, { borderRadius: '21px' })
  const typed = crop(home, 'home-typed', 0, 0, 1280, 720, { borderRadius: '21px' })
  const cover = el(home, 'abs', { background: '#f9f7f4' })
  const caret = el(home, 'abs', { ...box(261, 211, 1.6, 20), background: ORANGE })
  const press = crop(home, 'home-typed', 984, 263, 45, 45, { borderRadius: 10 * U + 'px' })
  const homeProbe = probe(home)
  const question = 'Why do we dream?'
  const ctx = document.createElement('canvas').getContext('2d')
  ctx.font = '500 16px Inter'
  const advance = [...question].map((_, i) => (ctx.measureText(question.slice(0, i + 1)).width / ctx.measureText(question).width) * 147)

  // ===== 2. Atlas =====
  const atlas = el(stage, 'fill', { background: CREAM })
  const atlasWorld = el(atlas, 'world')
  const map = el(atlasWorld, 'win', { width: 1280 * U + 'px', height: 720 * U + 'px' })
  const graph = el(map, 'abs', box(0, 0, 1280, 720))
  const N = geo.atlas.arcs // topic, papers 0-2, concept, methods 0-2, authors 0-2
  const born = [6.9, 7.7, 7.57, 7.44, 7.15, 8.15, 8.03, 7.91, 8.62, 8.5, 8.38]
  const links = [[0, 4], [4, 1], [4, 2], [4, 3], [1, 5], [2, 6], [3, 7], [1, 8], [2, 9], [3, 10]]
  graph.innerHTML = `<svg width="${1280 * U}" height="${720 * U}" viewBox="0 0 1280 720"><defs><mask id="grow" maskUnits="userSpaceOnUse" x="0" y="0" width="1280" height="720">
    ${links.map(([a, b]) => `<line class="edge" x1="${N[a].x}" y1="${N[a].y}" x2="${N[b].x}" y2="${N[b].y}" stroke="#fff" stroke-width="4" pathLength="1" stroke-dasharray="1 1"/>`).join('')}
    ${N.map((n) => `<g class="unborn"><circle cx="${n.x}" cy="${n.y}" r="${n.r + 2}"/><rect x="${n.x - 60}" y="${n.y + n.r}" width="120" height="19"/></g>`).join('')}
    ${N.map((n) => `<circle class="node" cx="${n.x}" cy="${n.y}" r="0" fill="#fff"/><rect class="label" x="${n.x - 85}" y="${n.y + n.r}" width="170" height="${n === N[0] ? 28 : 19}" fill="#fff" opacity="0"/>`).join('')}
    </mask></defs>
    ${links.map(() => `<line class="trace" stroke="${ORANGE}" stroke-width="2.2" stroke-linecap="round"/>`).join('')}
    <image href="screens/atlas.png" width="1280" height="720" mask="url(#grow)"/>
    ${N.map((n) => `<circle class="ring" cx="${n.x}" cy="${n.y}" fill="none" stroke="${ORANGE}"/>`).join('')}</svg>`
  const q = (s) => [...graph.querySelectorAll(s)]
  const [edges, nodes, labels, traces, rings, unborn] = ['.edge', '.node', '.label', '.trace', '.ring', '.unborn'].map(q)
  const picked = crop(map, 'atlas-paper', 253, 48, 680, 604)
  const chrome = [
    [crop(map, 'atlas', 0, 48, 254, 672), -1, 0],
    [crop(map, 'atlas', 933, 48, 347, 672), 1, 0],
    [crop(map, 'atlas', 0, 0, 1280, 48), 0, -1],
    [crop(map, 'atlas-empty', 254, 645, 626, 75), 0, 1],
    [crop(map, 'atlas-empty', 880, 535, 53, 180), 0, 1]
  ]
  const detail = crop(map, 'atlas-paper', 933, 48, 347, 672)
  const mapProbe = probe(map)
  const counts = [['3 papers', '#3b3b5e', 7.42], ['3 methods', '#475788', 7.9], ['3 authors', '#7a4242', 8.37]].map(([text, color, at], i) => {
    const row = el(atlas, 'abs', { left: '130px', top: 300 + i * 160 + 'px' })
    const dot = el(row, 'abs', { left: '0', top: '45px', width: '46px', height: '46px', borderRadius: '50%', background: color })
    return { dot, at, h: headline(row, [text], { left: '82px', top: '0', fontSize: '116px', color: NAVY }) }
  })

  // The navy disc: blooms from the Ask button, then settles as the Atlas topic node.
  const disc = el(stage, 'fill', { background: TOPIC })
  const h2 = headline(disc, ['Map the field.'], { left: '0', width: '1920px', textAlign: 'center', top: '418px', color: CREAM, fontSize: '212px' })

  // ===== 3. Brief =====
  const sun = el(stage, 'fill', { background: ORANGE })
  const h3 = headline(sun, ['Read the', 'evidence.'], { left: '130px', top: '290px', color: '#fff8ee', fontSize: '224px' })
  const h3b = headline(sun, ['Go to', 'the source.'], { left: '110px', top: '350px', color: '#fff8ee', fontSize: '158px' })
  const briefWorld = el(sun, 'world')
  const brief = el(briefWorld, 'win shadow', { width: 1280 * U + 'px', height: 720 * U + 'px' })
  const view = el(brief, 'fill', { borderRadius: '21px' })
  const page = el(view, 'abs', box(0, 0, 1280, 1500))
  crop(page, 'brief', 0, 48, 1270, 1380)
  const marks = [2, 3, 4].map((i) =>
    geo.brief.p[i].map((l) => el(page, 'abs', { ...box(l.x - 3, l.y - 2, l.w - (l.w < 230 ? 17 : -3), l.h + 3), background: ORANGE, opacity: '.3', mixBlendMode: 'multiply', borderRadius: '6px', transformOrigin: '0 50%' }))
  )
  const cite = geo.brief.buttons.find((b) => b.t === '1' && b.w > 0)
  const badge = crop(page, 'brief', cite.x - 1, cite.y - 1, cite.w + 2, cite.h + 2, { borderRadius: '6px' })
  crop(view, 'brief', 0, 0, 1280, 48)
  const briefProbe = probe(page)
  const cardWorld = el(sun, 'world')
  const card = el(cardWorld, 'win shadow', { width: 400 * U + 'px', height: 480 * U + 'px', background: '#eae7e2', overflow: 'hidden' })
  el(card, 'crop', { inset: '0', backgroundImage: 'url(screens/brief-paper.png)', backgroundSize: 1280 * U + 'px auto', backgroundPosition: `${-876 * U}px ${-54 * U}px` })

  // ===== 4. Matrix =====
  const columns = el(stage, 'fill')
  const bars = Array.from({ length: 6 }, (_, i) => el(columns, 'abs', { left: i * 320 - 1 + 'px', top: '0', width: '322px', height: '1080px', background: NAVY }))
  const h4 = headline(columns, ['Compare', 'side by side.'], { left: '130px', top: '290px', color: CREAM, fontSize: '224px' })
  const tableWorld = el(columns, 'world')
  const table = el(tableWorld, 'win shadow', { width: 1280 * U + 'px', height: 720 * U + 'px', transformStyle: 'preserve-3d' })
  crop(table, 'matrix', 0, 0, 1280, 48, { borderRadius: '21px 21px 0 0' })
  crop(table, 'matrix', 253, 635, 775, 75)
  const rows = geo.matrix.tr.filter((r) => r.w).map((r) => crop(table, 'matrix', 0, r.y, 1280, r.h + 1, { background: '', backgroundColor: CREAM }))
  rows.forEach((r) => (r.style.backgroundImage = 'url(screens/matrix.png)'))
  geo.matrix.tr.filter((r) => r.w).forEach((r, i) => Object.assign(rows[i].style, { backgroundSize: 1280 * U + 'px auto', backgroundPosition: `0 ${-r.y * U}px`, backgroundRepeat: 'no-repeat' }))
  const heads = geo.matrix.th.filter((r) => r.w)
  const cells = geo.matrix.td.filter((r) => r.w)
  const band = el(table, 'abs', { background: ORANGE + '2b', border: `4px solid ${ORANGE}`, borderRadius: '12px' })
  const floor = cells[16].y + cells[16].h
  const fan = el(columns, 'world')
  const mini = ['atlas', 'brief'].map((n) => {
    const w = el(fan, 'win shadow', { width: 1280 * U + 'px', height: 720 * U + 'px' })
    crop(w, n, 0, 0, 1280, 720, { borderRadius: '21px' })
    return w
  })
  columns.append(tableWorld) // matrix stays in front of the fan
  const h5 = headline(columns, ['One question.', 'Three views.'], { left: '0', width: '1920px', textAlign: 'center', top: '66px', color: CREAM, fontSize: '118px' })
  const mark = el(stage, 'abs', { left: '128px', top: '400px', width: '760px', height: '220px', overflow: 'hidden' }, '<img src="../../../src/renderer/src/assets/knowiz-wordmark-white.svg" style="width:760px;display:block">')
  const cursor = el(stage, 'abs', {}, '<svg viewBox="0 0 24 30" width="46"><path d="M3 2v21.5l5.6-5.2 3.7 8.6 4.1-1.8-3.7-8.4h7.8z" fill="#121531" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>')
  cursor.id = 'cursor'

  // ---------- camera keys: t, focus x, focus y, zoom, stage x, stage y, rotX, rotY, rotZ, depth ----------
  const homeCam = path([
    [0, 640, 300, 0.95, 1250, 1780, 48, -26, 9, -500], [1.65, 640, 300, 0.95, 1250, 1780, 48, -26, 9, -500],
    [2.5, 520, 235, 1.62, 960, 560, 12, -13, 2.5, 0], [3.1, 400, 232, 2.35, 830, 530, 5, -7, 0.8, 0],
    [4.0, 560, 250, 2.2, 880, 540, 3, 5, -0.4, 0], [4.7, 900, 275, 2.35, 1130, 540, 2, 8, -0.6, 0], [6, 1006, 285, 3.4, 960, 540, 0, 0, 0, 0]
  ], 0.26)
  const T = N[0], P = N[1]
  const mapCam = path([
    [6, T.x, T.y, 3.4, 1130, 540, 0, 0, 0, 0], [7.2, T.x - 10, T.y - 10, 2.9, 1230, 560, 10, -12, 1.5, 0],
    [8.2, 590, 400, 2.05, 1330, 550, 9, -13, 1, 0], [9.15, 594, 395, 1.9, 1330, 540, 5, -8, 0.4, 0],
    [9.8, 640, 360, 1.46, 960, 540, 0, 0, 0, 0], [10.1, 590, 385, 1.62, 960, 545, 0, 3, 0, 0],
    [10.9, 1010, 300, 2.35, 1130, 540, 3, 8, -0.4, 0], [12.2, 1060, 290, 2.6, 1010, 540, 4, 11, -0.6, 0]
  ], 0.26)
  const briefCam = path([
    [12, 640, 0, 1.5, 1300, 1500, 38, -20, 6, -300], [12.75, 640, 0, 1.5, 1300, 1500, 38, -20, 6, -300],
    [13.5, 560, 160, 1.85, 960, 520, 13, -11, 2, 0], [14.2, 610, 250, 1.85, 960, 520, 7, -7, 1, 0],
    [15.4, 610, 300, 1.95, 960, 530, 3, 5, -0.4, 0], [15.95, 520, 310, 2.1, 930, 540, 2, 8, -0.8, 0],
    [16.65, 640, 360, 1.3, -1500, 620, 8, 34, -3, -700], [18.5, 640, 360, 1.3, -1900, 620, 8, 34, -3, -700]
  ], 0.24)
  const cardCam = path([
    [15.7, 200, 240, 1.9, 2700, 560, 0, -40, 6, 200], [16.05, 200, 240, 1.9, 2700, 560, 0, -40, 6, 200],
    [16.65, 200, 240, 1.92, 1440, 548, 3, -13, 1.6, 0], [18.4, 200, 240, 1.99, 1415, 535, 1, -4, 0.4, 0]
  ], 0.2)
  const tableCam = path([
    [18, 640, 240, 1.35, 1100, 1900, 62, 0, -14, -500], [18.75, 640, 240, 1.35, 1100, 1900, 62, 0, -14, -500],
    [19.6, 600, 250, 1.5, 960, 560, 34, -8, 5, 0], [20.2, 440, 225, 2.05, 930, 550, 10, -8, 1.5, 0],
    [21.1, 720, 225, 2.15, 1000, 550, 5, 8, -1, 0], [21.8, 640, 360, 0.78, 960, 730, 0, 0, 0, 0],
    [22.35, 640, 360, 0.82, 960, 725, 0, 0, 0, 0], [22.95, 640, 360, 0.72, 960, 1750, -30, 0, 0, 0], [24, 640, 360, 0.72, 960, 1750, -30, 0, 0, 0]
  ], 0.22)

  const pointer = (t, a, b, from, to, click) => {
    if (t < a || t > b) return false
    const k = seg(t, a, click - 0.12)
    const x = lerp(from[0], to[0], k), y = lerp(from[1], to[1], k) - sin(k * PI) * 70
    const tap = sin(clamp((t - click + 0.1) / 0.28) * PI)
    cursor.style.transform = `translate(${x - 5}px,${y - 4}px) scale(${1.25 - tap * 0.22})`
    cursor.style.opacity = min(seg(t, a, a + 0.15), 1 - seg(t, b - 0.18, b))
    return true
  }

  film = (t) => {
    t = ((t % 24) + 24) % 24
    let pointing = false

    // Art. The loop phase runs through the seam: 24s leads straight into 0s.
    const artOn = t < 5.8 || t > 21.4
    show(art, artOn)
    if (artOn) {
      const s = t > 12 ? t - 24 : t
      paint.style.transform = `translate(${-s * 9}px,${s * 2}px) scale(${1.03 + (s + 2.6) * 0.011})`
      const g = sky.getContext('2d')
      g.clearRect(0, 0, 1920, 1080)
      for (const m of motes) {
        const y = (((m.y - s * 16 * m.s) % 1080) + 1080) % 1080
        g.globalAlpha = 0.15 + 0.5 * (0.5 + 0.5 * sin(m.p + s * m.n * 1.6))
        g.fillStyle = m.warm ? '#ff9a5c' : '#dfe2f0'
        g.beginPath()
        g.arc(m.x + sin(m.p + s * 0.7) * 16, y, m.s, 0, 7)
        g.fill()
      }
    }

    // 1. Ask
    show(ask, t < 5.9)
    if (t < 5.9) {
      type(h1, t, 0.22, 1.85, 0.025, 0.7)
      h1.style.transform = `translateX(${t * -10}px)`
      const c = homeCam(t)
      camera(home, c)
      show(home, t > 1.2)
      const n = min(question.length, max(0, Math.floor((t - 2.75) / 0.072)))
      show(typed, n > 0)
      show(cover, n > 0 && n < question.length)
      const x = 261 + (n ? advance[n - 1] : 0)
      Object.assign(cover.style, box(x + 0.6, 206, 440 - x, 34))
      caret.style.left = (x + 1.5) * U + 'px'
      caret.style.opacity = t > 2.5 && t < 4.6 && (n < question.length && n > 0 ? true : (t * 2.4) % 1 < 0.6) ? 1 : 0
      show(press, n > 0)
      press.style.transform = `scale(${1 + 0.1 * seg(t, 4.2, 4.45) - 0.24 * sin(clamp((t - 4.5) / 0.3) * PI)})`
      const b = project(homeProbe, 1006.5, 285.5)
      pointing = pointer(t, 3.85, 4.95, [1500, 1120], b, 4.6)
      if (t > 4.66) hole(disc, b[0], b[1], seg(t, 4.66, 5.55, (k) => k ** 2.6) * 2300)
    }

    // 2. Atlas
    const atlasOn = t > 5.9 && t < 12.05
    show(atlas, atlasOn)
    show(disc, t > 4.66 && t < 7.7)
    disc.style.background = t < 5.5 ? '#3b3b5c' : TOPIC
    if (t > 4.66 && t < 5.9) {
      const k = seg(t, 4.9, 5.5)
      disc.style.background = `rgb(${lerp(59, 27, k)},${lerp(59, 29, k)},${lerp(92, 67, k)})`
    }
    type(h2, t, 5.15, 6.75, 0.026, 0.7)
    h2.style.transform = `scale(${1 + (t - 5) * 0.022})`
    if (atlasOn) {
      camera(map, mapCam(t))
      const c = project(mapProbe, T.x, T.y)
      const z = mapCam(t)[3]
      if (t < 7.7) hole(disc, c[0], c[1], lerp(1800, T.r * z, seg(t, 6.6, 7.4)))
      if (t > 7.5) show(disc, false)
      nodes.forEach((n, i) => {
        const k = i ? seg(t, born[i], born[i] + 0.5, back) : t > 6.9 ? 1 : 0
        n.setAttribute('r', max(0, k) * (N[i].r + 1.5))
        unborn[i].setAttribute('opacity', 1 - seg(t, born[i] + 0.1, born[i] + 0.4))
        labels[i].setAttribute('opacity', seg(t, born[i] + 0.2, born[i] + 0.5))
        const r = clamp((t - born[i] - 0.1) / 0.7)
        rings[i].setAttribute('r', N[i].r + 26 * out(r))
        rings[i].setAttribute('stroke-width', 2.4 * (1 - r))
        rings[i].setAttribute('opacity', r > 0 && r < 1 ? 1 : 0)
      })
      links.forEach(([a, b], i) => {
        const s = born[b] - 0.32
        const k = seg(t, s, s + 0.42), tail = seg(t, s + 0.14, s + 0.62)
        edges[i].setAttribute('stroke-dashoffset', 1 - k)
        const at = (v) => [lerp(N[a].x, N[b].x, v), lerp(N[a].y, N[b].y, v)]
        const [x1, y1] = at(tail), [x2, y2] = at(k)
        Object.entries({ x1, y1, x2, y2, opacity: k > 0 && tail < 1 ? 1 : 0 }).forEach(([n, v]) => traces[i].setAttribute(n, v))
      })
      counts.forEach(({ dot, at, h }) => {
        type(h, t, at, 9.1, 0.025, 0.6)
        dot.style.transform = `scale(${max(0, seg(t, at, at + 0.5, back) - seg(t, 9.1, 9.4))})`
      })
      chrome.forEach(([e, x, y], i) => {
        const k = 1 - seg(t, 9.42 + i * 0.04, 9.95 + i * 0.04, out)
        show(e, k < 1)
        e.style.transform = `translate(${x * k * 480}px,${y * k * 260}px)`
      })
      // Click a paper: the app's own selected state takes over.
      const p = project(mapProbe, P.x, P.y)
      pointing = pointer(t, 9.45, 10.55, [1130, 1000], p, 10.12) || pointing
      const k = seg(t, 10.15, 10.6)
      graph.style.opacity = 1 - seg(t, 10.15, 10.27, (v) => v)
      graph.style.transform = `translate(${k * 100 * U}px,${k * -119 * U}px)`
      show(picked, t > 10.15)
      picked.style.opacity = seg(t, 10.15, 10.27, (v) => v)
      picked.style.transform = `translate(${(1 - k) * -100 * U}px,${(1 - k) * 119 * U}px)`
      show(detail, t > 10.2)
      detail.style.opacity = seg(t, 10.2, 10.32, (v) => v)
      detail.style.transform = `translateX(${(1 - seg(t, 10.2, 10.75, out)) * 36 * U}px)`
    }

    // 3. Brief. The orange sun from the artwork rises and becomes the page.
    const sunOn = t > 11.2 && t < 18.05
    show(sun, sunOn)
    if (sunOn) {
      const k = seg(t, 11.25, 11.95)
      hole(sun, 960, lerp(1500, 540, k), lerp(380, 1300, k))
      type(h3, t, 11.52, 12.95, 0.02, 0.6)
      h3.style.transform = `translateX(${(t - 12) * -14}px)`
      camera(brief, briefCam(t))
      show(brief, t > 12.4)
      page.style.top = -seg(t, 13.6, 14.6) * 50 * U + 'px'
      marks.forEach((ls, i) => {
        const s = 14.0 + i * 0.48
        ls.forEach((m, j) => (m.style.transform = `scaleX(${seg(t, s + j * 0.34, s + 0.36 + j * 0.24)})`))
      })
      const c = project(briefProbe, cite.x + cite.w / 2, cite.y + cite.h / 2)
      const pulse = sin(clamp((t - 15.75) / 0.5) * PI)
      badge.style.transform = `scale(${1 + pulse * 0.9})`
      badge.style.boxShadow = `0 0 0 ${pulse * 4}px ${ORANGE}`
      pointing = pointer(t, 15.2, 16.3, [1300, 1000], c, 15.85) || pointing
      camera(card, cardCam(t))
      show(card, t > 15.8)
      type(h3b, t, 16.35, 17.08, 0.018, 0.55)
    }

    // 4. Matrix. Its columns wipe the frame.
    const matrixOn = t > 17.2
    show(columns, matrixOn)
    if (matrixOn) {
      const fade = seg(t, 21.35, 22.0, (v) => v)
      bars.forEach((b, i) => {
        // Once closed, one bar covers the frame so no seams show in the fade.
        show(b, t < 18.5 || i === 0)
        b.style.width = t < 18.5 ? '322px' : '1922px'
        b.style.transform = `translateY(${(1 - seg(t, 17.22 + i * 0.04, 17.66 + i * 0.04)) * (i % 2 ? 101 : -101)}%)`
        b.style.opacity = 1 - fade * 0.5 - 0.5 * seg(t, 22.5, 23.1, (v) => v)
      })
      type(h4, t, 17.5, 18.95, 0.014, 0.5)
      h4.style.transform = `translateX(${(t - 18) * -14}px)`
      camera(table, tableCam(t))
      show(table, t > 18.4 && t < 23.4)
      rows.forEach((r, i) => {
        const k = seg(t, 18.8 + i * 0.12, 19.6 + i * 0.12, out)
        r.style.transform = `translate3d(${(1 - k) * (i % 2 ? -260 : 260)}px,${(1 - k) * -120}px,${(1 - k) * (520 + i * 130)}px)`
        r.style.boxShadow = k < 0.999 ? `0 ${(1 - k) * 60}px 60px rgba(5,7,28,${(1 - k) * 0.3})` : ''
      })
      // Sweep the comparison across TL;DR, Study type and Methodology.
      const a = seg(t, 20.45, 20.8), b = seg(t, 20.95, 21.25)
      const L = lerp(lerp(heads[1].x, heads[2].x, a), heads[3].x, b), W = lerp(lerp(heads[1].w, heads[2].w, a), heads[3].w, b)
      Object.assign(band.style, box(L + 2, heads[1].y + 2, W - 4, floor - heads[1].y - 4))
      band.style.opacity = min(seg(t, 19.95, 20.2), 1 - seg(t, 21.45, 21.7))
      const f = seg(t, 21.35, 22.0, out), g = seg(t, 22.4, 22.95, (v) => v ** 3)
      mini.forEach((w, i) => {
        const d = i ? 1 : -1
        show(w, t > 21.35 && t < 23.4)
        camera(w, [0, 640, 360, 0.72, 960 + d * lerp(1500, 540, f), 760 + g * 1050, 0, d * -24, d * 3, -180])
      })
      type(h5, t, 21.4, 22.45, 0.014, 0.55)
    }

    // Close on the wordmark. It is still there at 0s, and wipes away for the question, so the film loops.
    const m = t < 1 ? 1 : seg(t, 22.85, 23.4, out), gone = t < 1 ? seg(t, 0.08, 0.42) : 0
    show(mark, t > 22.85 || t < 0.42)
    mark.style.clipPath = `inset(0 ${(1 - m) * 100}% 0 ${gone * 100}%)`
    mark.style.transform = `translateX(${(1 - m) * -50}px)`

    show(cursor, pointing)
  }
}

window.ready = (async () => {
  await Promise.all([document.fonts.load('400 100px Libre'), document.fonts.load('500 16px Inter')])
  await build()
  // Decode every capture up front so no frame is recorded with a missing image.
  const urls = ['home', 'home-typed', 'atlas', 'atlas-empty', 'atlas-paper', 'brief', 'brief-paper', 'matrix'].map((n) => `screens/${n}.png`)
  window.keep = await Promise.all([...urls, '../../src/assets/dream-dark.avif'].map(async (u) => { const i = new Image(); i.src = u; await i.decode(); return i }))
  film(0)
})()
window.seek = (t) => {
  film(t)
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))
}
// Open index.html#play in Electron or a local server to preview in real time.
if (location.hash === '#play') window.ready.then(() => { const s = performance.now(); const tick = () => { film((performance.now() - s) / 1000); requestAnimationFrame(tick) }; tick() })
