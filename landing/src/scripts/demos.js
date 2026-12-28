// Each demo is a list of moments. Reaching one adds the class s1, s2… and CSS does the
// moving, so any point can be shown by time alone. `to` moves the pointer to a data-at
// element, `tap` presses it and `type` types into the data-type element until that time.
const scripts = {
  atlas: {
    chapters: [0, 2800, 6600],
    end: 11500,
    steps: [
      { at: 150 },
      { at: 2800, to: 'thread' },
      { at: 3800, to: 'thread', tap: true },
      { at: 6600, to: 'paper:7' },
      { at: 7600, to: 'paper:7', tap: true },
      { at: 8300 },
    ],
  },
  brief: {
    chapters: [0, 3000, 5400],
    end: 9800,
    steps: [
      { at: 150 },
      { at: 3000 },
      { at: 4200, to: 'cite' },
      { at: 5400, to: 'cite', tap: true },
      { at: 6200 },
      { at: 7000 },
    ],
  },
  matrix: {
    chapters: [0, 2600, 5600],
    end: 11500,
    steps: [
      { at: 150 },
      { at: 2600, to: 'filter' },
      { at: 3600, to: 'filter', tap: true },
      { at: 5600, to: 'add' },
      { at: 6600, to: 'add', tap: true, type: 8000 },
      { at: 8300 },
    ],
  },
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

for (const demo of document.querySelectorAll('[data-demo]')) {
  const { chapters, end, steps } = scripts[demo.dataset.demo]
  const screen = demo.querySelector('.screen')
  const cursor = demo.querySelector('.cursor')
  const buttons = [...demo.querySelectorAll('[data-chapter]')]
  const toggle = demo.querySelector('[data-toggle]')
  const typed = demo.querySelector('[data-type]')
  let time = end
  let playing = false
  let held = false // Paused by the viewer, so scrolling must not restart it.
  let last = 0
  let frame = 0

  function show() {
    steps.forEach((step, i) => demo.classList.toggle(`s${i + 1}`, time >= step.at))
    const step = steps.findLast((s) => time >= s.at)
    const target = step?.to && playing && demo.querySelector(`[data-at="${step.to}"]`)
    cursor.classList.toggle('on', Boolean(target))
    if (target) {
      // Aim once per step. The target may start moving when it is pressed.
      if (cursor.dataset.to !== step.to) {
        const box = target.getBoundingClientRect()
        const frameBox = screen.getBoundingClientRect()
        cursor.style.left = `${box.left + Math.min(box.width / 2, 60) - frameBox.left}px`
        cursor.style.top = `${box.top + box.height / 2 - frameBox.top}px`
        cursor.dataset.to = step.to
      }
    } else delete cursor.dataset.to
    cursor.classList.toggle('tap', Boolean(target && step.tap && time < step.at + 350))
    const typing = steps.find((s) => s.type)
    if (typed && typing) {
      const text = typed.dataset.type
      const part = Math.min(1, Math.max(0, (time - typing.at) / (typing.type - typing.at)))
      typed.textContent = text.slice(0, Math.round(part * text.length))
    }
    buttons.forEach((button, i) => {
      const from = chapters[i]
      const to = chapters[i + 1] ?? end
      button.style.setProperty('--played', `${Math.min(1, Math.max(0, (time - from) / (to - from))) * 100}%`)
      if (time >= from && (time < to || i === chapters.length - 1)) button.setAttribute('aria-current', 'step')
      else button.removeAttribute('aria-current')
    })
    demo.classList.toggle('playing', playing)
    const verb = playing ? 'Pause' : time >= end ? 'Replay' : 'Play'
    toggle.setAttribute('aria-label', `${verb} the ${demo.dataset.demo} demo`)
  }
  function tick(now) {
    time = Math.min(end, time + Math.min(100, now - last))
    last = now
    if (time >= end) playing = false
    show()
    if (playing) frame = requestAnimationFrame(tick)
  }
  function seek(to) {
    // Jump without playing the transitions backwards.
    demo.classList.add('cut')
    time = to
    show()
    void demo.offsetWidth
    demo.classList.remove('cut')
  }
  function play() {
    cancelAnimationFrame(frame)
    if (time >= end) seek(0)
    playing = true
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  function pause() {
    cancelAnimationFrame(frame)
    playing = false
    show()
  }

  demo.querySelector('.controls').hidden = false
  toggle.addEventListener('click', () => {
    held = playing
    if (playing) pause()
    else play()
  })
  buttons.forEach((button, i) =>
    button.addEventListener('click', () => {
      held = false
      seek(chapters[i])
      play()
    }),
  )
  if (reduced.matches) show()
  else seek(0)

  new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) {
        pause()
        // Ready to run again on the next visit.
        if (!reduced.matches && !held) seek(0)
      } else if (entry.intersectionRatio >= 0.5 && !playing && !held && !reduced.matches && time < end) play()
    },
    { threshold: [0, 0.5] },
  ).observe(demo.querySelector('.stage'))
}
