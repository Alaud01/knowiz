// Keep the DOI within the provider's path, even for older multi-segment suffixes.
export function doiPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 512) return null
  const doi = raw.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '')
  if (!/^10\.\d{4,9}\/[^\s\\%\p{C}]+$/u.test(doi)) return null
  const parts = doi.split('/')
  if (parts.some(part => !part || part === '.' || part === '..')) return null
  return parts.map(encodeURIComponent).join('/')
}
