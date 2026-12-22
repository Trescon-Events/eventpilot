'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import GodaddyPanel from '../GodaddyPanel'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import { costLabel } from '@/app/lib/email-senders/types'

/* Domain renewals: every domain's renewal date, auto-renew status and whether anything uses it, so none lapses by accident and none is renewed for nothing. */
type Row = { id: string; domain: string; kind: string; tracking: 'sending' | 'portfolio'; registrar: string | null; expiry_date: string | null; auto_renew: boolean | null; renewal_cost: number | string | null; renewal_currency: string | null; lifecycle: string; notes: string | null; used: boolean }
export default function RenewalsPage() {
  const level = useLevel(); const [today] = useState(() => Date.now())
  const [rows0, setRows0] = useState<Row[] | null>(null); const [err, setErr] = useState('')
  const [q, setQ] = useState(''); const [only, setOnly] = useState<'all' | 'sending' | 'portfolio' | 'off' | 'soon'>('all')
  useEffect(() => { fetch('/api/marketing/email-senders/domains-all').then(r => r.json()).then(d => d.error ? setErr(d.error) : setRows0(d.domains)).catch(() => setErr('Could not load.')) }, [])
  const head = <PageHeader eyebrow="Email Senders" title="Domain renewals" description="Every domain we own or manage: when it expires, what it costs, whether it renews itself, and whether anything uses it. Nothing here changes anything at GoDaddy." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!rows0) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const all = rows0.filter(d => d.lifecycle !== 'retired').map(d => {
    const days = d.expiry_date ? Math.floor((new Date(d.expiry_date + 'T00:00:00Z').getTime() - today) / 86_400_000) : null
    const inUse = d.used || d.kind === 'main_event' || d.kind === 'transactional'
    return { d, days, inUse }
  })
  const rows = all.filter(r => (only === 'all' || (only === 'sending' && r.d.tracking === 'sending') || (only === 'portfolio' && r.d.tracking === 'portfolio') || (only === 'off' && r.d.auto_renew === false) || (only === 'soon' && r.days !== null && r.days <= 60)) && r.d.domain.includes(q.trim().toLowerCase()))
  const off = all.filter(r => r.d.auto_renew === false).length, soon = all.filter(r => r.days !== null && r.days <= 60).length, noDate = all.filter(r => r.days === null).length
  const sums = new Map<string, number>(); for (const r of all) if (r.d.renewal_cost != null) sums.set(r.d.renewal_currency ?? '?', (sums.get(r.d.renewal_currency ?? '?') ?? 0) + Number(r.d.renewal_cost))
  const chip = (k: typeof only, label: string) => <button key={k} onClick={() => setOnly(k)} style={{ padding: '4px 10px', borderRadius: 14, border: '1px solid var(--border, #d1d5db)', background: only === k ? 'var(--teal)' : 'transparent', color: only === k ? 'var(--bg, white)' : 'inherit', fontSize: 12, cursor: 'pointer' }}>{label}</button>
  return (
    <div style={{ padding: '24px', maxWidth: '1150px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded><Link href="/admin/marketing/email-senders/renewals/review" style={{ color: 'var(--teal)', fontWeight: 700 }}>Open the monthly renewal review →</Link><span style={{ fontSize: 13, color: 'var(--ink3)' }}> (each month the team decides keep or discard for the domains expiring next month)</span></Card>
        {level === 'admin' && <GodaddyPanel onDone={() => window.location.reload()} />}
        <Card padded>
          <div style={{ fontSize: 13, marginBottom: 8 }}>{all.length} domains · <b>{soon}</b> expire within 60 days · <b>{off}</b> have auto-renew off · <b>{noDate}</b> with no date · yearly renewal total {sums.size ? [...sums].map(([c, v]) => `${c} ${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`).join(' + ') : 'not entered'}</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
            {chip('all', 'All')}{chip('sending', 'Sending domains')}{chip('portfolio', 'Other domains')}{chip('soon', 'Expiring ≤ 60 days')}{chip('off', 'Auto-renew off')}
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" style={{ marginLeft: 'auto', padding: '4px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' }} />
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}>{['Domain', 'Expires', 'Auto-renew', 'Yearly cost', 'Used by'].map(h => <th key={h} style={{ padding: 8 }}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(({ d, days, inUse }) => (
              <tr key={d.id} style={{ borderTop: '1px solid var(--border, #eee)' }}>
                <td style={{ padding: 8 }}>{d.tracking === 'sending' ? <Link href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{d.domain}</Link> : <b>{d.domain}</b>}{d.notes?.startsWith('GoDaddy status') && <div style={{ fontSize: 11, color: 'crimson' }}>{d.notes}</div>}</td>
                <td style={{ padding: 8 }}>{d.expiry_date ? <>{d.expiry_date} <Badge color={days! <= 7 ? 'red' : days! <= 30 ? 'amber' : 'grey'}>{days! < 0 ? 'expired' : `${days} days`}</Badge></> : <Badge color="grey">unknown</Badge>}</td>
                <td style={{ padding: 8 }}>{d.auto_renew === null ? <Badge color="grey">unknown</Badge> : d.auto_renew ? <Badge color="teal">on</Badge> : <Badge color="amber">off</Badge>}</td>
                <td style={{ padding: 8 }}>{costLabel(d) ?? <span style={{ color: 'var(--ink3)' }}>not entered</span>}</td>
                <td style={{ padding: 8 }}>{d.tracking === 'portfolio' ? <span style={{ color: 'var(--ink3)' }}>Not a sending domain</span> : inUse ? (d.kind === 'main_event' ? 'Event website' : d.kind === 'transactional' ? 'System email' : 'Mailboxes / events') : <Badge color="amber">Nothing: consider letting it lapse</Badge>}</td>
              </tr>))}</tbody>
          </table>
        </Card>
      </div>
    </div>
  )
}
