import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadModule, tempDir } from './test-support.mjs'

async function setup(t, scenario = 'ok') {
  const dir = tempDir(t)
  const browser = []
  const electron = {
    app: { isPackaged: true, getPath: () => dir, getVersion: () => '0.1.0' },
    shell: { openExternal: async url => { browser.push(url) } },
  }
  const proc = { platform: process.platform, resourcesPath: dir, env: {
    PATH: process.env.PATH, CODEX_HOME: '/other', CODEX_API_KEY: 'key', OPENAI_API_KEY: 'key', OPENAI_BASE_URL: 'https://example.org',
  } }
  const cli = { which: async () => scenario === 'missing' ? null : join(dir, 'installed-codex'), fullPath: async () => process.env.PATH }
  const api = loadModule('agents/chatgpt.ts', { electron, './cli': cli }, proc)
  if (scenario === 'missing') return { ...api, browser }
  const { executable, env } = await api.chatGPTRuntime()
  assert.deepEqual(env, { CODEX_HOME: join(dir, 'codex'), PATH: process.env.PATH })
  await writeFile(executable, `#!/usr/bin/env node
const fs = require('node:fs')
const mode = ${JSON.stringify(scenario)}
const send = msg => console.log(JSON.stringify(msg))
require('node:readline').createInterface({input: process.stdin}).on('line', line => {
  const {method,id,params} = JSON.parse(line)
  if (method === 'initialize') send({id,result:{}})
  if (method === 'account/read') {
    const account = fs.existsSync('signed-in') ? {type:'chatgpt',email:'private'} : null
    send({id,result:{account}})
  }
  if (method === 'account/login/start' && params.type === 'chatgpt') {
    send({id,result:{loginId:'abc',authUrl:mode === 'unsafe' ? 'https://auth.openai.com.example.org/oauth/authorize' : 'https://auth.openai.com/oauth/authorize?state=private'}})
    send({method:'account/login/completed',params:{loginId:'wrong',success:false}})
    if (mode === 'ok') fs.writeFileSync('signed-in','')
    if (mode !== 'pending') send({method:'account/login/completed',params:{loginId:'abc',success:true}})
  }
  if (method === 'account/logout') {
    fs.rmSync('signed-in',{force:true})
    send({id,result:{}})
  }
})
`, { mode: 0o700 })
  t.after(() => api.cancelChatGPTLogin())
  return { ...api, browser, electron }
}

test('browser login verifies the Codex account, reuses it, and signs out locally', async t => {
  const { chatGPTAccount, browser } = await setup(t)
  assert.equal(await chatGPTAccount('status'), 'disconnected')
  assert.equal(browser.length, 0)
  assert.equal(await chatGPTAccount('login'), 'connected')
  assert.equal(await chatGPTAccount('status'), 'connected')
  assert.equal(await chatGPTAccount('login'), 'connected')
  assert.equal(browser.length, 1)
  assert.equal(await chatGPTAccount('logout'), 'disconnected')
  assert.equal(await chatGPTAccount('status'), 'disconnected')
})

test('only trusted browser destinations open, and completion alone cannot activate ChatGPT', async t => {
  const unsafe = await setup(t, 'unsafe')
  assert.equal(await unsafe.chatGPTAccount('login'), 'error')
  assert.equal(unsafe.browser.length, 0)
  const empty = await setup(t, 'empty')
  assert.equal(await empty.chatGPTAccount('login'), 'error')
})

test('cancel releases the login helper and a second login cannot overlap', { timeout: 5000 }, async t => {
  const api = await setup(t, 'pending')
  const opened = new Promise(resolve => { api.electron.shell.openExternal = () => resolve() })
  const login = api.chatGPTAccount('login')
  await opened
  assert.equal(await api.chatGPTAccount('login'), 'error')
  api.cancelChatGPTLogin()
  assert.equal(await login, 'cancelled')
  assert.equal(await api.chatGPTAccount('status'), 'disconnected')
})

test('missing Codex leaves browser sign-in disconnected and never opens a URL', async t => {
  const api = await setup(t, 'missing')
  assert.equal(await api.chatGPTAccount('status'), 'disconnected')
  assert.equal(await api.chatGPTAccount('login'), 'error')
  assert.deepEqual(api.browser, [])
})
