import type { ImageMetadata } from 'astro'

const images = import.meta.glob<{ default: ImageMetadata }>('./examples/*/*.webp', { eager: true })
const file = (slug: string, view: string) => {
  const found = images[`./examples/${slug}/${view}.webp`]
  if (!found) throw new Error(`Missing ${view} screenshot for ${slug}`)
  return found.default
}
const image = (slug: string, view: string) => ({ light: file(slug, view), dark: file(slug, `${view}-dark`) })
export type Shot = ReturnType<typeof image>

// Facts about each run. The home page demos replay urban-heat.
const runs = [
  { slug: 'urban-heat', question: 'How can cities reduce urban heat islands?', field: 'Climate & cities', papers: 24, years: '2008–2026' },
  { slug: 'spaced-repetition', question: 'Does spaced repetition improve long-term learning?', field: 'Learning science', papers: 24, years: '1977–2026' },
  { slug: 'coral-reefs', question: 'Can coral reefs adapt to warming oceans?', field: 'Marine biology', papers: 24, years: '2005–2022' },
]

export const examples = runs.map((run) => ({
  ...run,
  model: 'Codex',
  date: '2026-12-22',
  dateLabel: 'December 22, 2026',
  images: { atlas: image(run.slug, 'atlas'), brief: image(run.slug, 'brief'), matrix: image(run.slug, 'matrix') },
}))

export type Example = (typeof examples)[number]
