// Renders index.html frame by frame at 2x and encodes ../tour.mp4 and ../poster.webp.
// electron render.cjs                      full film
// electron render.cjs --stills 1,2.5 DIR   PNG stills at the given times
const { app, BrowserWindow } = require('electron')
const { spawn, execFileSync } = require('child_process')
const { once } = require('events')
const fs = require('fs')
const path = require('path')
const FPS = 60, SECONDS = 24, POSTER = 1.4
const at = process.argv.indexOf('--stills')
app.commandLine.appendSwitch('force-device-scale-factor', '2')
app.commandLine.appendSwitch('allow-file-access-from-files')

const encoder = (size, args) => {
  const p = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${size.width}x${size.height}`, '-r', String(FPS), '-i', '-', ...args], { stdio: ['pipe', 'inherit', 'inherit'] })
  return p
}
const scale = 'scale=1920:1080:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p'

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, frame: false, enableLargerThanScreen: true, width: 1920, height: 1080, webPreferences: { backgroundThrottling: false, webSecurity: false } })
  win.setContentSize(1920, 1080)
  win.webContents.on('console-message', (e) => e.level === 'error' && console.error(e.message))
  await win.loadFile(path.join(__dirname, 'index.html'))
  await win.webContents.executeJavaScript('window.ready.then(()=>1)')
  const grab = async (t) => {
    await win.webContents.executeJavaScript(`seek(${t})`)
    return win.webContents.capturePage()
  }
  if (at > 0) {
    for (const t of process.argv[at + 1].split(',')) fs.writeFileSync(path.join(process.argv[at + 2], `f${Number(t).toFixed(2).padStart(5, '0')}.jpg`), (await grab(+t)).resize({ width: 960 }).toJPEG(88))
    return app.quit()
  }
  let video
  for (let i = 0; i < FPS * SECONDS; i++) {
    const frame = await grab(i / FPS)
    video ??= encoder(frame.getSize(), ['-vf', scale, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-profile:v', 'high', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', path.join(__dirname, '../tour.mp4')])
    if (!video.stdin.write(frame.toBitmap())) await once(video.stdin, 'drain')
    if (i === Math.round(POSTER * FPS)) {
      const png = path.join(app.getPath('temp'), 'knowiz-poster.png')
      fs.writeFileSync(png, frame.resize({ width: 1920, quality: 'best' }).toPNG())
      execFileSync('cwebp', ['-quiet', '-q', '84', png, '-o', path.join(__dirname, '../poster.webp')])
    }
    if (i % 120 === 0) console.log(`${i / FPS}s`)
  }
  video.stdin.end()
  await once(video, 'close')
  app.quit()
}).catch((e) => { console.error(e); app.exit(1) })
