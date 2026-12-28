import { z } from 'zod'
import type { AppVersion } from '@shared/types'
import { getJson } from './sources/http'

// Tells the user about new Knowiz releases. It only reads the version number: nothing is downloaded
// or installed, because the Mac app is not signed with a Developer ID and could not verify an update.

const REPO = 'Alaud01/knowiz'
const HOUR = 60 * 60 * 1000
const release = z.object({ tag_name: z.string().regex(/^v\d{1,6}\.\d{1,6}\.\d{1,6}$/) })

/** Whether version `a` is later than `b`. Both are plain `1.2.3` versions. */
export function newer(a: string, b: string) {
  const [x, y] = [a, b].map((version) => version.split('.').map(Number))
  const i = x.findIndex((part, index) => part !== y[index])
  return i >= 0 && x[i] > y[i]
}

/** The page with the downloads for a version. */
export const releasePage = (version: string | null) => `https://github.com/${REPO}/releases/${version ? `tag/v${version}` : 'latest'}`

interface Deps {
  current: string
  onChange: (version: AppVersion) => void
  /** GitHub leaves drafts and pre-releases out of `latest`. */
  load?: () => Promise<unknown>
}

export function watchReleases({ current, onChange, load = () => getJson(`https://api.github.com/repos/${REPO}/releases/latest`) }: Deps) {
  let latest: string | null = null
  let checkedAt: number | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const version = (): AppVersion => ({ current, latest })
  const show = (next: string | null) => {
    if (next === latest) return
    latest = next
    onChange(version())
  }
  const find = async () => {
    const found = release.parse(await load()).tag_name.slice(1)
    return newer(found, current) ? found : null
  }
  // Looks every hour whether a day has passed. A single long timer would stand still while the
  // computer sleeps, and this also retries a check that failed offline.
  const tick = () => {
    if (checkedAt !== null && Date.now() - checkedAt < 24 * HOUR) return
    const started = timer
    find().then((next) => {
      if (timer !== started) return // turned off meanwhile
      checkedAt = Date.now()
      show(next)
    }, () => {})
  }

  return {
    version,
    /** Check now because the user asked. Fails if GitHub can't be reached. */
    async check() {
      show(await find())
      return version()
    },
    /** Turn the checks at launch and about once a day on or off. */
    setAutomatic(on: boolean) {
      if (on === (timer !== null)) return
      if (on) {
        timer = setInterval(tick, HOUR)
        tick()
      } else {
        clearInterval(timer!)
        timer = null
        checkedAt = null
        show(null)
      }
    },
  }
}
