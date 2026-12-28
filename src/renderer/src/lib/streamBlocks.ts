/**
 * Split Markdown that is still arriving into blocks that render the same on their own, so only
 * the last one is parsed again as text streams in. Lists, indented text and fenced code are kept
 * whole. Joining the blocks gives back the input.
 */
export function streamBlocks(markdown: string): string[] {
  const blocks: string[] = []
  let start = 0
  let position = 0
  let blank = false
  let list = false
  let fence = ''
  let fenceInList = false
  for (const line of markdown.split('\n')) {
    const flush = /^\S/.test(line)
    const item = /^(?:[-*+]|\d+[.)])(?:\s|$)/.test(line)
    // Text at the margin ends a list item, and with it any fence inside.
    if (fence && fenceInList && flush) {
      fence = ''
      list = false
    }
    if (fence) {
      const marker = (fenceInList ? /^\s*(`{3,}|~{3,})\s*$/ : /^ {0,3}(`{3,}|~{3,})\s*$/).exec(line)?.[1]
      if (marker?.startsWith(fence)) fence = ''
    } else {
      // A blank line ends a block unless what follows can still belong to it.
      if (blank && flush && !item) {
        blocks.push(markdown.slice(start, position))
        start = position
        list = false
      }
      if (/^(?:[>#]|`{3}|~{3})/.test(line)) list = false
      list ||= item
      const open = list ? /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/ : /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/
      fence = open.exec(line)?.[1] ?? ''
      fenceInList = !!fence && (item || (list && !flush))
    }
    blank = !line.trim()
    position += line.length + 1
  }
  blocks.push(markdown.slice(start))
  return blocks
}
