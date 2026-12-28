import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { doiPath } from '../shared/doi'
import { maxPdf, newPaper, paperSchema } from './library'
import { toPaper } from './sources/openalex'

// Pin each TLS connection to a public IPv4 result. Recheck every redirect,
// omit ambient credentials, and never fall back to a local address.
export function publicUrl(value: string) {
  const u = new URL(value)
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !u.hostname.includes('.') ||
      isIP(u.hostname) || /\.(localhost|internal|local)\.?$/i.test(u.hostname) || u.href.length > 4096)
    throw new Error('Use a public HTTPS link without credentials.')
  return u
}

async function retrieve(url: URL, limit: number, signal: AbortSignal, redirects = 3): Promise<Buffer> {
  const resolved = await Promise.race([
    lookup(url.hostname, { family: 4 }),
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('Download timed out.')), { once: true })),
  ])
  if (ipaddr.parse(resolved.address).range() !== 'unicast') throw new Error('Invalid network destination.')
  signal.throwIfAborted()
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(url, { agent: false, family: 4, signal, lookup: (_host, _options, callback) => callback(null, resolved.address, 4),
      headers: { 'User-Agent': 'Knowiz/0.1' } }, resolve).on('error', reject)
  })
  if (response.statusCode !== 200) {
    response.destroy()
    if (redirects && [301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location)
      return retrieve(publicUrl(new URL(response.headers.location, url).href), limit, signal, redirects - 1)
    throw new Error('Download unavailable.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > limit) throw new Error('Download is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function download(value: string) {
  const data = await retrieve(publicUrl(value.replace(/^http:\/\/arxiv\.org\//, 'https://arxiv.org/')), maxPdf, AbortSignal.timeout(30000))
  if (data.toString('ascii', 0, 5) !== '%PDF-') throw new Error('No direct PDF.')
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.length)
}

export async function resolveLink(input: string) {
  const arxiv = /^(?:https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv:)([\w.-]+\/\d{7}|\d{4}\.\d{4,5})(v\d+)?(?:\.pdf)?$/i.exec(input)
  const doi = arxiv ? '10.48550/arXiv.' + arxiv[1] : input.replace(/^https?:\/\/(?:dx\.)?doi\.org\/|^doi:\s*/i, '')
  const path = doiPath(doi)
  if (!path) {
    const url = publicUrl(input)
    const p = newPaper(decodeURIComponent(url.pathname.split('/').pop() || url.hostname))
    p.url = url.href
    if (/\.pdf$/i.test(url.pathname)) p.pdfUrl = url.href
    return p
  }
  let paper = newPaper(doi)
  try {
    const data = await retrieve(new URL('https://api.openalex.org/works/https://doi.org/' + path), 2000000, AbortSignal.timeout(8000), 0)
    const parsed = paperSchema.safeParse(toPaper(JSON.parse(data.toString())))
    if (parsed.success && parsed.data.doi?.toLowerCase() === doi.toLowerCase()) paper = parsed.data
  } catch { /* A DOI still works as a bookmark when the metadata service is unavailable. */ }
  paper.doi = doi
  paper.url ??= 'https://doi.org/' + path
  if (arxiv) {
    paper.source = 'arxiv'
    paper.id = 'arxiv:' + arxiv[1]
    paper.url = 'https://arxiv.org/abs/' + arxiv[1] + (arxiv[2] ?? '')
    paper.pdfUrl = paper.url.replace('/abs/', '/pdf/')
  }
  return paper
}
