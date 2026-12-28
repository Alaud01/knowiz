/**
 * Quote one CSV field. Text that a spreadsheet would run as a formula gets a leading apostrophe,
 * including when whitespace, invisible or full-width characters hide the trigger (OWASP CSV injection).
 */
export function csvField(value: string | number | null | undefined) {
  const text = String(value ?? '')
  const prefix = typeof value === 'string' && /^[\s\p{Cf}\p{Cc}]*[=+@\-＝＋＠－]/u.test(text) ? "'" : ''
  return `"${prefix}${text.replaceAll('"', '""')}"`
}
