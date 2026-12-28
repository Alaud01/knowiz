import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handle } from './index.ts'

const release = { version: '1.2.3', date: '2027-01-15', builds: [{ file: 'arm64', sha256: '' }] }
const asset = 'https://github.com/Alaud01/knowiz/releases/download/v1.2.3/Knowiz-arm64.dmg'

const visit = async (path, { method = 'GET', headers = {}, current = release, fail = false } = {}) => {
  const counted = []
  const pending = []
  const DB = { prepare: () => ({ bind: (...values) => ({ run: async () => {
    if (fail) throw new Error('offline')
    counted.push(values)
  } }) }) }
  const request = new Request(`https://knowiz.org${path}`, { method, headers: { 'User-Agent': 'Mozilla/5.0 Safari', ...headers } })
  const response = handle(request, { DB }, { waitUntil: (work) => pending.push(work) }, current)
  await Promise.all(pending)
  return { status: response.status, location: response.headers.get('Location'), counted }
}

test('a download is counted once and sent to GitHub', async () => {
  assert.deepEqual(await visit('/get/arm64'), { status: 302, location: asset, counted: [['1.2.3', 'arm64']] })
})

test('bots, prefetches and HEAD requests are not counted', async () => {
  for (const options of [{ headers: { 'User-Agent': 'Googlebot/2.1' } }, { headers: { 'Sec-Purpose': 'prefetch' } }, { method: 'HEAD' }])
    assert.deepEqual(await visit('/get/arm64', options), { status: 302, location: asset, counted: [] })
})

test('a file that is not published goes to the Download page', async () => {
  const page = { status: 302, location: 'https://knowiz.org/download/', counted: [] }
  assert.deepEqual(await visit('/get/deb'), page)
  assert.deepEqual(await visit('/get/arm64', { current: null }), page)
})

test('a page showing an older version opens again instead of downloading a different file', async () => {
  assert.equal((await visit('/get/arm64?v=1.2.3')).location, asset)
  assert.deepEqual(await visit('/get/arm64?v=1.2.2'), { status: 302, location: 'https://knowiz.org/download/', counted: [] })
})

test('unknown files are not found', async () => {
  for (const path of ['/get/', '/get/other', '/get/toString']) assert.equal((await visit(path)).status, 404)
})

test('a database failure does not block the download', async (t) => {
  t.mock.method(console, 'error', () => {})
  assert.equal((await visit('/get/arm64', { fail: true })).location, asset)
})
