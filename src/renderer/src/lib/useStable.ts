import { useCallback, useLayoutEffect, useRef } from 'react'

/** A callback with a fixed identity that always runs the latest `fn`, so memoized children can skip. */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R) {
  const latest = useRef(fn)
  useLayoutEffect(() => {
    latest.current = fn
  })
  return useCallback((...args: A) => latest.current(...args), [])
}
