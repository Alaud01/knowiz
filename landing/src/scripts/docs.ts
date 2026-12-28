// On small screens the list of docs starts closed, so the page itself comes first.
const contents = document.querySelector<HTMLDetailsElement>('.docs .contents')!
const narrow = matchMedia('(max-width: 850px)')
const fit = () => (contents.open = !narrow.matches)
narrow.addEventListener('change', fit)
fit()

// Mark the section being read.
const links = [...document.querySelectorAll<HTMLAnchorElement>('.sections a')]
const headings = links.map((link) => document.getElementById(decodeURIComponent(link.hash.slice(1)))!)
function mark() {
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2
  const current = atEnd ? headings.length - 1 : headings.findLastIndex((heading) => heading.getBoundingClientRect().top < innerHeight * 0.3)
  links.forEach((link, i) => (i === current ? link.setAttribute('aria-current', 'location') : link.removeAttribute('aria-current')))
}
if (links.length) {
  addEventListener('scroll', mark, { passive: true })
  addEventListener('resize', mark)
  mark()
}
