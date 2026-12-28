// Browser entry for the static examples. Keep the exported article as real
// HTML and restore its interactive controls from the matching Matrix rows.
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Paper, PaperInsight } from '@shared/types'
import { BriefPaper } from './components/BriefPaper'
import { ContentsRail } from './components/BriefContents'
import { CiteChip } from './components/CiteChip'

const rows: Record<string, string>[] = JSON.parse(document.getElementById('papers')!.textContent!)
const list = (value: string) => !value || value === '—' ? [] : value.split(' · ')
const papers: Paper[] = rows.map((row, i) => ({
  id: String(i + 1), title: row.Title, year: Number(row.Year) || null,
  venue: row.Venue, url: row.URL, citationCount: Number(row.Citations),
  authors: row.Authors.split(', ').map((name, index) => ({ name, id: String(index) })),
  source: 'library', abstract: '', openAlexId: null, doi: null, pdfUrl: null, concepts: [], references: [],
}))
const insights: PaperInsight[] = rows.map((row, i) => ({
  paperId: papers[i].id, studyType: row['Study type'], tldr: row['TL;DR'], problem: row.Problem,
  methods: list(row.Methodology), algorithms: list(row['Algorithms / models']),
  datasets: list(row.Data), metrics: list(row.Metrics),
  findings: list(row['Key findings']), limitations: list(row.Limitations),
}))

const article = document.querySelector('article')!
const sections = Array.from(article.querySelectorAll('section[id]'), section => ({
  id: section.id, label: section.querySelector('h2')!.textContent!,
}))
const chips: { host: HTMLElement; paper: Paper }[] = []
const links = new Map<HTMLButtonElement, Paper>()
for (const button of article.querySelectorAll('button')) {
  const text = button.textContent!.trim()
  if (/^\d+$/.test(text)) {
    const host = document.createElement('span')
    button.replaceWith(host)
    chips.push({ host, paper: papers[Number(text) - 1] })
  } else {
    // A reading path rank is not a paper number.
    const title = button.querySelector('.leading-snug')?.textContent ?? text
    const paper = papers.find(p => p.title === title)
    if (paper) links.set(button, paper)
  }
}

function Reader() {
  const [paper, setPaper] = useState<Paper | null>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const articleRef = useRef(article)
  useLayoutEffect(() => {
    scroll.current!.append(article)
    for (const [button, item] of links) button.onclick = () => setPaper(item)
  }, [])
  useLayoutEffect(() => {
    if (paper) dialog.current!.showModal()
  }, [paper])

  async function dismiss() {
    const pane = dialog.current!
    if (pane.classList.contains('closing')) return
    pane.classList.add('closing')
    await Promise.allSettled(pane.getAnimations().map(animation => animation.finished))
    pane.close()
    pane.classList.remove('closing')
    setPaper(null)
  }

  return (
    <>
      {!paper && <ContentsRail items={sections} article={articleRef} papers={papers} onPaper={setPaper} />}
      <div ref={scroll} className="min-w-0 flex-1 overflow-y-auto fade-scroll-top scroll-smooth centered-scroll" />
      {chips.map(({ host, paper }, i) => createPortal(
        <CiteChip paper={paper} label={paper.id} onOpen={() => setPaper(paper)} />, host, String(i),
      ))}
      <dialog ref={dialog} aria-label={paper?.title}
        onCancel={event => { event.preventDefault(); dismiss() }}
        onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
        {paper && <BriefPaper paper={paper} sourceLabel={`Paper ${paper.id}`} insight={insights[Number(paper.id) - 1]} onClose={dismiss} />}
      </dialog>
    </>
  )
}

const main = document.querySelector('main')!
main.removeAttribute('style')
main.className = 'brief-reader relative flex h-full'
createRoot(main).render(<Reader />)
