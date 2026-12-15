'use client'

import { useCallback, useEffect, useState } from 'react'
import PageHeader from '@/app/components/PageHeader'
import { api, box, inputStyle, smallBtn, PersonPicker, type Person } from '../settings/ui'

type Row = { id: number; at: string; action: string; record_type: string; ref: string | null; request_id: string | null; actor: string; old_values: unknown; new_values: unknown; note: string | null }

/* The audit log: one row for every action in the Finance Portal. Finance admins, the Board and Madhu. */
export default function AuditPage() {
  const [rows, setRows] = useState<Row[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [request, setRequest] = useState(''); const [action, setAction] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const [person, setPerson] = useState<Person | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const qs = useCallback((before?: number) => new URLSearchParams({ ...(request ? { request } : {}), ...(action ? { action } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(person ? { person: person.id } : {}), ...(before ? { before: String(before) } : {}) }).toString(), [request, action, from, to, person])
  async function search(more = false) {
    setBusy(true); setErr('')
    const r = await api(`/api/finance/audit?${qs(more ? next ?? undefined : undefined)}`)
    setBusy(false)
    if (!r.ok) { setErr(r.error === 'Forbidden' ? 'The audit log is for finance admins, the Board and Madhu.' : r.error || 'Could not load'); if (!more) setRows([]); return }
    setRows(more ? [...rows, ...r.data.rows] : r.data.rows); setNext(r.data.next)
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- first load only
  useEffect(() => { search() }, [])
  const f: React.CSSProperties = { ...inputStyle }
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Audit log" />
      <div style={{ maxWidth: 1250, margin: '0 auto', padding: 24 }}>
        <div style={{ ...box, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div><label style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink3)', display: 'block' }}>Request</label><input value={request} onChange={e => setRequest(e.target.value)} placeholder="FP-000123" style={{ ...f, width: 120 }} /></div>
          <div><label style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink3)', display: 'block' }}>Action starts with</label><input value={action} onChange={e => setAction(e.target.value)} placeholder="request.board" style={{ ...f, width: 150 }} /></div>
          <div><label style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink3)', display: 'block' }}>Person</label>{person ? <span style={{ fontSize: 13 }}><strong>{person.name}</strong> <button onClick={() => setPerson(null)} style={smallBtn}>Clear</button></span> : <PersonPicker onPick={setPerson} placeholder="Find a person" />}</div>
          <div><label style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink3)', display: 'block' }}>From</label><input type="date" value={from} onChange={e => setFrom(e.target.value)} style={f} /></div>
          <div><label style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink3)', display: 'block' }}>To</label><input type="date" value={to} onChange={e => setTo(e.target.value)} style={f} /></div>
          <button disabled={busy} onClick={() => search()} className="tbtn tbtn-teal">Search</button>
        </div>
        {err && <div style={{ color: 'var(--red)', marginBottom: 10 }}>{err}</div>}
        <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card)', overflow: 'hidden' }}>
          {rows.length === 0 && !err && !busy && <div style={{ padding: 22, textAlign: 'center', color: 'var(--ink3)' }}>No entries match.</div>}
          {rows.map(r => (
            <div key={r.id} style={{ borderBottom: '1px solid var(--border)', padding: '8px 14px', fontSize: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '150px 170px 1fr 90px 70px', gap: 10, alignItems: 'center', cursor: 'pointer' }} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <span style={{ color: 'var(--ink3)' }}>{new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', dateStyle: 'medium', timeStyle: 'short' })}</span>
                <strong>{r.actor}</strong><span>{r.action}{r.note ? <span style={{ color: 'var(--ink3)' }}> — {r.note}</span> : null}</span>
                <span style={{ color: 'var(--info)' }}>{r.ref ?? ''}</span><span style={{ color: 'var(--ink3)' }}>{open === r.id ? 'Hide' : 'Details'}</span>
              </div>
              {open === r.id && <pre style={{ margin: '8px 0 2px', padding: 10, background: 'var(--card-hi)', borderRadius: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11 }}>{JSON.stringify({ record_type: r.record_type, before: r.old_values, after: r.new_values }, null, 2)}</pre>}
            </div>
          ))}
        </div>
        {next && <div style={{ textAlign: 'center', marginTop: 12 }}><button disabled={busy} onClick={() => search(true)} style={smallBtn}>Load more</button></div>}
      </div>
    </div>
  )
}
