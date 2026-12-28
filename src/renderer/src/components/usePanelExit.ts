import { useLayoutEffect, useRef, useState } from 'react'

// Keep the panel mounted until its CSS exit finishes. Reopening cancels
// cleanup and lets the browser reverse the transition from its current frame.
export function usePanelExit(open: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const [present, setPresent] = useState(open)
  useLayoutEffect(() => {
    if (open) {
      setPresent(true)
      return
    }
    const animations = ref.current?.getAnimations()
    if (!animations?.length) {
      setPresent(false)
      return
    }
    let cancelled = false
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (!cancelled) setPresent(false)
    })
    return () => { cancelled = true }
  }, [open])
  return { ref, mounted: open || present }
}
