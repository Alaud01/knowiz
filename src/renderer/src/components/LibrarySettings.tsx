import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { libraryId, sampleDoi } from '@shared/libkey'
import type { Settings } from '@shared/types'
import { api } from '@/lib/api'

const field = 'min-w-0 rounded-lg border border-line bg-bg px-3 py-2 text-xs'
const action = 'inline-flex items-center gap-1 rounded-lg border border-line px-3 py-2 text-xs hover:border-accent/50 disabled:opacity-50'

export function LibrarySettings({ enabled, library, update }: {
  enabled: boolean
  library: Settings['library']
  update: (patch: Partial<Settings>) => Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState('')
  const [name, setName] = useState('')
  const [failed, setFailed] = useState(false)
  const id = libraryId(input)

  async function launch(choose: boolean) {
    setFailed(false)
    try {
      if (choose) await api.openExternal('https://libkey.io/choose-library/' + sampleDoi)
      else await api.openLibKey(sampleDoi)
    } catch {
      setFailed(true)
    }
  }

  return (
    <div className="space-y-3 px-4 py-3">
      <label className="flex cursor-pointer items-center gap-3">
        <input type="checkbox" checked={enabled} className="size-4 accent-[var(--color-accent)]"
          onChange={e => { setEditing(false); setInput(''); setFailed(false); void update({ libKey: e.target.checked }) }} />
        <span>Institutional access via LibKey
          <span className="block text-xs text-faint">Your library manages sign-in and subscriptions in your browser. No university email is needed here.</span>
        </span>
      </label>
      {enabled && <>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto min-w-0 break-all text-xs text-dim">
            {library ? `${library.name || 'Library'} · ID ${library.id}` : 'Use the library selected in your browser'}
          </span>
          <button className={action} onClick={() => {
            setEditing(true)
            setInput('')
            setName('')
            void launch(true)
          }}>{library ? 'Change institution' : 'Choose institution'} <ExternalLink size={12} /></button>
          <button className={action} disabled={editing} onClick={() => void launch(false)}>Test library link <ExternalLink size={12} /></button>
        </div>
        {editing ? (
          <form className="space-y-2 rounded-lg bg-raised p-3 text-xs" onSubmit={async e => {
            e.preventDefault()
            if (!id) return
            if (!await update({ library: { id, name: name.trim() } })) return
            setInput('')
            setEditing(false)
          }}>
            <p className="leading-relaxed text-dim">Select your institution in LibKey. To save it in Knowiz, paste the resulting libkey.io/libraries/… address or enter the number after /libraries/.</p>
            <div className="flex flex-wrap gap-2">
              <input className={field + ' flex-1'} aria-label="LibKey link or library ID" placeholder="LibKey link or library ID" autoComplete="off" maxLength={4000} required value={input} onChange={e => setInput(e.target.value)} />
              <input className={field + ' flex-1'} aria-label="Institution name (optional)" placeholder="Institution name (optional)" maxLength={120} value={name} onChange={e => setName(e.target.value)} />
            </div>
            {input && !id && <p role="alert" className="text-bad">Enter a numeric library ID or a link from https://libkey.io/libraries/.</p>}
            <div className="flex items-center gap-3">
              <button className={action} disabled={!id}>Save institution</button>
              <button type="button" onClick={() => { setEditing(false); setInput('') }}>{library ? 'Cancel' : 'Use browser selection'}</button>
            </div>
          </form>
        ) : (
          <p className="text-xs text-faint">The test opens a sample paper. Check the institution in your browser. Access varies by paper.
            {library && <button className="ml-2 text-accent hover:underline" onClick={() => void update({ library: null })}>Clear saved institution</button>}
          </p>
        )}
        {failed && <p role="alert" className="text-xs text-bad">Could not open LibKey. Check your browser and try again.</p>}
      </>}
    </div>
  )
}
