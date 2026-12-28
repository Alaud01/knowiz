import { useEffect, useState } from 'react'
import type { NodeKind } from '@shared/types'

export type ThemeMode = 'light' | 'dark'

const appearance = window.matchMedia('(prefers-color-scheme: dark)')

export function systemTheme(): ThemeMode {
  return appearance.matches ? 'dark' : 'light'
}

export function applyTheme(mode: ThemeMode) {
  document.documentElement.classList.toggle('dark', mode === 'dark')
  void window.knowiz.setWindowTheme(mode)
  window.dispatchEvent(new Event('knowiz:theme'))
}

/**
 * Follow prefers-color-scheme. It reflects the system, or the fixed theme chosen in Settings, which
 * the main process applies through nativeTheme.themeSource.
 */
export function followSystemTheme() {
  const sync = () => applyTheme(systemTheme())
  appearance.addEventListener('change', sync)
  sync()
  return () => appearance.removeEventListener('change', sync)
}

const KINDS: NodeKind[] = ['topic', 'paper', 'author', 'method', 'algorithm', 'dataset', 'concept']

export interface CanvasColors {
  bg: string
  ink: string
  accent: string
  kind: Record<NodeKind, string>
}

function read(): CanvasColors {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    bg: v('--bg'),
    ink: v('--ink'),
    accent: v('--accent'),
    kind: Object.fromEntries(KINDS.map((k) => [k, v(`--k-${k}`)])) as Record<NodeKind, string>,
  }
}

/** Literal theme colours for <canvas> drawing; re-reads when the theme changes. */
export function useCanvasColors(): CanvasColors {
  const [colors, setColors] = useState(read)
  useEffect(() => {
    const update = () => setColors(read())
    window.addEventListener('knowiz:theme', update)
    return () => window.removeEventListener('knowiz:theme', update)
  }, [])
  return colors
}

/** "#rrggbb" + alpha → "rgba(...)" for canvas strokes. */
export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}
