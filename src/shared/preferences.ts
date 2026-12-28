// Choices offered in Settings, shared by validation, the main process and the renderer.

export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

export const TEXT_SIZES = ['small', 'default', 'large'] as const
export type TextSize = (typeof TEXT_SIZES)[number]
/** Page zoom for each text size, so text and controls keep their proportions. */
export const ZOOM: Record<TextSize, number> = { small: 0.9, default: 1, large: 1.15 }

/** How far back a search may look, in years. null means any time. */
export const YEAR_WINDOWS = [1, 3, 5, 10] as const
export type YearWindow = (typeof YEAR_WINDOWS)[number] | null

export const MAX_PREFERENCES = 1000
export const MAX_DEFAULT_COLUMNS = 6

/** A question asked of every paper, added to each new topic's Matrix. */
export interface DefaultColumn {
  label: string
  question: string
}

export const SUGGESTED_COLUMNS: DefaultColumn[] = [
  { label: 'Sample size', question: 'What is the sample size or scale of the data/experiments?' },
  { label: 'Open source?', question: 'Is code or data released publicly? Answer Yes / No / Not reported.' },
  { label: 'Compute cost', question: 'What compute, hardware or runtime cost is reported?' },
  { label: 'Real-world use', question: 'Was this deployed or tested in a real-world setting? Briefly how.' },
]
