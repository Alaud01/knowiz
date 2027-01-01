// Settles which fonts this page view uses. Runs inline at the end of the page. The fonts are preloaded,
// so they are normally ready by then. If they fail or take too long, the page keeps its fallback fonts, since
// swapping them in later would move text that is already being read. reveal.js waits for this.
window.fontsSettled = Promise.race([
  Promise.all(['1em Inter', '1em Libre'].map((font) => document.fonts.load(font))),
  new Promise((_, reject) => setTimeout(reject, 1000)),
]).catch(() => document.documentElement.classList.add('fallback-fonts'))
