import { to } from './site'

/** Docs pages in reading order. Each name is a file in src/docs. */
export const groups = [
  { title: 'Start here', pages: ['getting-started'] },
  { title: 'Views', pages: ['atlas', 'brief', 'matrix'] },
  { title: 'Working with a topic', pages: ['library', 'chat', 'updates'] },
  { title: 'Connect', pages: ['mcp'] },
  { title: 'Reference', pages: ['settings', 'privacy'] },
]
export const order = groups.flatMap((group) => group.pages)

/** Getting started is the front page of the docs. */
export const docUrl = (name: string) => to(name === order[0] ? 'docs/' : `docs/${name}/`)

/** Fits rendered Markdown to the site: its base path, link arrows, scrolling tables and copyable code. */
export const polish = (html: string) =>
  html
    .replaceAll('href="/', `href="${to()}`)
    .replace(/(<a href="https?:[^>]*>)([\s\S]*?)<\/a>/g, '$1$2 ↗</a>')
    .replace(/<table>[\s\S]*?<\/table>/g, '<div class="table" tabindex="0" role="region" aria-label="Table">$&</div>')
    .replace(/<pre[^>]*><code(?: class="language-(\w+)")?>([\s\S]*?)\n?<\/code><\/pre>/g, (_, language, code) => {
      const [label, what] = /^(sh|bash|shell|zsh)$/.test(language) ? ['Terminal', 'commands'] : language === 'json' ? ['JSON', 'text'] : ['Prompt', 'text']
      return `<div class="terminal"><div>${label} <button type="button" data-copy>Copy ${what}</button></div><pre><code>${code}</code></pre></div>`
    })
