import { isIP } from 'node:net'
import type { AccessResult } from '@shared/types'
import { doiPath } from '../shared/doi'

export function libKeyUrl(raw: unknown, libraryId?: string) {
  const path = doiPath(raw)
  if (!path) return null
  if (libraryId === undefined) return 'https://libkey.io/' + path
  if (!/^[1-9]\d{0,9}$/.test(libraryId)) return null
  return `https://libkey.io/libraries/${libraryId}/${path}`
}

// Lookups return a destination only. Explicit Library downloads separately
// validate and pin each network destination.
function destination(value: unknown) {
  if (typeof value !== 'string' || value.length > 4000 || !/^https:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/\.$/, '')
    if (url.username || url.password || url.port || url.href.length > 4000 ||
        !host.includes('.') || isIP(host) || /\.(?:localhost|local|internal)$/i.test(host)) return null
    return url.href
  } catch {
    return null
  }
}

const pending = new Map<string, Promise<AccessResult>>()

export async function lookup(raw: unknown, email: string): Promise<AccessResult> {
  const path = doiPath(raw)
  if (!path || !email) return 'error'
  const url = new URL('https://api.unpaywall.org/v2/' + path)
  url.searchParams.set('email', email)
  const existing = pending.get(url.href)
  if (existing) return existing
  if (pending.size >= 3) return 'busy'
  const request = requestCopy(url, path)
  pending.set(url.href, request)
  try {
    return await request
  } finally {
    pending.delete(url.href)
  }
}

async function requestCopy(url: URL, path: string): Promise<AccessResult> {
  try {
    const response = await fetch(url, {
      redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/json' },
    })
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => {})
      return response.status === 404 ? 'missing' : response.status === 429 ? 'limited' : 'error'
    }
    // Bound decompressed bytes even for chunked responses.
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let size = 0
    let json = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 1024 * 1024) return 'error'
        json += decoder.decode(value, { stream: true })
      }
    } finally {
      void reader.cancel().catch(() => {})
    }
    const data = JSON.parse(json + decoder.decode())
    if (doiPath(data?.doi)?.toLowerCase() !== path.toLowerCase()) return 'error'
    if (data.is_oa === false) return 'missing'
    if (data.is_oa !== true) return 'error'
    const best = data.best_oa_location
    const href = destination(best?.url_for_pdf) ?? destination(best?.url) ?? destination(best?.url_for_landing_page)
    return href ? { href } : 'missing'
  } catch {
    // Fetch errors can contain the contact address.
    return 'error'
  }
}
