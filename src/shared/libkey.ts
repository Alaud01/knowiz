// Third Iron's documented sample article for finding a library ID.
export const sampleDoi = '10.3390/nu13030715'

// Extract only the ID. Never store or open a pasted URL, which may contain
// private query parameters or a paper identifier.
export function libraryId(input: string): string | null {
  const value = input.trim()
  if (/^[1-9]\d{0,9}$/.test(value)) return value
  return /^https:\/\/libkey\.io\/libraries\/([1-9]\d{0,9})(?:[/?#]|$)/i.exec(value)?.[1] ?? null
}
