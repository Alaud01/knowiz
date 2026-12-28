import { app } from 'electron'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { writeAtomic } from './files'

// Opening Knowiz at login. The operating system owns this choice (users can change it in their
// system settings too), so it is always read back from there and never kept in settings.json.

/** Marks a launch made by the Linux autostart entry. */
export const BACKGROUND_ARG = '--background'

function autostartFile() {
  const config = process.env.XDG_CONFIG_HOME
  return join(config && isAbsolute(config) ? config : join(homedir(), '.config'), 'autostart', 'knowiz.desktop')
}

/** Quote a path for a desktop entry's Exec key (Desktop Entry Specification, "The Exec key"). */
export function execArg(path: string) {
  // Reserved characters are escaped inside the quotes, then backslashes again for the string value.
  return `"${path.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`
}

/** An AppImage runs from a temporary mount. APPIMAGE is the file the user keeps. */
const launcher = () => process.env.APPIMAGE || process.execPath

const command = () => `${execArg(launcher())} ${BACKGROUND_ARG}`
/** Records the command Knowiz wrote, to tell it from one the user put in its place. */
const OWN_COMMAND = 'X-Knowiz-Exec'

function entry() {
  return `[Desktop Entry]\nType=Application\nName=Knowiz\nComment=Run scheduled research updates\nExec=${command()}\nTerminal=false\n${OWN_COMMAND}=${command()}\n`
}

function readEntry() {
  try {
    return readFileSync(autostartFile(), 'utf8')
  } catch {
    return null
  }
}

/** Desktop tools switch an entry off by editing it rather than deleting it. */
const enabled = (text: string | null) => text !== null && !/^\s*(Hidden\s*=\s*true|X-GNOME-Autostart-enabled\s*=\s*false)\s*$/im.test(text)

/** Whether Knowiz opens at login, or null where it cannot be set (development builds). */
export function opensAtLogin(): boolean | null {
  if (!app.isPackaged) return null
  if (process.platform === 'darwin') return app.getLoginItemSettings().openAtLogin
  if (process.platform === 'linux') return enabled(readEntry())
  return null
}

/** Change it and return what the system now reports. */
export function setOpensAtLogin(on: boolean): boolean | null {
  if (!app.isPackaged) return null
  if (process.platform === 'darwin') app.setLoginItemSettings({ openAtLogin: on })
  else if (process.platform === 'linux') {
    const file = autostartFile()
    if (on) {
      mkdirSync(join(file, '..'), { recursive: true })
      writeAtomic(file, entry())
    } else rmSync(file, { force: true })
  }
  return opensAtLogin()
}

/**
 * Point an existing entry at this copy, in case the AppImage was moved or replaced. Only a command
 * Knowiz wrote is changed: users and desktop tools may have added keys or a launcher of their own.
 */
export function refreshLoginEntry() {
  if (!app.isPackaged || process.platform !== 'linux') return
  try {
    const current = readEntry()
    if (current === null || !enabled(current)) return
    const lines = current.split('\n')
    const own = lines.find((line) => line.startsWith(OWN_COMMAND + '='))?.slice(OWN_COMMAND.length + 1)
    if (!own || own === command() || !lines.includes('Exec=' + own)) return
    const next = lines.map((line) => line === 'Exec=' + own ? 'Exec=' + command() : line === `${OWN_COMMAND}=${own}` ? `${OWN_COMMAND}=${command()}` : line)
    writeAtomic(autostartFile(), next.join('\n'))
  } catch (error) {
    console.warn('Could not refresh the autostart entry.', error)
  }
}

/** This launch came from login, not from the user opening the app. */
export function openedAtLogin() {
  if (!app.isPackaged) return false
  if (process.platform === 'darwin') return app.getLoginItemSettings().wasOpenedAtLogin
  return process.argv.includes(BACKGROUND_ARG)
}
