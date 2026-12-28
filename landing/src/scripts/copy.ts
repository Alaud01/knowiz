// Copy buttons on code blocks.
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  const code = button.closest('.terminal')!.querySelector('code')!
  let reset: ReturnType<typeof setTimeout>
  const label = button.textContent
  button.addEventListener('click', async () => {
    clearTimeout(reset)
    try {
      await navigator.clipboard.writeText(code.textContent!)
      button.textContent = 'Copied ✓'
    } catch {
      window.getSelection()!.selectAllChildren(code)
      button.textContent = `Selected · Press ${/Mac|iP/.test(navigator.userAgent) ? '⌘C' : 'Ctrl+C'}`
    }
    reset = setTimeout(() => {
      button.textContent = label
    }, 2500)
  })
}
