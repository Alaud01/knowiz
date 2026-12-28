// Records the published examples from the real app: one topic, one paper set, three views.
// See landing/README.md. Preloaded into Knowiz with `electron -r`, so nothing in the app changes.
const { app, dialog, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')

// Electron would show an uncaught error in a dialog and wait.
const fail = (message) => {
  console.error(message)
  process.exit(1)
}

const topic = process.env.EXAMPLE_TOPIC
if (!topic || !process.env.EXAMPLE_DIR) fail('Set EXAMPLE_TOPIC and EXAMPLE_DIR')
const out = path.resolve(process.env.EXAMPLE_DIR)
const run = { topic, provider: process.env.EXAMPLE_PROVIDER || 'demo', maxPapers: Number(process.env.EXAMPLE_PAPERS) || 24 }

// Only use a directory this script created, for this same run. A real Knowiz profile never has
// the marker, however its path is written, so your own notebooks cannot be read or changed.
const marker = path.join(out, 'example-run.json')
fs.mkdirSync(out, { recursive: true })
if (fs.existsSync(marker)) {
  if (fs.readFileSync(marker, 'utf8') !== JSON.stringify(run)) fail(`${out} holds a different example. Choose a new EXAMPLE_DIR.`)
} else {
  if (fs.readdirSync(out).length) fail(`${out} is not empty. Choose a new EXAMPLE_DIR.`)
  fs.writeFileSync(marker, JSON.stringify(run))
}
const profile = path.join(out, 'profile')
fs.mkdirSync(profile, { recursive: true })
if (fs.realpathSync(profile) !== path.join(fs.realpathSync(out), 'profile')) fail(`${profile} is a link to somewhere else. Choose a new EXAMPLE_DIR.`)
app.setPath('userData', profile)
app.commandLine.appendSwitch('force-device-scale-factor', '2')
// Keep drawing when other windows cover this one.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
nativeTheme.themeSource = 'light'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const settings = path.join(profile, 'settings.json')
if (!fs.existsSync(settings))
  fs.writeFileSync(settings, JSON.stringify({ provider: run.provider, localToolSelected: true, useCodexProfile: false, maxPapers: run.maxPapers }))

let exportTo
dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportTo })

app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', () => record(win).catch((e) => { console.error(e); app.exit(1) }))
})

// An exported Brief keeps the theme it was exported in. On the website it should follow the
// reader's instead, so repeat the app's own dark colours for readers who use dark mode.
function followReader(file) {
  const html = fs.readFileSync(file, 'utf8')
  const dark = html.match(/(?:^|\n)\.dark \{([^}]*)\}/)
  if (!dark || !html.includes('</style></head>')) throw new Error('The exported Brief has no dark colours')
  fs.writeFileSync(file, html.replace('</style></head>', () => `\n@media (prefers-color-scheme: dark) { :root {${dark[1]}} }</style></head>`))
}

async function record(win) {
  const js = (s) => win.webContents.executeJavaScript(s)
  const until = async (test, minutes, label) => {
    for (let i = 0; i < minutes * 60; i++) {
      if (await js(test)) return
      await wait(1000)
    }
    throw new Error('Timed out: ' + label)
  }
  const click = (selector) => js(`{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.offsetWidth);if(!e)throw new Error(${JSON.stringify('Missing ' + selector)});e.click()}0`)
  // capturePage can return a stale frame while the window is covered. This renders a new one.
  win.webContents.debugger.attach()
  const shot = async (name) => {
    const { data } = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(data, 'base64'))
  }
  const saved = () => {
    const dir = path.join(profile, 'runs')
    if (!fs.existsSync(dir)) return []
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
  }

  win.setContentSize(1280, 800)
  await until(`!!document.querySelector('textarea')`, 1, 'home')
  const finished = () => saved().find((s) => ['"nodes"', '"readingPath"', '"cells"'].every((k) => s.includes(k)))
  const complete = () => Boolean(finished())
  if (complete()) {
    // Reopen finished research to retake the pictures without running it again.
    await until(`!!document.querySelector('[data-sources]')`, 1, 'saved topic')
    await click('[data-sources]')
  } else {
    await js(`{const i=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(i,${JSON.stringify(topic)});i.dispatchEvent(new Event('input',{bubbles:true}))}0`)
    await wait(300)
    await js(`document.querySelector('textarea').form.requestSubmit()`)
  }
  for (let i = 0; ; i++) {
    if (complete()) break
    if (i > 1500) { await shot('failed'); throw new Error('Timed out: research') }
    if (i % 30 === 0) console.log(topic, i + 's', (await js(`document.body.innerText.slice(0,240)`)).replace(/\s+/g, ' '))
    await wait(1000)
  }
  await wait(3000)
  for (const theme of ['light', 'dark'])
  for (const view of ['atlas', 'brief', 'matrix']) {
    if (view === 'atlas') {
      // The app follows the system appearance, so this switches it the way a Mac would.
      nativeTheme.themeSource = theme
      await until(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`, 1, theme + ' theme')
      await wait(1000)
    }
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: { atlas: '1', brief: '2', matrix: '3' }[view], modifiers: ['meta'] })
    await wait(view === 'atlas' ? 9000 : 2500)
    if (view === 'atlas') {
      await click('[aria-label="Fit graph"],[title="Fit graph"]')
      await wait(2000)
      const drawn = await js(`{const c=document.querySelector('canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)n+=d[i]>0;n}`)
      if (drawn < 2000) throw new Error('The Atlas graph is blank')
    }
    await shot(theme === 'dark' ? view + '-dark' : view)
    if (view === 'atlas' || theme === 'dark') continue
    exportTo = path.join(out, view === 'brief' ? 'brief.html' : 'matrix.csv')
    await click(view === 'brief' ? '[aria-label="Export"],[title="Export"]' : '[aria-label="CSV"],[title="CSV"]')
    await wait(1500)
    if (view === 'brief') followReader(exportTo)
  }
  fs.writeFileSync(path.join(out, 'run.json'), finished())
  console.log('done', topic, fs.readdirSync(out))
  app.exit(0)
}
