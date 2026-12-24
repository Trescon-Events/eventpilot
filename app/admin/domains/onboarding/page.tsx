'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { PURPOSES, type Purpose } from '@/app/lib/email-senders/onboarding-rules'

/* Domain onboarding: start here after buying a domain. EventPilot opens one by itself when a new domain appears in GoDaddy; use the box to start one for any other domain. */
type Open = { id: string; domain_id: string; domain: string; created_at: string; purpose: Purpose | null }
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', flex: 1 } as const
export default function OnboardingListPage() {
  const [open, setOpen] = useState<Open[] | null>(null); const [err, setErr] = useState(''); const [name, setName] = useState(''); const [busy, setBusy] = useState(false)
  const load = useCallback(() => fetch('/api/marketing/email-senders/onboarding').then(r => r.json()).then(j => j.error ? setErr(j.error) : setOpen(j.open)).catch(() => setErr('Could not load.')), [])
  useEffect(() => { load() }, [load])
  async function start() {
    setBusy(true); setErr('')
    const r = await fetch('/api/marketing/email-senders/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start', domain: name }) }).then(x => x.json()).catch(() => ({ error: 'Failed.' }))
    setBusy(false); if (r.error) setErr(r.error); else window.location.href = `/admin/domains/onboarding/${r.domain_id}`
  }
  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      <PageHeader eyebrow="Domains" title="Onboarding" description="Set a new domain up step by step. EventPilot does what it can, shows what is left for a person, and ticks items off by itself." />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Start onboarding a domain</div>
          <div style={{ display: 'flex', gap: 8 }}><input style={inp} placeholder="example.com" value={name} onChange={e => setName(e.target.value)} /><Button variant="teal" disabled={busy || name.length < 4} onClick={start}>Start</Button></div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>Domains bought at GoDaddy appear here by themselves within a day. Use this for any other domain (for example a client-owned one).</div>
          {err && <div style={{ color: 'crimson', fontSize: 13, marginTop: 6 }}>{err}</div>}
        </Card>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>In progress{open ? ` (${open.length})` : ''}</div>
          {!open ? 'Loading…' : !open.length ? <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Nothing in progress.</div> : open.map(o => (
            <div key={o.id} style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--border, #eee)', padding: '8px 0', alignItems: 'center' }}>
              <Link href={`/admin/domains/onboarding/${o.domain_id}`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{o.domain}</Link>
              <span style={{ fontSize: 13, color: 'var(--ink3)' }}>{o.purpose ? PURPOSES[o.purpose].label : 'purpose not chosen yet'} · started {new Date(o.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
            </div>))}
        </Card>
      </div>
    </div>)
}
