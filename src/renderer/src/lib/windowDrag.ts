import { api } from './api'

// macOS uses a hidden title bar. The entire header accepts drags, plus a narrow
// strip over fullscreen content. Keep controls clickable even if the mouse moves
// during a press. Native drag regions can swallow clicks on floating controls.
const BAND = 20
const SLOP = 4
const CONTROL = 'button, a, input, textarea, select, label, [contenteditable], [role="button"], [role="separator"], [popover], .no-drag'

function isWindowHandle(e: MouseEvent) {
  const target = e.target
  if (!(target instanceof Element) || target.closest(CONTROL) || !target.closest('[data-window-handle]')) return false
  return e.clientY < BAND || !!target.closest('[data-title-bar]')
}

export function installWindowDrag() {
  if (api.platform !== 'darwin') return

  let press: { x: number; y: number; id: number } | null = null
  let moving = false

  const end = () => {
    if (moving) {
      api.windowDragEnd()
      // The click that follows this mouse-up belongs to the drag, not to what is under it.
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, true), 0)
    }
    press = null
    moving = false
  }
  const swallow = (e: Event) => {
    e.preventDefault()
    e.stopPropagation()
  }

  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || !e.isPrimary || e.pointerType !== 'mouse' || !isWindowHandle(e)) return
      press = { x: e.clientX, y: e.clientY, id: e.pointerId }
    },
    true,
  )
  // Stops the press from starting a text selection; the click still fires.
  window.addEventListener('mousedown', (e) => press && e.preventDefault(), true)

  window.addEventListener(
    'pointermove',
    (e) => {
      if (!press || e.pointerId !== press.id) return
      if (!moving) {
        // The window has not moved yet, so window coordinates measure the pointer's travel.
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLOP) return
        moving = true
        api.windowDragStart()
      }
      e.stopPropagation() // no hover effects or panel drags while the window moves
    },
    true,
  )
  window.addEventListener('pointerup', end, true)
  window.addEventListener('pointercancel', end, true)
  window.addEventListener('blur', end)

  window.addEventListener(
    'dblclick',
    (e) => {
      if (isWindowHandle(e)) api.titleBarDoubleClick()
    },
    true,
  )
}
