import { useState } from 'react'
import { ArrowUp, Sparkles, ArrowUpRight } from 'lucide-react'
import type { Settings } from '@shared/types'
import { defaultSchedule, type FollowSchedule } from '@shared/follow'
import type { YearWindow } from '@shared/preferences'
import { RepeatControl, type Repeat } from './Follow'
import { YearSelect } from './SettingsSections'

const EXAMPLES = [
  'Retrieval-augmented generation for question answering',
  'Microplastics effects on human health',
  'Graph neural networks for drug discovery',
]

export function TopicPrompt({
  onSubmit,
  settings,
  onSettings,
  children,
}: {
  /** `schedule` is set when the user chose to repeat the research. */
  onSubmit: (topic: string, years: YearWindow, schedule?: FollowSchedule) => void
  settings: Settings | null
  onSettings: () => void
  children?: React.ReactNode
}) {
  const [topic, setTopic] = useState('')
  const [repeat, setRepeat] = useState<Repeat>('once')
  // Saved defaults can load after this page. Until the user picks something, keep following them.
  const [chosenSchedule, setSchedule] = useState<FollowSchedule | null>(null)
  const schedule = chosenSchedule ?? defaultSchedule(settings?.followDefaults)
  const [chosenYears, setYears] = useState<YearWindow | undefined>()
  const years = chosenYears === undefined ? settings?.recentYears ?? null : chosenYears
  const submit = (query = topic) => {
    if (!query.trim()) return
    onSubmit(query.trim(), years, repeat === 'once' ? undefined : { ...schedule, freq: repeat })
    setRepeat('once')
  }
  return (
    <div className="h-full overflow-y-auto fade-scroll-top centered-scroll">
      <div className="mx-auto w-full px-10 pb-16 max-w-[880px] pt-[clamp(24px,5vh,60px)]">
        <div>
          <h1 className="font-serif text-[clamp(28px,3vw,42px)] leading-tight">What would you like to research?</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-dim">
            One search builds an Atlas, a cited Brief and a Matrix from the same papers.
          </p>
        </div>
        <form
          className="mt-6 rounded-2xl border border-line bg-panel p-3 pb-2.5 pl-5 shadow-sm focus-within:border-accent/60"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <textarea
            autoFocus
            maxLength={500}
            rows={2}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            aria-label="Research question"
            placeholder="Enter a topic or research question…"
            className="block w-full resize-none bg-transparent py-2 text-[16px] outline-none placeholder:text-faint"
          />
          <RepeatControl repeat={repeat} schedule={schedule} onRepeat={setRepeat} onSchedule={setSchedule}>
            <YearSelect value={years} onChange={setYears}
              className={`cursor-pointer rounded-lg bg-transparent px-1.5 py-1 text-[13px] ${years === null ? 'text-dim hover:bg-raised' : 'font-medium text-accent'}`} />
            <button
              disabled={!topic.trim()}
              aria-label={repeat === 'once' ? 'Start research' : 'Research and repeat'}
              className="ml-auto flex h-10 items-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-ink disabled:bg-raised disabled:text-dim"
            >
              {repeat !== 'once' && 'Research & repeat'}
              <ArrowUp size={17} />
            </button>
          </RepeatControl>
        </form>
        {children}
        {!children && (
          <>
            <div className="mt-8 label">Try a topic</div>
            <div className="mt-2 divide-y divide-line">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  onClick={() => submit(ex)}
                  className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm text-dim hover:text-ink"
                >
                  {ex}
                  <ArrowUpRight size={14} className="shrink-0 text-faint" />
                </button>
              ))}
            </div>
          </>
        )}
        {settings?.provider === 'demo' && (
          <div className="mt-6 flex flex-wrap items-center gap-2 text-xs text-dim">
            <Sparkles size={14} />
            Demo mode uses keywords and live literature searches.
            <button onClick={onSettings} className="font-medium text-accent hover:underline">Choose an AI provider</button>
          </div>
        )}
      </div>
    </div>
  )
}
