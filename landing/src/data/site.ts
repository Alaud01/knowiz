export const REPO = 'https://github.com/Alaud01/knowiz'

/** Site-relative path that respects BASE_PATH. */
export const to = (path = '') => import.meta.env.BASE_URL.replace(/\/?$/, '/') + path

/** Files a release can include, named as electron-builder writes them. */
export const files = {
  arm64: { label: 'Mac with Apple silicon', name: 'Knowiz-arm64.dmg' },
  x64: { label: 'Mac with Intel', name: 'Knowiz-x64.dmg' },
  deb: { label: 'Ubuntu and Debian', name: 'Knowiz-amd64.deb' },
  appimage: { label: 'Other Linux', name: 'Knowiz-x86_64.AppImage' },
}

export interface Release {
  version: string // tag without the "v"
  date: string // YYYY-MM-DD
  builds: { file: keyof typeof files; sha256: string }[]
}

/**
 * The current release, or null while Knowiz can only be run from source.
 * After following RELEASING.md, fill this in with the published files and the site links to them:
 *
 *   { version: '1.0.0', date: '2027-01-15', builds: [{ file: 'arm64', sha256: '…' }, { file: 'deb', sha256: '…' }] }
 */
const current: Release | null = null

// Widened so pages can handle both cases whichever one is set.
export const release = current as Release | null

export const requirements = 'macOS 13 or later, or 64-bit Intel or AMD Linux'
export const fileUrl = (version: string, file: keyof typeof files) => `${REPO}/releases/download/v${version}/${files[file].name}`
