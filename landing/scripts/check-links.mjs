// Fails the build when a page points at a file or #anchor that was not published.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = join(dirname(fileURLToPath(import.meta.url)), '../dist')
const base = (process.env.BASE_PATH || '/').replace(/^\/?/, '/').replace(/\/?$/, '/')
const origin = process.env.SITE_URL ? new URL(process.env.SITE_URL).origin : 'http://site.test'

const pages = readdirSync(dist, { recursive: true }).filter((file) => /\.(html|css|xml)$/.test(file))
const read = (file) => readFileSync(join(dist, file), 'utf8')
const problems = []

for (const page of pages) {
  const from = new URL(base + relative(dist, join(dist, page)), origin)
  const text = read(page)
  const links = page.endsWith('.css')
    ? [...text.matchAll(/url\(["']?([^"')]+)/g)].map((match) => match[1])
    : page.endsWith('.xml') ? [...text.matchAll(/<loc>([^<]+)/g)].map((match) => match[1])
    : [...text.matchAll(/property="og:(image|url)" content="([^"]*)"/g), ...text.matchAll(/\s(href|data-light|data-dark|src|srcset|poster)="([^"]*)"/g)].flatMap(([, name, value]) =>
        name === 'srcset' ? value.split(',').map((part) => part.trim().split(/\s+/)[0]) : [value])
  for (const link of new Set(links)) {
    const url = new URL(link.replaceAll('&amp;', '&'), from)
    if (url.origin !== origin) continue
    if (!url.pathname.startsWith(base)) {
      problems.push(`${page}: ${link} is outside ${base}`)
      continue
    }
    if (url.pathname.startsWith(`${base}get/`)) continue // answered by worker/index.ts
    let file = join(dist, decodeURIComponent(url.pathname.slice(base.length)))
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) problems.push(`${page}: ${link} does not exist`)
    else if (file.endsWith('.html') && url.hash.length > 1 && !readFileSync(file, 'utf8').includes(`id="${decodeURIComponent(url.hash.slice(1))}"`))
      problems.push(`${page}: ${link} has no matching id`)
  }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`Checked links in ${pages.length} files.`)
