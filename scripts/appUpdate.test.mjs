import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as tick, setTimeout as sleep } from 'node:timers/promises'
import { loadModule } from './test-support.mjs'

const { newer, releasePage, watchReleases } = loadModule('appUpdate.ts')
const HOUR = 60 * 60 * 1000

function watch(t, answers) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000 })
  const seen = []
  const app = { calls: 0, seen, pass: async hours => { while (hours-- > 0) { t.mock.timers.tick(HOUR); await tick() } } }
  app.releases = watchReleases({
    current: '0.9.0',
    onChange: version => seen.push(version.latest),
    load: async () => {
      const answer = answers[Math.min(app.calls++, answers.length - 1)]
      if (answer instanceof Error) throw answer
      return await answer
    },
  })
  return app
}

test('versions compare by number', () => {
  assert.equal(newer('0.10.0', '0.9.9'), true)
  assert.equal(newer('1.0.0', '0.99.99'), true)
  assert.equal(newer('0.9.0', '0.9.0'), false)
  assert.equal(newer('0.8.9', '0.9.0'), false)
  assert.equal(releasePage('1.2.3'), 'https://github.com/Alaud01/knowiz/releases/tag/v1.2.3')
  assert.equal(releasePage(null), 'https://github.com/Alaud01/knowiz/releases/latest')
})

test('automatic checks run at launch and once a day, and announce each version once', async t => {
  const app = watch(t, [{ tag_name: 'v0.9.0' }, { tag_name: 'v0.10.0' }])
  app.releases.setAutomatic(true)
  app.releases.setAutomatic(true)
  await tick()
  assert.equal(app.calls, 1)
  assert.deepEqual(app.seen, [])
  await app.pass(23)
  assert.equal(app.calls, 1)
  await app.pass(1)
  assert.deepEqual(app.seen, ['0.10.0'])
  await app.pass(24)
  assert.equal(app.calls, 3)
  assert.deepEqual(app.seen, ['0.10.0'])
})

test('a failed or malformed answer is quiet and tried again an hour later', async t => {
  const app = watch(t, [new Error('offline'), { tag_name: 'v1.0.0/../../evil' }, { tag_name: 'v1.0.0' }])
  app.releases.setAutomatic(true)
  await tick()
  await app.pass(1)
  assert.deepEqual(app.seen, [])
  await app.pass(1)
  assert.deepEqual(app.seen, ['1.0.0'])
})

test('turning checks off stops them, drops an answer still on its way and hides the notice', async t => {
  let answer
  const app = watch(t, [new Promise(resolve => { answer = resolve }), { tag_name: 'v1.0.0' }])
  app.releases.setAutomatic(true)
  app.releases.setAutomatic(false)
  answer({ tag_name: 'v1.0.0' })
  await app.pass(48)
  assert.equal(app.calls, 1)
  assert.deepEqual(app.seen, [])

  app.releases.setAutomatic(true)
  await tick()
  app.releases.setAutomatic(false)
  assert.deepEqual(app.seen, ['1.0.0', null])
})

test('a manual check works with automatic checks off and reports failure', async t => {
  const app = watch(t, [new Error('offline'), { tag_name: 'v1.0.0' }])
  await assert.rejects(app.releases.check(), /offline/)
  assert.deepEqual(await app.releases.check(), { current: '0.9.0', latest: '1.0.0' })
})

test('turning checks off also stops the retries of a request under way', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    requests.push(signal)
    return new Response('', { status: 503, headers: { 'retry-after': '0.05' } })
  })
  const releases = watchReleases({ current: '0.9.0', onChange() {} })
  releases.setAutomatic(true)
  while (!requests.length) await tick()
  await tick()
  releases.setAutomatic(false)
  await sleep(150)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].aborted, true)
})

test('a slow older answer never replaces a newer one', async t => {
  const answers = [Promise.withResolvers(), Promise.withResolvers()]
  const app = watch(t, answers.map(a => a.promise))
  app.releases.setAutomatic(true)
  const manual = app.releases.check()
  answers[1].resolve({ tag_name: 'v1.0.0' })
  assert.equal((await manual).latest, '1.0.0')
  answers[0].resolve({ tag_name: 'v0.9.0' })
  await tick()
  assert.equal(app.releases.version().latest, '1.0.0')
  assert.deepEqual(app.seen, ['1.0.0'])
})
