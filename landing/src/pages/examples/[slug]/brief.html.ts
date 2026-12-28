import { readFileSync } from 'node:fs'
import type { APIRoute } from 'astro'
import { examples } from '../../../data/examples'
import { parse } from '../../../data/matrix'
import { to } from '../../../data/site'
import styles from '../../../styles/brief.css?inline'

export const getStaticPaths = () => examples.map(({ slug }) => ({ params: { slug } }))

// Keep the desktop export inert. Only the site's reader script may run in the published copy.
export const GET: APIRoute = ({ params: { slug } }) => {
  const html = readFileSync(`src/data/examples/${slug}/brief.html`, 'utf8')
  const [fields, ...rows] = parse(readFileSync(`public/examples/${slug}/matrix.csv`, 'utf8'))
  const papers = rows.map(row => Object.fromEntries(fields!.map((key, i) => [key, row[i]])))
  const data = JSON.stringify(papers).replaceAll('<', '\\u003c')
  // The exported font URLs refer to files in the desktop bundle.
  const page = html
    .replace(/@font-face\s*\{[^}]*\}/g, '')
    .replace('font-src data:', "font-src 'self' data:")
    .replace("default-src 'none';", "default-src 'none'; script-src 'self';")
    .replace('</head>', () => `<style>${styles}</style></head>`)
    .replace('</body>', () => `<script type="application/json" id="papers">${data}</script>
    <script type="module" src="${to('examples/reader.js')}"></script></body>`)
  return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}
