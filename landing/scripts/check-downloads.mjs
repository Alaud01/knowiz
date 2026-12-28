// Checks every download in release.json without signing in, and keeps trying for some minutes:
//   node scripts/check-downloads.mjs github 5    each file can be downloaded from the GitHub release
//   node scripts/check-downloads.mjs live 15     each link on knowiz.org goes to exactly that file
// HEAD requests are not counted as downloads.
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { fileUrl, release } from '../src/data/site.ts'

const head = (url, redirect) => fetch(url, { method: 'HEAD', redirect, signal: AbortSignal.timeout(20_000) })

const checks = {
  github: async (url) => (await head(url, 'follow')).ok,
  live: async (url, file) => (await head(`https://knowiz.org/get/${file}`, 'manual')).headers.get('location') === url,
}

/** The files that do not pass. */
export async function failing(where, { version, builds } = release) {
  const results = await Promise.all(builds.map(async ({ file }) => [file, await checks[where](fileUrl(version, file), file).catch(() => false)]))
  return results.filter(([, ok]) => !ok).map(([file]) => file)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [where, minutes] = process.argv.slice(2)
  const end = Date.now() + Number(minutes) * 60_000
  for (;;) {
    const files = await failing(where)
    if (!files.length) break
    console.log(`Not ready (${where}): ${files.join(', ')}`)
    if (Date.now() >= end) process.exit(1)
    await sleep(15_000)
  }
  console.log(`All downloads reach ${release.version} (${where}).`)
}
