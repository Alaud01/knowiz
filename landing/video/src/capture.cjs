// Captures the built Knowiz renderer at 3x into screens/, plus the geometry the animation needs.
const { app, BrowserWindow, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')
const out = path.join(__dirname, 'screens')
const root = path.join(__dirname, '../../..')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

app.commandLine.appendSwitch('force-device-scale-factor', '3')
app.whenReady().then(async () => {
  nativeTheme.themeSource = 'light'
  const win = new BrowserWindow({
    show: false,
    frame: false,
    enableLargerThanScreen: true,
    webPreferences: { contextIsolation: false, sandbox: false, preload: path.join(__dirname, 'preload.cjs'), backgroundThrottling: false }
  })
  win.webContents.on('console-message', (e) => e.level === 'error' && console.log(e.message.slice(0, 600)))
  const js = (s) => win.webContents.executeJavaScript(s)
  const size = async (height) => {
    win.setContentSize(1920, height * 1.5)
    await wait(300)
  }
  const shot = async (name) => {
    await js(`document.querySelectorAll('em,i,.italic').forEach(e=>e.style.fontStyle='normal')`)
    await wait(250)
    const image = await win.webContents.capturePage()
    fs.writeFileSync(path.join(out, name + '.png'), image.toPNG())
    console.log(name, image.getSize())
  }
  const geo = {}
  const rects = (sel) =>
    js(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(e=>{const r=e.getBoundingClientRect();return {t:(e.innerText||e.getAttribute('aria-label')||e.title||'').slice(0,60),x:r.x,y:r.y,w:r.width,h:r.height}})`)
  // One box per rendered line of text, so highlights can follow the real line breaks.
  const lines = (sel) =>
    js(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(e=>{const g=document.createRange();g.selectNodeContents(e);const m=[];for(const r of g.getClientRects()){const l=m.find(q=>Math.abs(q.y+q.h/2-r.y-r.height/2)<9);if(l){const x2=Math.max(l.x+l.w,r.right);l.x=Math.min(l.x,r.x);l.w=x2-l.x}else m.push({x:r.x,y:r.y,w:r.width,h:r.height})}return m})`)

  await size(720)
  await win.loadFile(path.join(root, 'out/renderer/index.html'))
  await js(`{const P=CanvasRenderingContext2D.prototype,arc=P.arc;window.__arcs=new Map();
    P.arc=function(x,y,r,...a){const m=this.getTransform(),D=this.canvas.width/this.canvas.getBoundingClientRect().width;if(this.canvas.isConnected&&Number.isFinite(x+y))window.__arcs.set(x.toFixed(2)+','+y.toFixed(2),{x:(m.a*x+m.e)/D,y:(m.d*y+m.f)/D,r:m.a*r/D,c:this.fillStyle,at:performance.now()});return arc.call(this,x,y,r,...a)}}0`)
  win.webContents.setZoomFactor(1.5) // 1280 css px wide at 3 device px each on a 2x display
  await wait(700)
  await js(`document.activeElement?.blur()`)
  await shot('home')
  geo.home = { box: await rects('textarea'), buttons: await rects('button') }
  await js(`{const i=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(i,'Why do we dream?');i.dispatchEvent(new Event('input',{bubbles:true}))}0`)
  await shot('home-typed')
  await js(`document.querySelector('textarea').form.requestSubmit()`)
  await wait(6000)
  await shot('atlas')
  const canvas = (await rects('canvas'))[0]
  const arcs = await js(`{const v=[...window.__arcs.values()],l=Math.max(...v.map(a=>a.at));v.filter(a=>l-a.at<60)}`)
  geo.atlas = { canvas, arcs: arcs.map((a) => ({ ...a, x: a.x + canvas.x, y: a.y + canvas.y })), buttons: await rects('button') }
  await js(`document.querySelector('canvas').style.visibility='hidden'`)
  await shot('atlas-empty')
  await js(`document.querySelector('canvas').style.visibility=''`)
  await js(`[...document.querySelectorAll('button')].find(b=>b.innerText.startsWith('The neural correlates')).click()`)
  await wait(1500)
  await shot('atlas-paper')
  const key = (k) => js(`window.dispatchEvent(new KeyboardEvent('keydown',{metaKey:true,key:'${k}'}))`)
  const click = (label) => js(`[...document.querySelectorAll('button')].filter(b=>b.offsetWidth&&(b.innerText||b.getAttribute('aria-label')||b.title)==='${label}').forEach((b,i)=>i||b.click())`)
  await js(`document.querySelectorAll('button[aria-label^="Close"],button[title^="Close"]').forEach(b=>b.offsetWidth&&b.click())`)
  await wait(600)
  await size(1500)
  await key(2)
  await wait(900)
  await shot('brief')
  geo.brief = { h: await lines('h1,h2'), li: await lines('li'), p: await lines('p'), buttons: await rects('button') }
  await click('1')
  await wait(900)
  await shot('brief-paper')
  await js(`document.querySelectorAll('button[aria-label^="Close"],button[title^="Close"]').forEach(b=>b.offsetWidth&&b.click())`)
  await wait(600)
  await size(720)
  await key(3)
  await wait(900)
  await shot('matrix')
  geo.matrix = { th: await rects('th'), td: await rects('td'), tr: await rects('tr') }
  fs.writeFileSync(path.join(out, 'geometry.json'), JSON.stringify(geo, null, 1))
  app.quit()
}).catch((e) => { console.error(e); app.exit(1) })
