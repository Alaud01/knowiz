import { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { AppVersion } from '@shared/types'
import { api } from '@/lib/api'
import { btnPrimary, btnSmall } from './Follow'

/** The running version and any later release, kept current. null until it is known. */
function useAppVersion() {
  const [version, setVersion] = useState<AppVersion | null>(null)
  useEffect(() => {
    let mounted = true
    const stop = api.appVersion.onChange(setVersion)
    void api.appVersion.get().then((v) => mounted && setVersion(v), () => {})
    return () => {
      mounted = false
      stop()
    }
  }, [])
  return version
}

const SKIPPED = 'knowiz-skipped-version'

/** Shown on Home when there is a later release, until the user skips that version. */
export function NewVersionNotice({ onError }: { onError: (message: string) => void }) {
  const version = useAppVersion()
  const [skipped, setSkipped] = useState(() => localStorage.getItem(SKIPPED))
  if (!version?.latest || version.latest === skipped) return null
  const { current, latest } = version
  const skip = () => {
    localStorage.setItem(SKIPPED, latest)
    setSkipped(latest)
  }
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-line bg-panel px-4 py-2 text-[13px]">
      <span>
        <span className="font-[550]">Knowiz {latest} is available.</span> <span className="text-dim">You have {current}.</span>
      </span>
      <span className="flex items-center gap-2">
        <button className={btnPrimary} onClick={() => void api.appVersion.openDownload().catch(() => onError('Could not open the download page in your browser.'))}>
          Download <ArrowUpRight size={13} />
        </button>
        <button className="rounded-lg px-2.5 py-1.5 text-dim hover:bg-raised hover:text-ink" onClick={skip}>Skip this version</button>
      </span>
    </div>
  )
}

/** The version line in Settings, with a manual check. */
export function VersionCheck() {
  const version = useAppVersion()
  const [state, setState] = useState<'idle' | 'checking' | 'current' | 'failed' | 'unopened'>('idle')
  // A release found by an automatic check outdates what the last manual check said.
  const latest = version?.latest
  useEffect(() => {
    if (latest) setState((s) => (s === 'checking' ? s : 'idle'))
  }, [latest])
  if (!version) return null
  const check = async () => {
    setState('checking')
    try {
      setState((await api.appVersion.check()).latest ? 'idle' : 'current')
    } catch {
      setState('failed')
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-[14rem] flex-1">
        <div className="text-sm font-medium">Knowiz {version.current}</div>
        <div role="status" className="mt-0.5 text-xs leading-relaxed text-faint">
          {state === 'checking' ? 'Checking…'
            : state === 'unopened' ? 'Could not open the download page in your browser.'
              : version.latest ? `Version ${version.latest} is available.`
                : state === 'failed' ? 'Could not check. Try again when you’re online.'
                  : state === 'current' ? 'You have the latest version.' : ''}
        </div>
      </div>
      {version.latest && (
        <button className={btnSmall} onClick={() => void api.appVersion.openDownload().then(() => setState('idle'), () => setState('unopened'))}>
          Download <ArrowUpRight size={13} />
        </button>
      )}
      <button className={btnSmall} disabled={state === 'checking'} onClick={() => void check()}>Check now</button>
    </div>
  )
}
