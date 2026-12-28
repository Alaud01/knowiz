import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileUrl, files, release } from '../src/data/site.ts'
import { failing } from './check-downloads.mjs'
import { describe } from './update-release.mjs'

const names = Object.values(files).map(({ name }) => name)
const sums = (list) => list.map((name, i) => `${String(i).repeat(64)}  ${name}\n`).join('')

test('a release fills in the version, date and hash of every download', () => {
  assert.deepEqual(describe('v1.2.3', '2027-01-15T10:00:00Z', sums([...names, 'extra.zip'])), {
    version: '1.2.3', date: '2027-01-15',
    builds: Object.keys(files).map((file, i) => ({ file, sha256: String(i).repeat(64) })),
  })
})

test('an incomplete, unstable or unreadable release is refused', () => {
  assert.throws(() => describe('v1.2.3', '2027-01-15T10:00:00Z', sums(names.slice(1))), /has no Knowiz-arm64\.dmg/)
  assert.throws(() => describe('v1.2.3-beta', '2027-01-15T10:00:00Z', sums(names)), /stable version/)
  assert.throws(() => describe('v1.2.3', '', sums(names)), /publication time/)
  assert.throws(() => describe('v1.2.3', '2027-01-15T10:00:00Z', 'Not Found'), /Unreadable/)
})

test('the site offers one download for each system, all from its release', () => {
  assert.deepEqual(release.builds.map(({ file }) => file), Object.keys(files))
  for (const { file, sha256 } of release.builds) {
    assert.match(sha256, /^[0-9a-f]{64}$/)
    assert.equal(fileUrl(release.version, file), `https://github.com/Alaud01/knowiz/releases/download/v${release.version}/${files[file].name}`)
  }
})

test('live links must reach exactly their own file', async (t) => {
  const { version } = release
  let wrong = null
  t.mock.method(globalThis, 'fetch', async (url) => {
    const file = url.split('/').pop()
    if (wrong === 'offline') throw new Error('offline')
    return new Response(null, { status: 302, headers: { location: fileUrl(version, file === wrong ? 'arm64' : file) } })
  })
  assert.deepEqual(await failing('live'), [])
  wrong = 'x64' // the right release, but the build for another Mac
  assert.deepEqual(await failing('live'), ['x64'])
  wrong = 'offline'
  assert.deepEqual(await failing('live'), Object.keys(files))
})
