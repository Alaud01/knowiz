import { setTimeout as sleep } from 'node:timers/promises'

const UA = 'Knowiz/0.1 (desktop research explorer)'

export async function getText(url: string, signal?: AbortSignal, retries = 2, timeoutMs = 20_000): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs)
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json, application/atom+xml;q=0.9, */*;q=0.5' },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (res.ok) {
      if (!res.body) return ''
      // Limit decompressed bytes even when the service omits Content-Length.
      const decoder = new TextDecoder()
      const reader = res.body.getReader()
      let size = 0
      let text = ''
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return text + decoder.decode()
          size += value.byteLength
          if (size > 16 * 1024 * 1024) throw new Error('Literature response exceeded 16 MiB.')
          text += decoder.decode(value, { stream: true })
        }
      } finally {
        void reader.cancel().catch(() => {})
      }
    }
    void res.body?.cancel().catch(() => {})
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const retryAfter = Number(res.headers.get('retry-after')) || 1.5 * (attempt + 1)
      await sleep(Math.min(retryAfter, 8) * 1000, undefined, { signal }) // a cancel must not wait out the back-off
      continue
    }
    throw new Error(`${new URL(url).host} responded ${res.status}`)
  }
}

export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  return JSON.parse(await getText(url, signal)) as T
}

export function normTitle(t: string): string {
  return t.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}
