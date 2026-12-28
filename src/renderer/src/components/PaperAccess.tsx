import { createContext, useContext, useState } from 'react'
import { ExternalLink, Library, Search } from 'lucide-react'
import { doiPath } from '@shared/doi'
import type { AccessResult } from '@shared/types'
import { api } from '@/lib/api'

export const AccessContext = createContext({ libKey: false, unpaywall: false })

const messages = {
  missing: 'No open copy with a supported HTTPS link was found.',
  limited: 'Unpaywall has reached its request limit. Try again later.',
  busy: 'Other lookups are running. Try again shortly.',
  error: 'Could not check Unpaywall. Try again or check your settings.',
}
const button = 'inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs hover:border-accent/50 disabled:opacity-60'

export function PaperAccess({ doi, download }: { doi: string | null; download?: (url: string) => void }) {
  const { libKey, unpaywall } = useContext(AccessContext)
  const [result, setResult] = useState<AccessResult | 'loading' | null>(null)
  const [failed, setFailed] = useState(false)
  if (!libKey && !unpaywall) return null
  if (!doi || !doiPath(doi)) return <span className="basis-full text-xs text-faint">Full-text lookup requires a valid DOI.</span>

  async function check(id: string) {
    setResult('loading')
    setFailed(false)
    try {
      setResult(await api.lookupUnpaywall(id))
    } catch {
      setResult('error')
    }
  }
  function open(action: Promise<void>) {
    setFailed(false)
    void action.catch(() => setFailed(true))
  }

  return (
    <>
      {unpaywall && (result && typeof result === 'object' ? (
        <>
        <button className={button} title={result.href} onClick={() => open(api.openExternal(result.href))}>
          <ExternalLink size={12} /> <span className="break-all">Open copy · {new URL(result.href).hostname}</span>
        </button>
        {download && <button className={button} onClick={() => download(result.href)}>Try PDF download</button>}
        </>
      ) : (
        <button className={button} disabled={result === 'loading'} onClick={() => check(doi)}>
          <Search size={12} /> {result === 'loading' ? 'Checking…' : 'Check Unpaywall'}
        </button>
      ))}
      {libKey && (
        <button className={button} onClick={() => open(api.openLibKey(doi))}>
          <Library size={12} /> Library via LibKey
        </button>
      )}
      {failed && <span role="alert" className="basis-full text-xs text-bad">Could not open your browser.</span>}
      {typeof result === 'string' && result !== 'loading' && (
        <span role="status" className="basis-full text-xs text-dim">{messages[result]}</span>
      )}
    </>
  )
}
