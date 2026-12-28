import { useEffect, useId, useState, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import type { Settings } from '@shared/types'
import { DAY_NAMES, FOLLOW_DEFAULTS, type FollowDefaults } from '@shared/follow'
import { MAX_DEFAULT_COLUMNS, MAX_PREFERENCES, SUGGESTED_COLUMNS, YEAR_WINDOWS, type YearWindow } from '@shared/preferences'
import { api } from '@/lib/api'
import { VersionCheck } from './AppVersion'
import { monthDays, notificationLabel, Segmented, Toggle } from './Follow'

export interface SectionProps {
  s: Settings
  update: (patch: Partial<Settings>) => Promise<boolean>
}

const card = 'divide-y divide-line rounded-xl border border-line bg-panel'
const field = 'w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] outline-none focus:border-accent/60'
const button = 'rounded-lg border border-line px-3 py-1.5 text-xs hover:border-accent/50 disabled:opacity-50'
const select = 'rounded-lg border border-line bg-bg px-2 py-1.5 text-[13px]'

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={'settings-' + id} aria-labelledby={'settings-' + id + '-title'} className="pt-10 first:pt-0">
      <h2 id={'settings-' + id + '-title'} tabIndex={-1} className="mb-4 font-serif text-[20px] outline-none">{title}</h2>
      {children}
    </section>
  )
}

/** A named setting with its control on the right. */
function SettingRow({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-[14rem] flex-1">
        <div className="text-sm font-medium">{title}</div>
        {sub && <div className="mt-0.5 text-xs leading-relaxed text-faint">{sub}</div>}
      </div>
      {children}
    </div>
  )
}

export const yearLabel = (years: YearWindow) => (years === null ? 'Any year' : years === 1 ? 'Last year' : `Last ${years} years`)

export function YearSelect({ value, onChange, className }: { value: YearWindow; onChange: (years: YearWindow) => void; className?: string }) {
  return (
    <select aria-label="Publication years" className={className} value={value ?? ''}
      onChange={(e) => onChange(YEAR_WINDOWS.find((y) => String(y) === e.target.value) ?? null)}>
      {[null, ...YEAR_WINDOWS].map((years) => <option key={years} value={years ?? ''}>{yearLabel(years)}</option>)}
    </select>
  )
}

export function Appearance({ s, update }: SectionProps) {
  return (
    <div className={card}>
      <SettingRow title="Theme" sub="System follows your computer’s light or dark appearance.">
        <Segmented label="Theme" value={s.theme} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(theme) => void update({ theme })} />
      </SettingRow>
      <SettingRow title="Text size" sub="Scales text and controls together.">
        <Segmented label="Text size" value={s.textSize} options={[['small', 'Small'], ['default', 'Default'], ['large', 'Large']]} onChange={(textSize) => void update({ textSize })} />
      </SettingRow>
    </div>
  )
}

function Preferences({ s, update }: SectionProps) {
  const [text, setText] = useState(s.researchPreferences)
  const id = useId()
  const changed = text.trim() !== s.researchPreferences
  return (
    <form className="px-4 py-3" onSubmit={async (e) => {
      e.preventDefault()
      const next = text.trim()
      // Keep anything typed while the save was in flight.
      if (await update({ researchPreferences: next })) setText((now) => (now.trim() === next ? next : now))
    }}>
      <label htmlFor={id} className="text-sm font-medium">Research preferences</label>
      <p id={id + '-help'} className="mt-0.5 text-xs leading-relaxed text-faint">
        Tell the AI about your background and what to emphasize. This shapes searches, Briefs, Atlas overviews, followed-topic updates and chat. It doesn’t change how evidence is extracted or the citation rules. Your AI provider receives this text. Demo mode ignores it.
      </p>
      <textarea id={id} aria-describedby={id + '-help'} rows={3} maxLength={MAX_PREFERENCES} value={text} onChange={(e) => setText(e.target.value)}
        placeholder="e.g. I’m a clinician. Prioritize human trials and explain machine learning terms." className={field + ' mt-2 resize-y'} />
      <div className="mt-2 flex items-center gap-3">
        <button className={button} disabled={!changed}>Save preferences</button>
        {changed && <button type="button" className="text-xs text-dim hover:text-ink" onClick={() => setText(s.researchPreferences)}>Discard changes</button>}
        <span className="ml-auto text-xs text-faint">{text.length} / {MAX_PREFERENCES}</span>
      </div>
    </form>
  )
}

function DefaultColumns({ s, update }: SectionProps) {
  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState('')
  const [question, setQuestion] = useState('')
  const [saving, setSaving] = useState(false)
  const columns = s.matrixColumns
  const close = () => {
    setAdding(false)
    setLabel('')
    setQuestion('')
  }
  return (
    <div className="px-4 py-3">
      <div className="text-sm font-medium">Default Matrix columns</div>
      <p className="mt-0.5 text-xs leading-relaxed text-faint">
        Questions to ask of every paper in each new topic. Each one adds about one model call per 10 papers. Existing topics don’t change.
      </p>
      {columns.length > 0 && (
        <ul className="mt-2 space-y-1">
          {columns.map((c, i) => (
            <li key={i} className="flex items-start gap-2 rounded-lg bg-raised px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="font-medium">{c.label}</span>
                <span className="block text-xs text-dim">{c.question}</span>
              </span>
              <button aria-label={`Remove ${c.label}`} className="rounded p-1 text-faint hover:text-ink"
                onClick={() => void update({ matrixColumns: columns.filter((_, n) => n !== i) })}><X size={13} /></button>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <form className="mt-2" onSubmit={async (e) => {
          e.preventDefault()
          const next = { label: label.trim() || question.trim().slice(0, 24).trim(), question: question.trim() }
          if (saving || !next.question) return
          setSaving(true)
          const saved = await update({ matrixColumns: [...columns, next] })
          setSaving(false)
          if (saved) close()
        }}>
          <fieldset disabled={saving} className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTED_COLUMNS.filter((c) => !columns.some((x) => x.question === c.question)).map((c) => (
              <button key={c.label} type="button" className="rounded-full border border-line px-2.5 py-1 text-xs text-dim hover:border-accent/50 hover:text-ink"
                onClick={() => { setLabel(c.label); setQuestion(c.question) }}>{c.label}</button>
            ))}
          </div>
          <input aria-label="Column name" placeholder="Column name" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} className={field} />
          <input aria-label="Question for every paper" placeholder="Question for every paper" required maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} className={field} />
          <div className="flex items-center gap-3">
            <button className={button} disabled={!question.trim()}>Add column</button>
            <button type="button" className="text-xs text-dim hover:text-ink" onClick={close}>Cancel</button>
          </div>
          </fieldset>
        </form>
      ) : columns.length < MAX_DEFAULT_COLUMNS ? (
        <button className={button + ' mt-2 inline-flex items-center gap-1'} onClick={() => setAdding(true)}><Plus size={13} /> Add a column</button>
      ) : (
        <p className="mt-2 text-xs text-dim">You can save up to {MAX_DEFAULT_COLUMNS} columns.</p>
      )}
    </div>
  )
}

export function Research({ s, update }: SectionProps) {
  const id = useId()
  return (
    <div className={card}>
      <Preferences s={s} update={update} />
      <div className="px-4 py-3">
        <div className="flex items-center justify-between text-sm">
          <label htmlFor={id} className="font-medium">Papers per search</label>
          <span className="font-mono text-accent">{s.maxPapers}</span>
        </div>
        <input id={id} type="range" min={10} max={100} step={5} value={s.maxPapers} onChange={(e) => void update({ maxPapers: Number(e.target.value) })}
          className="mt-2 w-full accent-[var(--color-accent)]" />
        <p className="mt-1 text-xs text-faint">Roughly one model call per 8 papers, plus one or two synthesis calls.</p>
      </div>
      <SettingRow title="Publication years" sub="The starting choice for new searches. You can change it for each search on Home.">
        <YearSelect value={s.recentYears} onChange={(recentYears) => void update({ recentYears })} className={select} />
      </SettingRow>
      <DefaultColumns s={s} update={update} />
    </div>
  )
}

export function UpdateDefaults({ s, update }: SectionProps) {
  const f = s.followDefaults ?? FOLLOW_DEFAULTS
  const set = (patch: Partial<FollowDefaults>) => void update({ followDefaults: { ...f, ...patch } })
  const [atLogin, setAtLogin] = useState<boolean | null | undefined>()
  const [loginError, setLoginError] = useState('')
  const mac = api.platform === 'darwin'

  useEffect(() => {
    // The system owns this setting, so read it again when the user returns from changing it there.
    let current = true
    const read = () => void api.opensAtLogin().then((on) => current && setAtLogin(on), () => current && setAtLogin(null))
    read()
    window.addEventListener('focus', read)
    return () => {
      current = false
      window.removeEventListener('focus', read)
    }
  }, [])

  const changeLogin = async (on: boolean) => {
    setLoginError('')
    try {
      const now = await api.setOpensAtLogin(on)
      setAtLogin(now)
      if (now !== on) setLoginError(mac ? 'macOS didn’t apply this. Check System Settings → General → Login Items.' : 'Your system didn’t apply this change.')
    } catch {
      setLoginError('Could not change this. Check that your autostart folder is writable.')
    }
  }

  return (
    <>
      <h3 className="label mb-3">Defaults for followed topics</h3>
      <div className={card}>
        <SettingRow title="Repeat" sub="Used when you follow a topic. Topics you already follow keep their schedule.">
          <Segmented label="Repeat" value={f.freq} options={[['weekly', 'Weekly'], ['monthly', 'Monthly']]} onChange={(freq) => set({ freq })} />
        </SettingRow>
        <SettingRow title="Day and time">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            {/* Both days are kept, because Home can start either schedule. */}
            {f.freq === 'weekly' ? (
              <select aria-label="Day of the week" className={select} value={f.day} onChange={(e) => set({ day: Number(e.target.value) })}>
                {DAY_NAMES.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            ) : (
              <select aria-label="Day of the month" className={select} value={f.mday} onChange={(e) => set({ mday: e.target.value as FollowDefaults['mday'] })}>
                {monthDays.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            )}
            <span className="text-dim">at</span>
            <input type="time" aria-label="Time" required className={select} value={f.time} onChange={(e) => e.target.value && set({ time: e.target.value })} />
          </div>
        </SettingRow>
        <SettingRow title="Show">
          <Segmented label="Show" value={f.kind} options={[['updates', 'New papers'], ['summary', 'Summary']]} onChange={(kind) => set({ kind })} />
        </SettingRow>
        <SettingRow title={notificationLabel} sub="Shows the topic name and the number of new papers.">
          <Toggle on={f.notify} label={notificationLabel} onChange={(notify) => set({ notify })} />
        </SettingRow>
      </div>

      <h3 className="label mt-6 mb-3">Running in the background</h3>
      <div className={card}>
        {!mac && (
          <SettingRow title="Keep running when the window is closed"
            sub="Scheduled updates continue. Research and chat in progress still stop. Open Knowiz again to bring the window back. To quit, use the tray icon, or press Ctrl+Q in the window.">
            <Toggle on={s.keepRunning} label="Keep running when the window is closed" onChange={(keepRunning) => void update({ keepRunning })} />
          </SettingRow>
        )}
        <SettingRow title="Open at login"
          sub={atLogin === null ? 'Available in the installed app.' : mac ? 'Knowiz starts in the Dock without opening a window. Scheduled updates run once it starts.'
            : s.keepRunning ? 'Knowiz starts without opening a window. Scheduled updates run once it starts.' : 'Knowiz opens its window at login. Turn on the setting above to start without one.'}>
          {typeof atLogin === 'boolean' && <Toggle on={atLogin} label="Open at login" onChange={(on) => void changeLogin(on)} />}
        </SettingRow>
      </div>
      {mac && <p className="mt-2 text-xs text-faint">Knowiz keeps running in the Dock when you close its window, so scheduled updates continue until you quit.</p>}
      {loginError && <p role="alert" className="mt-2 text-xs text-bad">{loginError}</p>}

      <h3 className="label mt-6 mb-3">New versions of Knowiz</h3>
      <div className={card}>
        <VersionCheck />
        <SettingRow title="Check automatically"
          sub="The installed app asks GitHub for the latest version when it opens and about once a day. Nothing about you or your research is sent, but GitHub sees your IP address. You download and install new versions yourself.">
          <Toggle on={s.checkForUpdates} label="Check for new versions automatically" onChange={(checkForUpdates) => void update({ checkForUpdates })} />
        </SettingRow>
      </div>
    </>
  )
}
