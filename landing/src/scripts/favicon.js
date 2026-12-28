// Match the tab icon to the system theme. Browsers do not reliably update an icon that relies on
// its own media query, or on the link's, so the link is swapped whenever the theme changes.
;(() => {
  const icon = document.querySelector('link[rel="icon"]')
  const light = icon.getAttribute('href')
  const appearance = matchMedia('(prefers-color-scheme: dark)')
  const sync = () => icon.setAttribute('href', appearance.matches ? icon.dataset.dark : light)
  appearance.addEventListener('change', sync)
  sync()
})()
