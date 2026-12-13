'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { api, inputStyle, smallBtn } from '../settings/ui'
import { StatusChip, fmtMoney, fmtDate, whereOf, type Req } from './shared'

const VIEWS = [['mine', 'My requests'], ['waiting', 'Waiting for me'], ['all', 'Everything I can see']] as const
type View = (typeof VIEWS)[number][0]

export default function RequestsPage() {
  const [view, setView] = useState<View>('mine')
  const [rows, setRows] = useState<Req[] | null>(null)
  const [offices, setOffices] = useState<Record<string, string>>({})
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')

  const load = useCallback(async (v: View) => {
    setRows(null); setErr('')
    const r = await api(`/api/finance/requests?view=${v}`)
    if (r.ok) setRows(r.data); else { setRows([]); setErr(r.error || 'Could not load') }
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load(view) }, [view, load])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { api('/api/finance/offices').then(r => { if (r.ok) setOffices(Object.fromEntries(r.data.map((o: { code: string; name: string }) => [o.code, o.name]))) }) }, [])

  const shown = useMemo(() => (rows ?? []).filter(r =>
    (!status || r.status === status) &&
    (!q.trim() || `${r.ref} ${r.description} ${r.vendor_name ?? ''} ${r.requester_name ?? ''} ${r.type_name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, status, q])

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Payment requests" actions={<Link href="/finance/requests/new" className="tbtn tbtn-teal">+ New request</Link>} />
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
          {VIEWS.map(([k, label]) => (
            <button key={k} onClick={() => setView(k)} style={{ ...smallBtn, padding: '8px 14px', fontWeight: 800, background: view === k ? 'var(--card-hi)' : 'transparent', color: view === k ? 'var(--ink)' : 'var(--ink3)' }}>{label}</button>
          ))}
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search…" style={{ ...inputStyle, marginLeft: 'auto', width: 200 }} />
          <select value={status} onChange={e => setStatus(e.target.value)} style={inputStyle}>
            <option value="">All statuses</option>
            {['planned', 'awaiting_internal', 'awaiting_finance', 'awaiting_board', 'approved', 'in_run', 'paid', 'sent_back', 'on_hold', 'rejected', 'cancelled'].map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
          </select>
        </div>
        {err && <div style={{ color: 'var(--red)', fontSize: 13, marginBottom: 10 }}>{err}</div>}
        {rows === null && <div style={{ color: 'var(--ink3)' }}>Loading…</div>}
        {rows !== null && shown.length === 0 && (
          <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 28, textAlign: 'center', color: 'var(--ink3)', fontSize: 14 }}>
            {view === 'mine' ? 'You have not raised any requests yet. Use “+ New request” to ask for a payment or claim back an expense.' : 'Nothing here.'}
          </div>
        )}
        {shown.length > 0 && (
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card)', overflow: 'hidden' }}>
            {shown.map(r => (
              <Link key={r.id} href={`/finance/requests/${r.id}`} style={{ display: 'grid', gridTemplateColumns: '88px 1fr 190px 110px 190px', gap: 12, alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid var(--border)', color: 'var(--ink)', textDecoration: 'none', fontSize: 13 }}>
                <span style={{ color: 'var(--ink3)', fontWeight: 700 }}>{r.ref}</span>
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.urgent ? '⚡ ' : ''}{r.description}</div>
                  <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.vendor_name ?? r.payee_name ?? ''}{r.vendor_name || r.payee_name ? ' · ' : ''}{r.type_name} · {whereOf(r, offices)}{view !== 'mine' ? ` · by ${r.requester_name}` : ''}</div>
                </span>
                <span><div style={{ fontWeight: 700 }}>{fmtMoney(r.amount, r.currency)}</div><div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.currency === 'USD' ? '' : r.amount_usd !== null ? `≈ ${fmtMoney(r.amount_usd, 'USD')}` : 'no rate set yet'}</div></span>
                <span style={{ color: 'var(--ink2)' }}>{fmtDate(r.due_date)}</span>
                <span><StatusChip status={r.status} label={r.status_label} />{r.waiting_on_name && <div style={{ color: 'var(--ink3)', fontSize: 11, marginTop: 3 }}>on {r.waiting_on_name}</div>}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
