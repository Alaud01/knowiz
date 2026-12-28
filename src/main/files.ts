import { randomUUID } from 'node:crypto'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Replace a private file in one step, so a crash or full disk leaves the previous copy intact. */
export function writeAtomic(path: string, text: string) {
  const temp = join(dirname(path), randomUUID() + '.tmp')
  try {
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}
