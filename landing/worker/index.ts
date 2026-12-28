import type { D1Database, ExecutionContext } from '@cloudflare/workers-types'
import { fileUrl, files, release as current } from '../src/data/site.ts'
import { serveRange } from './range.ts'

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  DB?: D1Database // missing in branch previews
}

const bot = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless/i

/**
 * /get/<file> adds one to today's count, then sends the visitor to the file on GitHub. The Download
 * page adds ?v= with the version it shows. If a newer one is out by the time it is clicked, the page
 * opens again, so nobody gets a file that differs from the version and hash they were shown.
 */
export const handle = (request: Request, env: Pick<Env, 'DB'>, ctx: Pick<ExecutionContext, 'waitUntil'>, release = current) => {
  const { pathname, origin, searchParams } = new URL(request.url)
  const file = pathname.slice('/get/'.length).replace(/\/$/, '')
  if (!Object.hasOwn(files, file)) return new Response('Not found', { status: 404 })
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })

  const key = file as keyof typeof files
  const shown = searchParams.get('v')
  const published = release?.builds.some((build) => build.file === key) && (shown === null || shown === release.version)
  const location = release && published ? fileUrl(release.version, key) : `${origin}/download/`

  const headers = request.headers
  const visitor = request.method === 'GET' && !headers.has('Sec-Purpose') && !bot.test(headers.get('User-Agent') ?? 'bot')
  if (release && published && visitor && env.DB) {
    // Runs after the redirect, so a database problem can never block a download.
    ctx.waitUntil(
      env.DB.prepare(
        `INSERT INTO downloads (day, version, file, count) VALUES (date('now'), ?, ?, 1)
         ON CONFLICT (day, version, file) DO UPDATE SET count = count + 1`,
      )
        .bind(release.version, key)
        .run()
        .catch((error: unknown) => console.error('Download not counted', error)),
    )
  }
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } })
}

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) =>
    new URL(request.url).pathname.startsWith('/get/') ? handle(request, env, ctx) : serveRange(request, env.ASSETS),
}
