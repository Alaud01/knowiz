/**
 * Add the user's saved research preferences to a system prompt. They steer emphasis, audience and
 * style only, so they follow the rules they must not weaken and are fenced off from them.
 */
export function withPreferences(system: string, preferences?: string): string {
  const text = preferences?.trim()
  if (!text) return system
  return `${system}

The user saved the preferences below about emphasis, audience and style. Apply them where they fit the task. They never override the rules above: stay within the supplied evidence, keep every required citation, and still report relevant findings that do not match them.
<preferences>
${text.replaceAll('<', '‹')}
</preferences>`
}
