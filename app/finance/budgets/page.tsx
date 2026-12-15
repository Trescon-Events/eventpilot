'use client'
// event-dates: project-dates-ok — shows the Staff Portal project span next to each event as a label only


import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import PageHeader from '@/app/components/PageHeader'
import { Toast } from '@/app/components/ui'
import { api, box, inputStyle, smallBtn } from '../settings/ui'
import { fmtMoney, fmtDate } from '../requests/shared'

type SetRow = { id: string; scope: string; office_code: string | null; year: number | null; currency: string; status: string; revision_pending: boolean; total: number; original_total: number | null; proposed_total: number | null }
type EventRow = { event_id: string; name: string; start_date: string | null; end_date: string | null; sp_budget: number | null; sp_currency: string | null; mine: boolean; set: SetRow | null; mismatch: boolean | null; difference: number | null }
type Data = { year: number; events: EventRow[]; office_sets: SetRow[]; corporate_set: SetRow | null; offices: { code: string; name: string }[]; can_create_office: boolean; can_create_event: boolean }
const STATUS: Record<string, string> = { draft: 'Draft', submitted: 'Submitted, waiting for finance', reviewed: 'Reviewed by finance', awaiting_board: 'Waiting for the Board', approved: 'Approved by the Board', rejected: 'Rejected by the Board' }

/* Budgets (Release 1b): event breakdowns against the Staff Portal total, and the yearly office and corporate budgets. */
export default function BudgetsPage() {
  const router = useRouter()
  const [year, setYear] = useState(new Date().getFullYear() + (new Date().getMonth() >= 9 ? 1 : 0))
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const load = useCallback(async () => { const r = await api(`/api/finance/budgets?year=${year}`); if (r.ok) { setD(r.data); setErr('') } else setErr(r.error || 'Could not load') }, [year])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load and when the year changes
  useEffect(() => { setD(null); load() }, [load])

  async function create(body: Record<string, unknown>) {
    setBusy(true)
    const r = await api('/api/finance/budgets', 'POST', body)
    setBusy(false)
    if (r.ok) router.push(`/finance/budgets/${r.data.id}`)
    else setToast({ message: r.error || 'Failed', type: 'error' })
  }
  const link = { color: 'var(--info)', fontWeight: 700, textDecoration: 'none' } as const
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Budgets" />
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        {err && <div style={{ ...box, color: 'var(--ink2)' }}>{err}</div>}
        {!d && !err && <div style={{ color: 'var(--ink3)' }}>Loading…</div>}
        {d && (
          <>
            <div style={{ ...box }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>Office and corporate budgets</div>
                <select value={year} onChange={e => setYear(Number(e.target.value))} style={inputStyle}>{[2026, 2027, 2028, 2029].map(y => <option key={y} value={y}>{y}</option>)}</select>
                <span style={{ color: 'var(--ink3)', fontSize: 12 }}>Entered by finance per month, approved by the Board once a year.</span>
              </div>
              {[{ key: 'corporate', label: 'Corporate', set: d.corporate_set, body: { scope: 'corporate', year: d.year, currency: 'USD' } },
                ...d.offices.map(o => ({ key: o.code, label: o.name, set: d.office_sets.find(s => s.office_code === o.code) ?? null, body: { scope: 'office', office_code: o.code, year: d.year, currency: 'USD' } }))].map(x => (
                <div key={x.key} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '7px 0', borderBottom: '1px solid var(--border)', fontSize: 13, flexWrap: 'wrap' }}>
                  <div style={{ width: 160, fontWeight: 700 }}>{x.label}</div>
                  {x.set ? (
                    <>
                      <Link href={`/finance/budgets/${x.set.id}`} style={link}>Open</Link>
                      <span>{fmtMoney(x.set.total, x.set.currency)}</span>
                      {x.set.original_total !== null && Math.abs(x.set.original_total - x.set.total) >= 0.005 && <span style={{ color: 'var(--ink3)' }}>originally {fmtMoney(x.set.original_total, x.set.currency)}</span>}
                      <span style={{ color: 'var(--ink3)' }}>{STATUS[x.set.status]}{x.set.revision_pending ? ' · revision in progress' : ''}</span>
                    </>
                  ) : d.can_create_office ? <button disabled={busy} onClick={() => create(x.body)} style={smallBtn}>Start the {d.year} budget</button> : <span style={{ color: 'var(--ink3)' }}>Not entered yet</span>}
                </div>
              ))}
            </div>

            <div style={{ ...box }}>
              <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>Event budgets</div>
              <div style={{ color: 'var(--ink3)', fontSize: 12, marginBottom: 10 }}>The total comes from the Staff Portal (read only here). Budget owners enter the breakdown by expense type and month.</div>
              {d.events.length === 0 && <div style={{ color: 'var(--ink3)', fontSize: 13 }}>No event has a Staff Portal budget yet. It arrives with the next sync.</div>}
              {d.events.map(e => (
                <div key={e.event_id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '7px 0', borderBottom: '1px solid var(--border)', fontSize: 13, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontWeight: 700 }}>{e.name}{e.mine ? <span style={{ color: 'var(--ink3)', fontWeight: 600 }}> · yours</span> : null}</div>
                    <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{fmtDate(e.start_date)}{e.end_date ? ` to ${fmtDate(e.end_date)}` : ''}</div>
                  </div>
                  <div style={{ width: 190 }}>Staff Portal: {e.sp_budget === null ? <span style={{ color: 'var(--ink3)' }}>none yet</span> : fmtMoney(e.sp_budget, e.sp_currency ?? 'USD')}</div>
                  {e.set ? (
                    <>
                      <div style={{ width: 170 }}>Breakdown: {fmtMoney(e.set.total, e.set.currency)}</div>
                      {e.mismatch && <span style={{ color: 'var(--red)', fontWeight: 700 }}>⚠ {e.difference! > 0 ? 'over' : 'under'} by {fmtMoney(Math.abs(e.difference!), e.set.currency)}</span>}
                      {e.mismatch === false && <span style={{ color: 'var(--ink3)' }}>matches</span>}
                      <span style={{ color: 'var(--ink3)' }}>{STATUS[e.set.status]}</span>
                      <Link href={`/finance/budgets/${e.set.id}`} style={link}>Open</Link>
                    </>
                  ) : (d.can_create_event || e.mine) ? <button disabled={busy} onClick={() => create({ scope: 'event', event_id: e.event_id, currency: e.sp_currency ?? 'USD' })} style={smallBtn}>Enter the breakdown</button> : <span style={{ color: 'var(--ink3)' }}>No breakdown yet</span>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
