// Starts a packaged Linux build with a throwaway profile and checks that the window renders inside
// Chromium's sandbox, then quits. Needs a display: xvfb-run works.
//   node scripts/smoke-linux.mjs /opt/Knowiz/knowiz [screenshot.png]
//   node scripts/smoke-linux.mjs --expect-refusal ./Knowiz.AppImage   (where user namespaces are blocked)
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const args = process.argv.slice(2)
const expectRefusal = args[0] === '--expect-refusal' && !!args.shift()
const [target, screenshot] = args
if (!target) throw new Error('Usage: node scripts/smoke-linux.mjs [--expect-refusal] <executable> [screenshot.png]')

const profile = mkdtempSync(join(tmpdir(), 'knowiz-smoke-'))
let log = ''
let exit = null
const child = spawn(resolve(target), ['--remote-debugging-port=0'], {
  env: { ...process.env, XDG_CONFIG_HOME: profile },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true, // its own process group, so nothing outlives a failed check
})
for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (log += chunk))
child.on('error', (err) => (log += err))
const exited = new Promise((done) => child.once('close', (code, signal) => done((exit = signal ?? code))))

async function until(what, check, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    const value = await check()
    if (value) return value
    if (exit !== null) break
  }
  throw new Error(exit === null ? `Timed out waiting for ${what}` : `Exited (${exit}) before ${what}`)
}

/** Sandboxed renderers of this process group, as [pid, seccomp mode, pid namespace depth]. */
function renderers() {
  const found = []
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const pgrp = Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ')[2])
      if (pgrp !== child.pid || !readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer')) continue
      const status = readFileSync(`/proc/${pid}/status`, 'utf8')
      found.push([pid, status.match(/^Seccomp:\s*(\d)/m)[1], status.match(/^NSpid:\s*(.+)$/m)[1].split(/\s+/).length])
    } catch {
      // The process ended while it was being read.
    }
  }
  return found
}

try {
  if (expectRefusal) {
    await until('the sandbox message', () => /can.t start safely/.test(log))
    // It then waits on its dialog. Watch long enough that a page opening behind it is caught.
    for (const end = Date.now() + 6000; Date.now() < end; await sleep(100)) {
      if (renderers().length) throw new Error('A page started without the sandbox')
      if (exit !== null) throw new Error(`Exited (${exit}) without waiting for its dialog`)
    }
    console.log('ok: refused to start without the sandbox')
  } else {
    const ws = await until('DevTools', () => log.match(/DevTools listening on (ws:\S+)/)?.[1])
    const page = await until('the app page', async () =>
      (await (await fetch(`http://${new URL(ws).host}/json`)).json()).find((t) => t.url.startsWith('app://knowiz/')))
    const socket = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((done, fail) => Object.assign(socket, { onopen: done, onerror: fail }))
    let id = 0
    const call = (method, params = {}) => new Promise((done, fail) => {
      const n = ++id
      const timer = setTimeout(() => fail(new Error(`${method} timed out`)), 15_000)
      socket.addEventListener('message', function reply({ data }) {
        const message = JSON.parse(data)
        if (message.id !== n) return
        clearTimeout(timer)
        socket.removeEventListener('message', reply)
        message.error ? fail(new Error(message.error.message)) : done(message.result)
      })
      socket.send(JSON.stringify({ id: n, method, params }))
    })
    const evaluate = async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
    await until('the home screen', () => evaluate(`!!document.querySelector('[data-nav="settings"]') && !!document.querySelector('textarea, input')`))
    const sandboxed = renderers()
    if (!sandboxed.length || sandboxed.some(([, seccomp, depth]) => seccomp !== '2' || depth < 2)) {
      throw new Error(`Renderer is not sandboxed: ${JSON.stringify(sandboxed)}`)
    }
    if (screenshot) {
      const { data } = await call('Page.captureScreenshot', { format: 'png' })
      writeFileSync(screenshot, Buffer.from(data, 'base64'))
    }
    // Closing the only window quits on Linux.
    await evaluate('void setTimeout(() => window.close(), 100)')
    await Promise.race([exited, sleep(10_000)])
    if (exit !== 0) throw new Error(exit === null ? 'Still running after its window closed' : `Exited with ${exit}`)
    if (!existsSync(join(profile, 'knowiz'))) throw new Error(`Unexpected profile directory: ${readdirSync(profile)}`)
    console.log(`ok: rendered, sandboxed ${JSON.stringify(sandboxed)}, exited cleanly`)
  }
} catch (err) {
  console.error(log.trim())
  console.error(`smoke test failed: ${err.message}`)
  process.exitCode = 1
} finally {
  try { process.kill(-child.pid, 'SIGKILL') } catch { /* already gone */ }
  await Promise.race([exited, sleep(3000)])
  rmSync(profile, { recursive: true, force: true })
}
