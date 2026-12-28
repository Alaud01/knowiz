import type { NodeKind } from '@shared/types'

// CSS colour for each entity kind; values live in styles.css (--k-*) and switch with the theme.
// Canvas drawing needs literal values: use useCanvasColors() from ./theme instead.
export const KIND_COLOR: Record<NodeKind, string> = {
  topic: 'var(--k-topic)',
  paper: 'var(--k-paper)',
  author: 'var(--k-author)',
  method: 'var(--k-method)',
  algorithm: 'var(--k-algorithm)',
  dataset: 'var(--k-dataset)',
  concept: 'var(--k-concept)',
}

export const KIND_LABEL: Record<NodeKind, string> = {
  topic: 'Topic',
  paper: 'Papers',
  author: 'Authors',
  method: 'Methods',
  algorithm: 'Algorithms & models',
  dataset: 'Datasets',
  concept: 'Concepts',
}
