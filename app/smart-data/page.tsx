'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import type { EnrichResult } from '@/app/lib/smart-data/engine'

/* Lookup (PRD 7): email first; the phone is a separate button that says what it costs. */
type Left = { lookups: number; phones: number }
type Past = { id: string; input: { linkedinUrl?: string; firstName?: string; lastName?: string; company?: string; imported?: boolean }; result: string | null; wants_phone: boolean; created_at: string }
const LABEL: Record<string, string> = { found: 'Found', partly_found: 'Partly found', not_found: 'Not found', error: 'Failed' }
const TONE = { found: 'teal', partly_found: 'amber', not_found: 'grey' } as const
const input = { padding: '9px 11px', borderRadius: 8, border: '1px solid var(--border-light)', background: 'var(--card)', color: 'var(--ink)', fontSize: 13.5, width: '100%' } as const
const button = (primary: boolean, off: boolean) => ({ padding: '9px 16px', borderRadius: 8, border: '1px solid var(--border-light)', background: primary ? 'var(--teal)' : 'var(--card)', color: primary ? 'white' : 'var(--ink)', fontWeight: 700, fontSize: 13, cursor: off ? 'default' : 'pointer', opacity: off ? 0.55 : 1 }) as const

export default function LookupPage() {
  const [form, setForm] = useState({ linkedinUrl: '', firstName: '', lastName: '', company: '' })
  const [left, setLeft] = useState<Left | null>(null)
  const [history, setHistory] = useState<Past[]>([])
  const [result, setResult] = useState<(EnrichResult & { lookupId?: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(() => fetch('/api/smart-data/lookup').then(r => r.json()).then(j => { if (j.error) setErr(j.error); else { setLeft(j.left); setHistory(j.history) } }).catch(() => setErr('Could not load.')), [])
  useEffect(() => { void load() }, [load])

  const waitingFor = result?.phonePending ? result.lookupId : undefined
  useEffect(() => {
    if (!waitingFor) return
    const t = setInterval(() => {
      fetch(`/api/smart-data/lookup?id=${waitingFor}`).then(r => r.json()).then(j => {
        if (j.error || j.waiting) return
        setResult(r => r && r.lookupId === waitingFor ? { ...r, phonePending: false, outcome: j.phones.length ? 'found' : r.outcome, person: { ...r.person, phones: j.phones }, notes: j.phones.length ? [] : ['Apollo did not find a phone number.'] } : r)
        void load()
      }).catch(() => undefined)
    }, 10_000)
    return () => clearInterval(t)
  }, [waitingFor, load])

  async function go(wantsPhone: boolean) {
    setBusy(true); setErr(''); if (!wantsPhone) setResult(null)
    try {
      const r = await fetch('/api/smart-data/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, wantsPhone }) })
      const j = await r.json()
      if (j.error) setErr(j.error); else setResult(j)
    } catch { setErr('The lookup did not finish. Try again: nothing already paid for is bought again.') }
    setBusy(false); void load()
  }

  const ready = !!(form.linkedinUrl.trim() || (form.firstName.trim() && form.lastName.trim() && form.company.trim()))
  const field = (key: keyof typeof form, label: string, placeholder = '') => (
    <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--ink3)' }}>{label}
      <input style={input} value={form[key]} placeholder={placeholder} onChange={e => { setForm({ ...form, [key]: e.target.value }); setResult(null) }} />
    </label>
  )
  const p = result?.person
  const row = (label: string, value: React.ReactNode) => <div style={{ display: 'flex', gap: 12, fontSize: 13.5 }}><span style={{ width: 90, color: 'var(--ink3)' }}>{label}</span><span>{value || '—'}</span></div>

  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Lookup" description="Paste a LinkedIn link, or give a name and company. An email is only shown as Good when it has been confirmed." />
      <div style={{ padding: 24, maxWidth: 760, display: 'grid', gap: 14 }}>
        {left && <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Left today: {left.lookups} lookups, {left.phones} phone lookups.</div>}
        <Card padded>
          <form style={{ display: 'grid', gap: 10 }} onSubmit={e => { e.preventDefault(); if (ready && !busy) void go(false) }}>
            {field('linkedinUrl', 'LinkedIn link', 'https://www.linkedin.com/in/…')}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
              {field('firstName', 'or first name')}{field('lastName', 'Last name')}{field('company', 'Company')}
            </div>
            <div><button type="submit" style={button(true, !ready || busy)} disabled={!ready || busy}>{busy ? 'Looking…' : 'Look up email'}</button></div>
          </form>
        </Card>
        {err && <Card padded color="red">{err}</Card>}
        {result && p && (
          <Card padded>
            <div style={{ display: 'grid', gap: 7 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Badge color={TONE[result.outcome]}>{LABEL[result.outcome]}</Badge>
                <b>{`${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()}</b>
                <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{result.fromRecords ? 'From our records. No credits used.' : `${result.credits} credits used.`}</span>
              </div>
              {result.blocked ? <div style={{ fontSize: 13.5 }}>{result.blocked} This person was not enriched.</div> : <>
                {row('Job title', p.jobTitle)}
                {row('Company', p.company?.name)}
                {row('Country', p.country)}
                {row('Email', p.email && <>{p.email.address} <Badge color={p.email.status === 'good' ? 'teal' : 'amber'}>{p.email.status === 'good' ? 'Good' : p.email.status === 'risky' ? 'Risky' : 'Not confirmed'}</Badge> <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{p.email.source}, checked {new Date(p.email.checkedAt).toLocaleDateString()}</span></>)}
                {p.phones.map(ph => <div key={ph.phone}>{row('Phone', <>{ph.phone} {ph.doNotCall && <Badge color="red">Do not call</Badge>} <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{ph.kind}, {ph.source}</span></>)}</div>)}
                {!p.phones.length && !result.phonePending && <div><button style={button(false, busy || !left?.phones)} disabled={busy || !left?.phones} onClick={() => void go(true)}>Get phone number</button> <span style={{ fontSize: 12, color: 'var(--ink3)' }}>Costs more: about 6 Lusha credits, or 6 Apollo credits. Uses one of today&apos;s phone lookups.</span></div>}
              </>}
              {result.notes.map(n => <div key={n} style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{n}</div>)}
            </div>
          </Card>
        )}
        {history.length > 0 && (
          <Card padded>
            <b style={{ fontSize: 13 }}>Your recent lookups</b>
            {history.map(h => (
              <div key={h.id} style={{ display: 'flex', gap: 10, fontSize: 12.5, padding: '6px 0', borderTop: '1px solid var(--border-light)', flexWrap: 'wrap' }}>
                <span style={{ flex: 1, minWidth: 200, overflowWrap: 'anywhere' }}>{h.input.linkedinUrl || `${h.input.firstName} ${h.input.lastName}, ${h.input.company}`}{h.wants_phone ? ' (phone)' : ''}</span>
                <span>{LABEL[h.result ?? ''] ?? (h.input.imported ? 'From the old app' : h.wants_phone ? 'Waiting for the phone' : 'Did not finish')}</span>
                <span style={{ color: 'var(--ink3)' }}>{new Date(h.created_at).toLocaleString()}</span>
              </div>
            ))}
          </Card>
        )}
      </div>
    </div>
  )
}
