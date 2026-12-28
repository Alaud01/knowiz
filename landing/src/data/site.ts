export const REPO = 'https://github.com/Alaud01/knowiz'

/** Site-relative path that respects BASE_PATH. */
export const to = (path = '') => import.meta.env.BASE_URL.replace(/\/?$/, '/') + path

/** Files a release can include, named as electron-builder writes them. */
export const files = {
  arm64: { system: 'Mac', label: 'Apple silicon', hint: 'M1 chip or later', name: 'Knowiz-arm64.dmg' },
  x64: { system: 'Mac', label: 'Intel', hint: 'Core or Xeon chip', name: 'Knowiz-x64.dmg' },
  deb: { system: 'Linux', label: 'Ubuntu and Debian', hint: '.deb package', name: 'Knowiz-amd64.deb' },
  appimage: { system: 'Linux', label: 'Other distributions', hint: '.AppImage, for Fedora and others', name: 'Knowiz-x86_64.AppImage' },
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
const current: Release | null = {
  version: '0.1.0',
  date: '2026-12-27',
  builds: [
    { file: 'arm64', sha256: '9a274becfe0ec05d9e24689c97e4458d366664e9c554dd2485be1bfa5335e09e' },
    { file: 'x64', sha256: '91c3ae1b6df545b65951920890c45a1e5831ff60dc1fb4447373ed56e465d73d' },
    { file: 'deb', sha256: 'b500d36b17a669d9061aa6453a1ecdc792a9f0f04a17903ed620038c77866762' },
    { file: 'appimage', sha256: '1d25a591ab798181f5ec7d78b231ea3f8c11fe548267090ad38624243850e5cf' },
  ],
}

// Widened so pages can handle both cases whichever one is set.
export const release = current as Release | null

export const requirements = 'macOS 13 or later, or 64-bit Intel or AMD Linux'
export const fileUrl = (version: string, file: keyof typeof files) => `${REPO}/releases/download/v${version}/${files[file].name}`
