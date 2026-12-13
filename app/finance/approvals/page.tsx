'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { api } from '../settings/ui'
import { StatusChip, fmtMoney, fmtDate, daysSince, type Req } from '../requests/shared'

/* My approvals: what is waiting for this person to decide (internal approver, or finance check), oldest first. */
export default function MyApprovalsPage() {
  const [rows, setRows] = useState<Req[] | null>(null)
  const [err, setErr] = useState('')
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { api('/api/finance/approvals').then(r => { if (r.ok) setRows(r.data); else { setRows([]); setErr(r.error || 'Could not load') } }) }, [])
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="My approvals" />
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        {err && <div style={{ color: 'var(--red)', marginBottom: 10 }}>{err}</div>}
        {rows === null && <div style={{ color: 'var(--ink3)' }}>Loading…</div>}
        {rows?.length === 0 && !err && <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 28, textAlign: 'center', color: 'var(--ink3)' }}>Nothing is waiting for you.</div>}
        {!!rows?.length && (
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card)', overflow: 'hidden' }}>
            {rows.map(r => (
              <Link key={r.id} href={`/finance/requests/${r.id}`} style={{ display: 'grid', gridTemplateColumns: '88px 1fr 190px 110px 170px', gap: 12, alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid var(--border)', color: 'var(--ink)', textDecoration: 'none', fontSize: 13 }}>
                <span style={{ color: 'var(--ink3)', fontWeight: 700 }}>{r.ref}</span>
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.urgent ? '⚡ ' : ''}{r.description}</div>
                  <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.vendor_name ?? r.payee_name ?? ''}{r.vendor_name || r.payee_name ? ' · ' : ''}{r.type_name} · by {r.requester_name}</div>
                </span>
                <span><div style={{ fontWeight: 700 }}>{fmtMoney(r.amount, r.currency)}</div><div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.currency === 'USD' ? '' : r.amount_usd !== null ? `≈ ${fmtMoney(r.amount_usd, 'USD')}` : 'no rate set yet'}</div></span>
                <span style={{ color: 'var(--ink2)' }}>due {fmtDate(r.due_date)}</span>
                <span><StatusChip status={r.status} label={r.status === 'awaiting_internal' ? 'Internal approval' : 'Finance check'} /><div style={{ color: (daysSince(r.waiting_since) ?? 0) >= 2 ? 'var(--red)' : 'var(--ink3)', fontSize: 11, marginTop: 3 }}>waiting {daysSince(r.waiting_since)} day(s)</div></span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
