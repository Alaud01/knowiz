import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadModule, tempDir } from './test-support.mjs'

const { runCodex } = loadModule('llm/codex.ts')

async function fixture(t) {
  const cwd = tempDir(t)
  const executable = join(cwd, 'fake codex')
  await writeFile(
    executable,
    `#!/usr/bin/env node
const assert = require('node:assert/strict')
const fs = require('node:fs')
const args = process.argv.slice(2)
assert.equal(args[0], 'exec')
assert.equal(args.at(-1), '-')
for (const arg of ['features.shell_tool=false', 'features.unified_exec=false', 'features.hooks=false', '--ephemeral', '--json', '--skip-git-repo-check', 'web_search="disabled"', 'approval_policy="never"', 'sandbox_workspace_write.network_access=false']) assert.ok(args.includes(arg), arg)
assert.equal(args[args.indexOf('--sandbox')+1], 'read-only')
assert.equal(args[args.indexOf('--model')+1], 'test model')
const input = fs.readFileSync(0, 'utf8')
if (input === 'chat') assert.ok(!args.some(a => a.startsWith('model_reasoning_effort=')))
else assert.ok(args.includes('model_reasoning_effort="high"'))
const send = data => console.log(JSON.stringify(data))
const reply = (id, text) => send({type:'item.completed', item:{id, text, type:'agent_message'}})
for (const arg of ['--ignore-user-config', 'features.plugins=false', 'features.apps=false']) assert.equal(args.includes(arg), input !== 'profile')
assert.equal(args.includes('forced_login_method="chatgpt"'), input === 'browser')
if (input === 'unsupported') {
  fs.writeFileSync('attempt', '', {flag:'wx'})
  console.error("unexpected argument '--ephemeral' found")
  process.exit(2)
}
if (input === 'error') {
  send({type:'error',message:'Unavailable'})
  process.exit(1)
}
if (input === 'failed') {
  send({type:'turn.failed',error:{message:'Test failure'}})
  process.exit(1)
}
if (input === 'stubborn' || input === 'stdout-ended') {
  process.on('SIGTERM', () => {})
  fs.writeFileSync('pid', String(process.pid))
  reply('1', 'started')
  if (input === 'stdout-ended') process.stdout.end()
  setInterval(()=>{}, 1000)
} else if (input === 'abort') {
  reply('1', 'started')
  setInterval(()=>{}, 1000)
} else {
  if (args.includes('--output-schema')) {
    const schema = JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema')+1], 'utf8'))
    assert.equal(schema.title, input)
    reply('0', 'Considering {a, b}')
    reply('1', JSON.stringify({answer:input}))
  } else {
    assert.equal(input, 'chat')
    send({type:'item.updated',item:{type:'agent_message',id:'1',text:'hel'}})
    reply('1','hello')
    send({type:'item.started',item:{type:'agent_message',id:'2',text:''}})
    reply('2','world')
  }
  send({type:'turn.completed'})
}
`,
    { mode: 0o700 },
  )
  const run = (prompt, options = {}) =>
    runCodex({ executable, cwd, env: { PATH: process.env.PATH }, model: 'test model', effort: 'high', prompt, ...options })
  const files = () => readdir(cwd)
  return { run, files, cwd }
}

test('parallel research requests use ephemeral execution and isolated temporary schemas', async (t) => {
  const { run, files } = await fixture(t)
  await Promise.all(
    ['Atlas', 'Brief'].map(async (title) => {
      assert.deepEqual(JSON.parse(await run(title, { schema: { title } })), { answer: title })
    }),
  )
  assert.deepEqual(await files(), ['fake codex'])
})

test('ephemeral chat streams only new text and returns the complete reply', async (t) => {
  const { run } = await fixture(t)
  const deltas = []
  const text = await run('chat', { effort: undefined, onText: (delta) => deltas.push(delta) })
  assert.equal(text, 'hello\n\nworld')
  assert.equal(deltas.join(''), text)
})

test('unsupported CLI fails without a persistent retry', async (t) => {
  const { run, files } = await fixture(t)
  await assert.rejects(run('unsupported', { schema: {} }), /Update Codex/)
  assert.deepEqual((await files()).sort(), ['attempt', 'fake codex'])
})

test('failure and mid-stream cancellation both clean up schemas', { timeout: 5000 }, async (t) => {
  const { run, files } = await fixture(t)
  await assert.rejects(run('failed', { schema: {} }), /Test failure/)
  await assert.rejects(run('error'), /Unavailable/)
  const ctrl = new AbortController()
  t.after(() => ctrl.abort())
  await assert.rejects(run('abort', { schema: {}, signal: ctrl.signal, onText: () => ctrl.abort() }), { name: 'AbortError' })
  assert.deepEqual(await files(), ['fake codex'])
})

test('cancellation kills an unresponsive CLI even after stdout closes', { timeout: 5000 }, async t => {
  const { run, cwd } = await fixture(t)
  for (const scenario of ['stubborn', 'stdout-ended']) {
    const ctrl = new AbortController()
    t.after(() => ctrl.abort())
    const onText = () => scenario === 'stubborn' ? ctrl.abort() : setTimeout(() => ctrl.abort(), 100)
    await assert.rejects(run(scenario, { signal: ctrl.signal, killGraceMs: 200, onText }), { name: 'AbortError' })
    const pid = Number(await readFile(join(cwd, 'pid'), 'utf8'))
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  }
})

test('only explicit profile use restores configured tools and browser login always stays isolated', async t => {
  const { run } = await fixture(t)
  for (const [prompt, useProfile] of [['profile', true], ['browser', false], ['browser', true]]) {
    const text = await run(prompt, { useProfile, browserLogin: prompt === 'browser', schema: { title: prompt } })
    assert.equal(JSON.parse(text).answer, prompt)
  }
})
