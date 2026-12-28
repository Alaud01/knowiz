// Brings the hero print to life. A shader bends the same artwork the CSS shows, so the sea
// swells and the hair sways while the face stays still. The pointer stirs both, and in the
// empty sky it joins up stars. Without WebGL 2, or with reduced motion, the print stays put.
import maskUrl from '../assets/hero-mask.svg?url'

// Everything is measured in the artwork's own space, whatever size it is shown at.
const W = 1600
const H = 666
const hero = document.querySelector('.hero')
const toggle = hero.querySelector('.motion')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

const vertex = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1);
}`
const fragment = `#version 300 es
precision highp float;
uniform sampler2D art, mask, stir;
uniform vec4 view; // Scale, then offset, from canvas pixels to artwork space.
uniform float height, time, amount;
uniform vec3 pointer; // Position, then strength.
out vec4 color;
const vec2 size = vec2(${W}, ${H});
const vec2 stars[5] = vec2[](vec2(1377, 110), vec2(1567, 41), vec2(1453, 272), vec2(1370, 358), vec2(1300, 401));

void main() {
  vec2 p = vec2(gl_FragCoord.x, height - gl_FragCoord.y) * view.xy + view.zw;
  vec3 part = texture(mask, p / size).rgb;

  // Water moves in circles, more so towards the viewer.
  float swell = p.x * .017 + p.y * .021 - time * 1.05;
  float chop = p.x * .041 - p.y * .03 - time * 1.6;
  vec2 sea = vec2(cos(swell), .85 * sin(swell)) * mix(3.5, 7., smoothstep(560., 666., p.y))
    + vec2(cos(chop), sin(chop)) * 1.3;
  float strand = p.x * .013 + p.y * .012 + time * .85;
  vec2 hair = vec2(.35, 1) * (3.6 * sin(strand) + 1.4 * sin(strand * 2.3 + 1.7));

  vec2 bend = mix(hair * part.g, sea, part.r) + texture(stir, p / size).xy;
  // Settle towards the edges, where there is no more artwork to pull in.
  bend *= smoothstep(0., 60., min(p, size - p));
  vec2 q = p - bend * amount;
  color = vec4(texture(art, q / size).rgb, 1);

  for (int i = 0; i < 5; i++) {
    vec2 away = abs(q - stars[i]);
    float near = pointer.z * (1. - smoothstep(20., 190., distance(pointer.xy, stars[i])));
    float glint = pow(.5 + .5 * sin(time * (.7 + .13 * float(i)) + float(i) * 2.1), 4.);
    float shape = exp(-away.x * away.y * .16 - (away.x + away.y) * .075) + .35 * exp(-dot(away, away) * .003);
    color.rgb += vec3(1, .78, .42) * shape * (glint * .55 + near * .9) * amount;
  }
}`

async function loadImage(src) {
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}

function createProgram(gl) {
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
  return program
}

// A springy sheet over the artwork. The pointer drags it, then it ripples and settles.
function createStir(moves) {
  const columns = 120
  const rows = 50
  const cell = W / columns
  const offset = new Float32Array(columns * rows * 2)
  const speed = new Float32Array(columns * rows * 2)
  const bend = new Float32Array(columns * rows * 2)
  // How freely each cell bends. It tapers off over a distance several times the largest
  // pull, because a sharper change folds the artwork over itself beside the face.
  const taper = 110
  const reach = Math.ceil(taper / cell)
  const free = Uint8Array.from({ length: columns * rows }, (_, i) =>
    moves(((i % columns) + 0.5) * cell, (Math.floor(i / columns) + 0.5) * (H / rows)) ? 1 : 0,
  )
  const loose = new Float32Array(columns * rows)
  for (let y = 0, i = 0; y < rows; y++)
    for (let x = 0; x < columns; x++, i++) {
      if (!free[i]) continue
      let least = taper * taper
      for (let v = Math.max(0, y - reach); v <= Math.min(rows - 1, y + reach); v++)
        for (let u = Math.max(0, x - reach); u <= Math.min(columns - 1, x + reach); u++)
          if (!free[v * columns + u]) least = Math.min(least, ((u - x) * cell) ** 2 + ((v - y) * (H / rows)) ** 2)
      const far = Math.sqrt(least) / taper
      loose[i] = far * far * (3 - 2 * far)
    }
  return {
    columns,
    rows,
    bend,
    /** Drag along the line the pointer just travelled. */
    push(from, to) {
      const dx = to.x - from.x
      const dy = to.y - from.y
      const length = Math.hypot(dx, dy)
      if (!length) return
      const force = (0.05 * Math.min(length, 45)) / length
      for (let y = 0, i = 0; y < rows; y++)
        for (let x = 0; x < columns; x++, i += 2) {
          const px = (x + 0.5) * cell - from.x
          const py = (y + 0.5) * (H / rows) - from.y
          const along = Math.min(1, Math.max(0, (px * dx + py * dy) / (length * length)))
          const far = (px - dx * along) ** 2 + (py - dy * along) ** 2
          if (far > 22000) continue
          const pull = Math.exp(-far / 3600) * force
          speed[i] += dx * pull
          speed[i + 1] += dy * pull
        }
    },
    step() {
      const stride = columns * 2
      // The outermost cells stay at rest and hold the sheet in place.
      for (let y = 1; y < rows - 1; y++)
        for (let i = y * stride + 2; i < (y + 1) * stride - 2; i++) {
          const at = offset[i]
          const around = offset[i - 2] + offset[i + 2] + offset[i - stride] + offset[i + stride] - 4 * at
          speed[i] = (speed[i] + around * 0.14 - at * 0.012) * 0.955
        }
      for (let i = 0; i < offset.length; i++) {
        offset[i] = Math.max(-15, Math.min(15, offset[i] + speed[i]))
        bend[i] = offset[i] * loose[i >> 1]
      }
    },
  }
}

// Stars that only come out around the pointer, joined like the papers in Atlas.
function createSky(canvas, isSky) {
  const context = canvas.getContext('2d')
  let nodes = []
  let links = []
  let color = ''
  return {
    layout(width, height, ratio, copy) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      context.scale(ratio, ratio)
      color = getComputedStyle(hero).getPropertyValue('--spark')
      nodes = []
      links = []
      const gap = Math.min(120, Math.max(76, width / 15))
      // A fixed sequence, so resizing doesn't reshuffle the sky.
      let seed = 7
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
      for (let y = gap / 2; y < height; y += gap)
        for (let x = gap / 2; x < width; x += gap) {
          const node = {
            x: x + (random() - 0.5) * gap * 0.85,
            y: y + (random() - 0.5) * gap * 0.85,
            size: 1.6 + random() ** 2 * 2.2,
            light: 0,
          }
          const behindCopy =
            node.x > copy.left - 16 && node.x < copy.right + 16 && node.y > copy.top - 16 && node.y < copy.bottom + 16
          node.most = isSky(node.x, node.y) * (behindCopy ? 0.3 : 1)
          if (node.most > 0.05) nodes.push(node)
        }
      const seen = new Set()
      nodes.forEach((node, i) => {
        nodes
          .map((other, j) => ({ j, far: Math.hypot(other.x - node.x, other.y - node.y) }))
          .filter(({ j, far }) => j !== i && far < gap * 1.6)
          .sort((a, b) => a.far - b.far)
          .slice(0, 2)
          .forEach(({ j }) => {
            const key = Math.min(i, j) + ':' + Math.max(i, j)
            if (!seen.has(key)) links.push([node, nodes[j]])
            seen.add(key)
          })
      })
    },
    draw(pointer, seconds) {
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.strokeStyle = context.fillStyle = color
      for (const node of nodes) {
        const far = Math.hypot(node.x - pointer.x, node.y - pointer.y)
        const goal = pointer.inside ? node.most * Math.min(1, Math.max(0, 1.5 - far / 190)) : 0
        // Quick to light and slow to fade, so a path lingers behind the pointer.
        node.light += (goal - node.light) * (1 - Math.exp(-seconds * (goal > node.light ? 12 : 1)))
      }
      context.lineWidth = 1.25
      for (const [a, b] of links) {
        const light = Math.min(a.light, b.light)
        if (light < 0.02) continue
        context.globalAlpha = light * 0.75
        context.beginPath()
        context.moveTo(a.x, a.y)
        context.lineTo(b.x, b.y)
        context.stroke()
      }
      for (const { x, y, size, light } of nodes) {
        if (light < 0.02) continue
        context.globalAlpha = light
        context.beginPath()
        if (size > 2) {
          // The four-pointed star from the print.
          const r = size * 3.2 * (0.6 + 0.4 * light)
          context.moveTo(x, y - r)
          context.quadraticCurveTo(x, y, x + r * 0.7, y)
          context.quadraticCurveTo(x, y, x, y + r)
          context.quadraticCurveTo(x, y, x - r * 0.7, y)
          context.quadraticCurveTo(x, y, x, y - r)
        }
        context.arc(x, y, size * 0.8, 0, Math.PI * 2)
        context.fill()
      }
    },
  }
}

async function start() {
  const print = document.createElement('canvas')
  const gl = print.getContext('webgl2', { alpha: false, antialias: false })
  if (!gl) return
  const program = createProgram(gl)
  gl.useProgram(program)
  const uniform = (name) => gl.getUniformLocation(program, name)
  const at = Object.fromEntries(['view', 'height', 'time', 'amount', 'pointer'].map((name) => [name, uniform(name)]))
  ;['art', 'mask', 'stir'].forEach((name, unit) => {
    gl.uniform1i(uniform(name), unit)
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  })

  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = 400
  maskCanvas.height = 167
  const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true })
  maskContext.drawImage(await loadImage(maskUrl), 0, 0, 400, 167)
  const maskPixels = maskContext.getImageData(0, 0, 400, 167)
  gl.activeTexture(gl.TEXTURE1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskPixels)

  const maskAt = (x, y, channel) => {
    const column = Math.min(399, Math.max(0, Math.floor((x / W) * 400)))
    const row = Math.min(166, Math.max(0, Math.floor((y / H) * 167)))
    return maskPixels.data[(row * 400 + column) * 4 + channel] / 255
  }

  const stir = createStir((x, y) => maskAt(x, y, 0) + maskAt(x, y, 1) > 0.8)
  const stars = document.createElement('canvas')
  // Artwork position under a point in the hero.
  gl.activeTexture(gl.TEXTURE2)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, stir.columns, stir.rows)

  let view = { scale: 1, x: 0, y: 0, top: 0 }
  const toArt = (x, y) => ({ x: x * view.scale + view.x, y: (y - view.top) * view.scale + view.y })
  const sky = createSky(stars, (x, y) => {
    const point = toArt(x, y)
    return maskAt(point.x, point.y, 2)
  })

  let wanted = ''
  /** Keep the selected print at full resolution except on small screens. True if it changed. */
  async function loadArt() {
    const url = getComputedStyle(hero, '::after').backgroundImage.match(/url\("?(.*?)"?\)/)[1]
    const shown = (W / view.scale) * Math.min(devicePixelRatio, 2)
    const small = shown <= 1024
    const next = `${url} ${small}`
    if (next === wanted) return false
    wanted = next
    try {
      // The stylesheet already downloaded it. From a blob, decoding stays off the main thread.
      const response = await fetch(url)
      if (!response.ok) throw new Error(`${response.status} for ${url}`)
      const blob = await response.blob()
      const bitmap = small
        ? await createImageBitmap(blob, {
            resizeWidth: 1024,
            resizeHeight: Math.round((1024 * H) / W),
            resizeQuality: 'high',
          })
        : await createImageBitmap(blob)
      // Skip it if the window or color scheme changed again while loading.
      if (next === wanted) {
        gl.activeTexture(gl.TEXTURE0)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
      }
      bitmap.close()
      return next === wanted
    } catch (error) {
      if (next !== wanted) return false // Already replaced by a newer request.
      wanted = '' // Try again next time.
      throw error
    }
  }

  function layout() {
    const box = hero.getBoundingClientRect()
    const style = getComputedStyle(hero, '::after')
    const width = box.width
    const height = parseFloat(style.height)
    // Bound drawing work to one 4K frame and the native width of the wide print.
    const ratio = Math.min(devicePixelRatio, 2, 3840 / width, Math.sqrt((3840 * 2160) / (width * height)))
    print.width = Math.round(width * ratio)
    print.height = Math.round(height * ratio)
    print.style.height = `${height}px`
    // The same sums as `background: <x> bottom / cover`.
    const cover = Math.max(width / W, height / H)
    view = {
      scale: 1 / cover,
      x: ((W * cover - width) * (parseFloat(style.backgroundPositionX) / 100)) / cover,
      y: (H * cover - height) / cover,
      top: box.height - height,
    }
    gl.viewport(0, 0, print.width, print.height)
    gl.uniform4f(at.view, view.scale / ratio, view.scale / ratio, view.x, view.y)
    gl.uniform1f(at.height, print.height)
    const copy = hero.querySelector('.copy').getBoundingClientRect()
    sky.layout(width, box.height, ratio, {
      left: copy.left - box.left,
      right: copy.right - box.left,
      top: copy.top - box.top,
      bottom: copy.bottom - box.top,
    })
  }

  const pointer = { x: 0, y: 0, inside: false, moved: -Infinity }
  let dragged = null // Where the sheet was last pulled from, in artwork space.
  let strength = 0
  let time = 0
  let last = 0
  let owed = 0
  let frame = 0
  let stale = false // The size or artwork may have changed since the last frame.
  let failed = false
  let visible = true
  let held = false

  // After this long without the pointer, the sheet has settled and the stars have faded.
  const lively = (now) => now - pointer.moved < 4500

  function draw(seconds, now) {
    if (lively(now)) {
      const point = toArt(pointer.x, pointer.y)
      strength += ((pointer.inside ? 1 : 0) - strength) * (1 - Math.exp(-seconds * 5))
      if (pointer.inside) {
        if (dragged) stir.push(dragged, point)
        dragged = point
      } else dragged = null
      // Step at a fixed rate, so it settles the same way on every display.
      for (owed += seconds * 60; owed >= 1; owed--) stir.step()
      gl.activeTexture(gl.TEXTURE2)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, stir.columns, stir.rows, gl.RG, gl.FLOAT, stir.bend)
      gl.uniform3f(at.pointer, point.x, point.y, strength)
      sky.draw(pointer, seconds)
    }
    gl.uniform1f(at.time, time)
    // Start from the still print and ease into motion.
    const eased = Math.min(1, time / 2.5)
    gl.uniform1f(at.amount, eased * eased * (3 - 2 * eased))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  function tick(now) {
    // The swell is slow enough for 30 frames a second. Following the pointer gets 60.
    const due = 1000 / (lively(now) ? 60 : 30) - 3
    if (!stale && now - last < due) {
      frame = requestAnimationFrame(tick)
      return
    }
    const seconds = held ? 0 : Math.min(0.05, (now - last) / 1000)
    last = now
    time += seconds
    if (stale) {
      stale = false
      layout()
      loadArt().then(
        (changed) => {
          if (changed || failed) {
            failed = false
            update()
          }
        },
        () => {
          failed = true
          update()
        },
      )
    }
    draw(seconds, now)
    if (!held) frame = requestAnimationFrame(tick)
  }
  /** Work out what should be on screen, and run only while it needs to move. */
  function update() {
    cancelAnimationFrame(frame)
    const off = reduced.matches || gl.isContextLost()
    print.hidden = stars.hidden = off || failed
    toggle.hidden = off || failed
    toggle.classList.toggle('held', held)
    toggle.setAttribute('aria-label', held ? 'Play background motion' : 'Pause background motion')
    if (off || !visible || (failed && !stale)) return
    last = performance.now()
    // While paused this draws once, so the picture still fits after a resize.
    frame = requestAnimationFrame(tick)
  }
  function refresh() {
    stale = true
    update()
  }

  layout()
  await loadArt()
  hero.prepend(print, stars)
  update()

  addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' || !visible || held || reduced.matches) return
    const box = hero.getBoundingClientRect()
    const inside = event.clientY >= box.top && event.clientY <= box.bottom
    if (inside || pointer.inside) pointer.moved = performance.now()
    pointer.x = event.clientX - box.left
    pointer.y = event.clientY - box.top
    pointer.inside = inside
  })
  document.documentElement.addEventListener('pointerleave', () => {
    if (pointer.inside) pointer.moved = performance.now()
    pointer.inside = false
  })
  toggle.addEventListener('click', () => {
    held = !held
    update()
  })
  reduced.addEventListener('change', refresh)
  // Without a context, fall back to the still print underneath.
  print.addEventListener('webglcontextlost', update)
  // The window event also covers moving to a display with a different density.
  addEventListener('resize', refresh)
  // The first call also catches anything that changed while the artwork was loading.
  new ResizeObserver(refresh).observe(hero)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refresh)
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting === visible) return
    visible = entry.isIntersecting
    if (!visible) pointer.inside = false
    pointer.moved = performance.now()
    update()
  }).observe(hero)
}

// Leave the network and first paint to the page itself, and wait until the hero is on screen.
function begin() {
  if (reduced.matches) {
    reduced.addEventListener('change', begin, { once: true })
    return
  }
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return
    observer.disconnect()
    start().catch((error) => console.warn('The hero stays still.', error))
  })
  observer.observe(hero)
}
if (document.readyState === 'complete') begin()
else addEventListener('load', begin, { once: true })
