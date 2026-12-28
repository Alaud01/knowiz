// Text arrives as it is scrolled to, once. This runs inline before the first paint and only hides
// what it is about to animate, so the page is complete without JavaScript or with reduced motion.
;(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return

  // The effect for each kind of text. An element takes the first line that matches it. See .rv in site.css.
  const effects = [
    ['main h1, .wrap > h2, #follow h2, #faq h2, #install h2, .shots h2, .gallery h2, .builds h2, .docs .prose h2, .prose > h2', 'words'],
    ['.eyebrow, .view .ask, .chapters a, .meta, .lede, #tour > p:not(.sr-only)', 'ink'],
    // Each view's text comes in from its own side of the page.
    ['.view:nth-of-type(odd) > div:first-child > :is(h3, p)', 'left'],
    ['.view:nth-of-type(even) > div:first-child > :is(h3, p)', 'right'],
    ['.cards > article', 'deal'],
    ['.home li, .actions > .btn', 'pop'],
    ['.home', 'lens'],
    ['#faq details', 'right'],
    ['.open > h3, .open > p, .open li', 'left'],
    ['.shots picture, .gallery picture', 'lens'],
    ['.prose h3', 'left'],
    ['.prose li', 'left'],
    ['.terminal, .table', 'lens'],
    ['.hero .copy > p, .steps > li, .away > li, .more, .note, #follow p, #follow .btn, #install p, #install .btn, .page > p, .shots p, .builds > div, .prose > *, .turn > a', 'rise'],
    ['footer > *', 'rise'],
  ]
  const nested = '.home' // Its contents have effects of their own.
  const chosen = new Map()
  for (const [selector, effect] of effects)
    for (const el of document.querySelectorAll(selector)) if (!chosen.has(el)) chosen.set(el, effect)
  for (const el of chosen.keys()) {
    const parent = el.parentElement.closest('.rv')
    if (el.closest('.demo') || el.querySelector('.rv') || (parent && !parent.matches(nested))) {
      if (!el.matches(nested)) chosen.delete(el)
    }
    if (chosen.has(el)) el.classList.add('rv', 'rv-' + chosen.get(el))
  }

  /** Wraps each word so it can move alone, and returns a function that puts the text back. */
  function split(el) {
    const undo = []
    let n = 0
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const texts = []
    while (walker.nextNode()) texts.push(walker.currentNode)
    for (const text of texts) {
      const parts = text.data.split(/(\s+)/).filter(Boolean).map((part) => {
        if (!part.trim()) return document.createTextNode(part)
        const word = document.createElement('span')
        word.className = 'word'
        word.textContent = part
        word.style.setProperty('--n', Math.min(n++, 14))
        return word
      })
      if (!parts.length) continue
      text.replaceWith(...parts)
      undo.push(() => {
        parts[0].before(text)
        for (const part of parts) part.remove()
      })
    }
    return () => undo.forEach((put) => put())
  }

  function show(el, order) {
    seen.unobserve(el)
    const effect = chosen.get(el)
    if (!effect) return
    chosen.delete(el)
    // A screenshot waits until it can be painted whole. One that fails to load still shows its alt text.
    const image = el.matches('picture') && el.querySelector('img')
    if (image) image.decode().catch(() => {}).then(() => play(el, effect, order))
    else play(el, effect, order)
  }

  function play(el, effect, order) {
    const join = effect === 'words' ? split(el) : () => {}
    el.style.setProperty('--wait', `${Math.min(order, 7) * 80}ms`)
    el.classList.add('in')
    const moving = el.getAnimations({ subtree: true }).filter((animation) => animation.effect.target.closest('.rv') === el)
    Promise.allSettled(moving.map((animation) => animation.finished)).then(() => {
      join()
      el.classList.remove('rv', 'rv-' + effect, 'in')
      el.style.removeProperty('--wait')
      if (!el.getAttribute('style')) el.removeAttribute('style')
      if (!el.className) el.removeAttribute('class')
    })
  }
  const watch = (rootMargin) =>
    new IntersectionObserver(
      (entries) => entries.filter((entry) => entry.isIntersecting).forEach((entry, order) => show(entry.target, order)),
      { rootMargin },
    )
  const seen = watch('0px 0px -8% 0px')
  // Watched in reading order, so text that comes into view together arrives in that order.
  for (const el of document.querySelectorAll('.rv')) seen.observe(el)

  // The last lines can never rise past that margin, so once the footer shows, being on screen is enough.
  const ending = watch('0px')
  new IntersectionObserver(([entry], end) => {
    if (!entry.isIntersecting) return
    end.disconnect()
    for (const el of chosen.keys()) ending.observe(el)
  }).observe(document.querySelector('footer'))
})()
