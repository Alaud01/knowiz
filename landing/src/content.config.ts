import { defineCollection } from 'astro:content'
import { glob } from 'astro/loaders'
import { z } from 'astro/zod'

const docs = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/docs' }),
  schema: z.object({ title: z.string(), description: z.string().max(155), summary: z.string() }).strict(),
})
export const collections = { docs }
