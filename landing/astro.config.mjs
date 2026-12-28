import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'

// SITE_URL turns on canonical links, absolute social images and the sitemap.
// BASE_PATH is only needed when the site is not served from the domain root.
const site = process.env.SITE_URL || undefined
const base = process.env.BASE_PATH || '/'

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  integrations: site ? [sitemap()] : [],
  // Docs code blocks use the same plain style as the Download page.
  markdown: { syntaxHighlight: false },
  build: { assetsInlineLimit: 0 },
  vite: { build: { assetsInlineLimit: 0 } },
})
