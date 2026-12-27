'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { PURPOSES, type Purpose } from '@/app/lib/email-senders/onboarding-rules'

/* Domain onboarding: start here after buying a domain. EventPilot opens one by itself when a new domain appears in GoDaddy; use the box to start one for any other domain. */
type Dom = { id: string; domain: string; expiry_date: string | null }
type Open = { id: string; domain_id: string; domain: string; created_at: string; purpose: Purpose | null }
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', flex: 1 } as const
export default function OnboardingListPage() {
  const [open, setOpen] = useState<Open[] | null>(null); const [err, setErr] = useState(''); const [name, setName] = useState(''); const [busy, setBusy] = useState(false); const [doms, setDoms] = useState<Dom[]>([]); const [focus, setFocus] = useState(false)
  const load = useCallback(() => fetch('/api/marketing/email-senders/onboarding').then(r => r.json()).then(j => j.error ? setErr(j.error) : setOpen(j.open)).catch(() => setErr('Could not load.')), [])
  useEffect(() => { load(); fetch('/api/marketing/email-senders/domains-all').then(r => r.json()).then(j => setDoms(j.domains ?? [])).catch(() => {}) }, [load])
  const q = name.trim().toLowerCase(); const inProgress = new Set((open ?? []).map(o => o.domain))
  const matches = q.length >= 2 ? doms.filter(d => d.domain.toLowerCase().includes(q)).sort((a, b) => Number(a.domain.toLowerCase().startsWith(q) ? 0 : 1) - Number(b.domain.toLowerCase().startsWith(q) ? 0 : 1) || a.domain.localeCompare(b.domain)).slice(0, 8) : []
  async function start(domain = name) {
    setBusy(true); setErr('')
    const r = await fetch('/api/marketing/email-senders/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start', domain }) }).then(x => x.json()).catch(() => ({ error: 'Failed.' }))
    setBusy(false); if (r.error) setErr(r.error); else window.location.href = `/admin/domains/onboarding/${r.domain_id}`
  }
  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      <PageHeader eyebrow="Marketing · Domains" title="Onboarding" description="Set a new domain up step by step. EventPilot does what it can, shows what is left for a person, and ticks items off by itself." />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Start onboarding a domain</div>
          <div style={{ display: 'flex', gap: 8, position: 'relative' }}>
            <input style={inp} placeholder="Start typing a domain, for example dubai…" value={name} autoComplete="off" onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && name.length >= 4) start() }} />
            <Button variant="teal" disabled={busy || name.length < 4} onClick={() => start()}>Start</Button>
            {focus && matches.length > 0 && <div style={{ position: 'absolute', top: '100%', left: 0, right: 90, zIndex: 20, marginTop: 4, background: 'var(--card, #fff)', border: '1px solid var(--border, #d1d5db)', borderRadius: 8, boxShadow: 'var(--shadow-lg, 0 8px 24px #00000040)', overflow: 'hidden' }}>
              {matches.map(d => <div key={d.id} onMouseDown={e => { e.preventDefault(); if (!busy) { setName(d.domain); start(d.domain) } }} style={{ padding: '8px 12px', cursor: 'pointer', display: 'flex', gap: 10, borderBottom: '1px solid var(--border, #eee)' }}>
                <b>{d.domain}</b><span style={{ fontSize: 12, color: 'var(--ink3)' }}>{inProgress.has(d.domain) ? 'onboarding in progress, open it' : d.expiry_date ? `expires ${new Date(d.expiry_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</span></div>)}
            </div>}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>Pick from the domains in our GoDaddy account as you type. A newly bought domain appears here within a day. For a domain that is not ours (for example a client-owned one), type the full name and click Start.</div>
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
