// Only the published source link is available outside Electron.
export const api = {
  openExternal(url) {
    if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
  },
}
