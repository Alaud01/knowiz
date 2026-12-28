/**
 * Cloudflare serves static files whole and ignores Range, and browsers cannot jump around a video without it.
 * Answers a request for one range from the full file. Anything else gets the full file, as the HTTP spec allows.
 */
export const serveRange = async (request: Request, assets: { fetch(request: Request): Promise<Response> }) => {
  const file = await assets.fetch(request)
  if (file.status !== 200) return file

  const headers = new Headers(file.headers)
  headers.set('Accept-Ranges', 'bytes')
  const full = () => new Response(file.body, { status: 200, headers })

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') ?? '')
  const ifRange = request.headers.get('If-Range')
  if (request.method !== 'GET' || !range || (!range[1] && !range[2])) return full()
  if (ifRange && ifRange !== file.headers.get('ETag')) return full()
  if (range[1] && range[2] && Number(range[2]) < Number(range[1])) return full()

  const bytes = await file.arrayBuffer()
  const size = bytes.byteLength
  // "bytes=-500" means the last 500 bytes.
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start >= size) {
    headers.set('Content-Range', `bytes */${size}`)
    headers.delete('Content-Length')
    return new Response(null, { status: 416, headers })
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  headers.set('Content-Length', String(end - start + 1))
  return new Response(bytes.slice(start, end + 1), { status: 206, headers })
}
