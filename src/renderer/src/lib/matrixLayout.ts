// Keep short fields compact and give summaries the remaining reading space.
// Only the visible prefix expands to the right edge. Other columns scroll.
const columnWidths: Record<string, number> = {
  tldr: 300, studyType: 132, methods: 158, algorithms: 158, datasets: 172, metrics: 152,
}

const listColumns = new Set(['methods', 'algorithms', 'datasets', 'metrics'])

export function formatCell(id: string, text = '—') {
  return listColumns.has(id) ? text.replaceAll(' · ', '\n') : text
}

export function fitColumns(width: number, ids: string[]) {
  const paper = Math.min(340, Math.max(226, Math.round(width * 0.22)))
  const sizes = [paper, ...ids.map(id => Object.hasOwn(columnWidths, id) ? columnWidths[id] : 232)]
  let remaining = width - paper
  let end = 1
  while (end < sizes.length && remaining >= sizes[end]) remaining -= sizes[end++]
  if (end === 1 && ids.length) return sizes
  for (let i = 0; i < end && remaining > 0; i++) {
    const extra = Math.floor(remaining / (end - i))
    sizes[i] += extra
    remaining -= extra
  }
  return sizes
}
