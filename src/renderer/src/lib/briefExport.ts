const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

// The app's own policy does not travel with an exported file. Without this one, an image or
// other remote resource named in model-written Markdown would load when the file is opened.
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"

/** A standalone page for an exported Brief. `body` is markup the app rendered itself. */
export function briefDocument({ title, theme, css, body }: { title: string; theme: string; css: string; body: string }) {
  return `<!doctype html><html class="${escapeHtml(theme)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${css} body{user-select:text} .no-export{display:none!important}</style></head><body><main style="max-width:760px;margin:0 auto;padding:48px 20px">${body}</main></body></html>`
}
