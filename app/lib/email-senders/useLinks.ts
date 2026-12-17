'use client'
import { useCallback, useEffect, useState } from 'react'
import type { SenderLink, EventLite } from './types'

export function useLinks() {
  const [data, setData] = useState<{ links: SenderLink[]; events: EventLite[] } | null>(null)
  const [err, setErr] = useState('')
  const reload = useCallback(() => { fetch('/api/marketing/email-senders/links').then(r => r.json()).then(d => { if (d.error) setErr(d.error); else setData(d) }).catch(() => setErr('Could not load.')) }, [])
  useEffect(() => { reload() }, [reload])
  async function send(url: string, body: object): Promise<string | null> {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => ({ error: 'Failed.' }))
    if (r.error) return r.error
    reload(); return null
  }
  return { data, err, add: (b: object) => send('/api/marketing/email-senders/links', b), end: (id: string, reason: string) => send('/api/marketing/email-senders/links/end', { id, reason }) }
}
