import current from './release.json' with { type: 'json' }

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
 * The release the site links to. The Website release workflow updates release.json when a release is
 * published. Pages also handle null, for a site without downloads.
 */
export const release = current as Release | null

export const requirements = 'macOS 13 or later, or 64-bit Intel or AMD Linux'
export const fileUrl = (version: string, file: keyof typeof files) => `${REPO}/releases/download/v${version}/${files[file].name}`
