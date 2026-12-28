const film = document.querySelector('#film')
const chapters = [...document.querySelectorAll('[data-start]')]
function syncChapters() {
  chapters.forEach((chapter, i) => {
    const start = Number(chapter.dataset.start)
    const end = Number(chapters[i + 1]?.dataset.start) || film.duration || 24
    const progress = Math.min(
      1,
      Math.max(0, (film.currentTime - start) / (end - start)),
    )
    chapter.style.setProperty('--played', progress * 100 + '%')
    if (
      film.currentTime >= start &&
      (film.currentTime < end || i === chapters.length - 1)
    )
      chapter.setAttribute('aria-current', 'time')
    else chapter.removeAttribute('aria-current')
  })
}
function playFrom(seconds) {
  film.currentTime = seconds
  film.play().catch(() => {
    film.controls = true
  })
  syncChapters()
}
for (const chapter of chapters)
  chapter.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    playFrom(Number(chapter.dataset.start))
  })
film.addEventListener('timeupdate', syncChapters)
film.addEventListener('seeked', syncChapters)
syncChapters()

// Start only once, when the film is actually visible. Keep manual playback available.
let started = false
film.addEventListener('play', () => {
  started = true
})
const observer = new IntersectionObserver(
  ([entry]) => {
    if (!entry.isIntersecting) film.pause()
    else if (
      !started &&
      entry.intersectionRatio >= 0.55 &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      started = true
      film.play().catch(() => {
        film.controls = true
      })
    }
  },
  { threshold: [0, 0.55] },
)
observer.observe(film)
