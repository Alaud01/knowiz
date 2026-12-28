import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serveRange } from './range.ts'

const assets = { fetch: async () => new Response('0123456789', { headers: { ETag: '"a"', 'Content-Type': 'video/mp4' } }) }

const get = async (headers = {}, source = assets) => {
  const response = await serveRange(new Request('https://knowiz.org/_astro/tour.mp4', { headers }), source)
  return [response.status, response.headers.get('Content-Range'), await response.text()]
}

test('a range returns only those bytes', async () => {
  assert.deepEqual(await get({ Range: 'bytes=2-4' }), [206, 'bytes 2-4/10', '234'])
  assert.deepEqual(await get({ Range: 'bytes=7-' }), [206, 'bytes 7-9/10', '789'])
  assert.deepEqual(await get({ Range: 'bytes=-2' }), [206, 'bytes 8-9/10', '89'])
  assert.deepEqual(await get({ Range: 'bytes=8-99' }), [206, 'bytes 8-9/10', '89'])
  assert.deepEqual(await get({ Range: 'bytes=2-4', 'If-Range': '"a"' }), [206, 'bytes 2-4/10', '234'])
})

test('no range, an unusable one or an outdated copy returns the whole file', async () => {
  for (const headers of [{}, { Range: 'bytes=-' }, { Range: 'bytes=4-2' }, { Range: 'bytes=0-1,4-5' }, { Range: 'bytes=2-4', 'If-Range': '"old"' }])
    assert.deepEqual(await get(headers), [200, null, '0123456789'])
})

test('a range past the end is refused', async () => {
  assert.deepEqual(await get({ Range: 'bytes=10-' }), [416, 'bytes */10', ''])
  assert.deepEqual(await get({ Range: 'bytes=-0' }), [416, 'bytes */10', ''])
})

test('missing and unchanged files pass through', async () => {
  for (const status of [304, 404])
    assert.equal((await get({ Range: 'bytes=0-1' }, { fetch: async () => new Response(null, { status }) }))[0], status)
})
