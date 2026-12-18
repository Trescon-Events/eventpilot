'use client'
import { useEffect, useState } from 'react'
import type { Reading } from './score'
import type { Tenant, Domain, Mailbox, DnsCheck, BlocklistCheck } from './types'

export type Registry = { tenants: Tenant[]; domains: Domain[]; mailboxes: Mailbox[]; checks: Record<string, DnsCheck>; blocklists: Record<string, BlocklistCheck>; readings: Record<string, Reading[]>; openAlerts: { total: number; critical: number } }
export function useRegistry() {
  const [data, setData] = useState<Registry | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    fetch('/api/marketing/email-senders/registry').then(r => r.json()).then(d => { if (!alive) return; if (d.error) setErr(d.error); else setData(d) }).catch(() => { if (alive) setErr('Could not load.') })
    return () => { alive = false }
  }, [])
  return { data, err }
}
