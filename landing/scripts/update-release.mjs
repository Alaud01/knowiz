// Points the website at a published release. The Website release workflow runs it as:
//   node scripts/update-release.mjs <tag> <published at> <path to SHA256SUMS>
// Every download must be in the release, so no platform is left on an older version.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { files } from '../src/data/site.ts'

export function describe(tag, publishedAt, sums) {
  const version = tag.match(/^v(\d+\.\d+\.\d+)$/)?.[1]
  if (!version) throw new Error(`Not a stable version tag: ${tag}`)
  const date = publishedAt.match(/^\d{4}-\d{2}-\d{2}(?=T)/)?.[0]
  if (!date) throw new Error(`Not a publication time: ${publishedAt}`)
  const hashes = new Map(sums.trim().split('\n').map((line) => {
    const [, hash, name] = line.match(/^([0-9a-f]{64}) [ *](\S+)$/) ?? []
    if (!hash) throw new Error(`Unreadable line in SHA256SUMS: ${line}`)
    return [name, hash]
  }))
  const builds = Object.entries(files).map(([file, { name }]) => {
    if (!hashes.has(name)) throw new Error(`${tag} has no ${name}`)
    return { file, sha256: hashes.get(name) }
  })
  return { version, date, builds }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [tag, publishedAt, sums] = process.argv.slice(2)
  const release = describe(tag, publishedAt, readFileSync(sums, 'utf8'))
  writeFileSync(new URL('../src/data/release.json', import.meta.url), JSON.stringify(release, null, 2) + '\n')
}
