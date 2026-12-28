// Match the tab icon to the system theme. favicon.svg adapts by itself without JavaScript, but
// browsers do not reliably redraw it when the theme changes. A new link makes them load the icon again.
;(() => {
  let icon = document.querySelector('link[rel="icon"][data-dark]')
  const appearance = matchMedia('(prefers-color-scheme: dark)')
  const sync = () => {
    const next = icon.cloneNode()
    next.href = appearance.matches ? icon.dataset.dark : icon.dataset.light
    icon.replaceWith(next)
    icon = next
  }
  appearance.addEventListener('change', sync)
  sync()
})()
