'use client'

import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { Toast } from '@/app/components/ui'
import { api, box, inputStyle, smallBtn } from '../../settings/ui'
import { fmtMoney } from '../../requests/shared'

type Cells = { budget: number; original: number | null; proposed: number | null; committed: number; paid: number; in_approval: number }
type TypeRow = Cells & { type_id: string; type_name: string; group_name: string; remaining: number; months: (Cells & { period: string; remaining: number })[] }
type Line = { id: string; expense_type_id: string; period: string; amount: number; original_amount: number | null; proposed_amount: number | null; note: string | null }
type D = {
  set: { id: string; scope: string; currency: string; status: string; revision_pending: boolean; revision_reason: string | null; year: number | null }
  label: string; budget_in_force: boolean; no_rate: number; types: TypeRow[]; totals: Cells & { remaining: number }
  staff_portal: null | { total: number | null; currency: string | null; breakdown_total: number; breakdown_currency: string; difference: number | null; matches: boolean | null; note: string }
  lines: Line[]; expense_types: { id: string; name: string; group_name: string }[]; waiting_for_board: boolean
  can: { edit: boolean; submit: boolean; submit_revision: boolean; review: boolean; board: boolean }
}
type Draft = { key: string; expense_type_id: string; month: string; amount: string; note: string }
const STATUS: Record<string, string> = { draft: 'Draft', submitted: 'Submitted, waiting for finance', reviewed: 'Reviewed by finance', awaiting_board: 'Waiting for the Board', approved: 'Approved by the Board', rejected: 'Rejected by the Board' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthName = (p: string) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`
let n = 0

export default function BudgetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [d, setD] = useState<D | null>(null)
  const [err, setErr] = useState('')
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const say = (message: string, type: 'success' | 'error' = 'error') => setToast({ message, type })

  const load = useCallback(async () => {
    const r = await api(`/api/finance/budgets/${id}`)
    if (!r.ok) { setErr(r.error || 'Could not load'); return }
    const x = r.data as D
    setD(x); setErr('')
    setDrafts(x.lines.map(l => ({ key: l.id, expense_type_id: l.expense_type_id, month: l.period.slice(0, 7), amount: String(l.proposed_amount ?? l.amount), note: l.note ?? '' })))
  }, [id])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load() }, [load])

  if (err) return <div style={{ padding: 24, color: 'var(--ink3)' }}>{err} <Link href="/finance/budgets" style={{ color: 'var(--info)' }}>Back to budgets</Link></div>
  if (!d) return <div style={{ padding: 24, color: 'var(--ink3)' }}>Loading…</div>
  const s = d.set, isEvent = s.scope === 'event', revising = !isEvent && s.status === 'approved'

  async function save() {
    setBusy(true)
    const lines = drafts.filter(x => x.expense_type_id && x.month && x.amount !== '').map(x => ({ expense_type_id: x.expense_type_id, period: x.month, amount: Number(x.amount), note: x.note }))
    const r = await api(`/api/finance/budgets/${id}/lines`, 'PUT', { lines })
    if (r.ok) say(r.data.changed ? 'Saved.' : 'Nothing changed.', 'success'); else say(r.error || 'Could not save')
    await load(); setBusy(false)
  }
  async function act(action: string, needReason = false) {
    if (needReason && !reason.trim()) { say('Please write a reason first.'); return }
    setBusy(true)
    const r = await api(`/api/finance/budgets/${id}/action`, 'POST', { action, reason })
    if (r.ok) { say('Done.', 'success'); setReason('') } else say(r.error || 'Failed')
    await load(); setBusy(false)
  }
  const upd = (key: string, patch: Partial<Draft>) => setDrafts(ds => ds.map(x => (x.key === key ? { ...x, ...patch } : x)))
  const th = { textAlign: 'right', padding: '4px 8px', fontSize: 12, color: 'var(--ink3)' } as const
  const td = { textAlign: 'right', padding: '4px 8px', fontSize: 13 } as const
  const orig = (c: Cells) => (c.original !== null && Math.abs((c.original ?? 0) - c.budget) >= 0.005 ? <div style={{ color: 'var(--ink3)', fontSize: 11 }}>Originally {fmtMoney(c.original, 'USD')}, revised to {fmtMoney(c.budget, 'USD')}</div> : null)

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal · Budgets" title={d.label} />
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        <div style={{ marginBottom: 12 }}><Link href="/finance/budgets" style={{ color: 'var(--info)', fontSize: 13 }}>← All budgets</Link></div>
        <div style={{ ...box }}>
          <strong>{STATUS[s.status]}</strong>{s.revision_pending ? ' · a revision is in progress' : ''} · amounts entered in {s.currency}; the table below is in USD at the monthly rate.
          {!d.budget_in_force && <div style={{ color: 'var(--ink3)', fontSize: 12, marginTop: 4 }}>{isEvent ? 'Until this breakdown is submitted it is not used in the budget box.' : 'Until the Board approves this budget it is not used in the budget box.'}</div>}
          {d.staff_portal && (
            <div style={{ marginTop: 8, fontSize: 13, color: d.staff_portal.matches === false ? 'var(--red)' : 'var(--ink2)', fontWeight: d.staff_portal.matches === false ? 700 : 400 }}>
              {d.staff_portal.matches === false ? '⚠ ' : ''}Staff Portal total: {d.staff_portal.total === null ? 'none' : fmtMoney(d.staff_portal.total, d.staff_portal.currency ?? s.currency)} · breakdown total: {fmtMoney(d.staff_portal.breakdown_total, s.currency)}. {d.staff_portal.note}
            </div>
          )}
          {d.no_rate > 0 && <div style={{ color: 'var(--red)', fontSize: 12, marginTop: 4 }}>{d.no_rate} item(s) have no exchange rate and are not counted. Ask finance to set the rate.</div>}
          {s.revision_reason && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>Revision reason: {s.revision_reason}</div>}
        </div>

        <div style={{ ...box }}>
          <div style={{ fontWeight: 800, marginBottom: 8 }}>The four numbers</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={{ ...th, textAlign: 'left' }}>Expense type</th><th style={th}>Budget</th><th style={th}>Committed</th><th style={th}>Paid</th><th style={th}>Remaining</th></tr></thead>
            <tbody>
              {d.types.map(t => (
                <tr key={t.type_id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ ...td, textAlign: 'left' }}><div>{t.group_name} › {t.type_name}</div>{orig(t)}{t.proposed !== null && <div style={{ color: 'var(--info)', fontSize: 11 }}>Proposed: {fmtMoney(t.proposed, 'USD')} (waiting)</div>}</td>
                  <td style={td}>{fmtMoney(t.budget, 'USD')}</td><td style={td}>{fmtMoney(t.committed, 'USD')}</td><td style={td}>{fmtMoney(t.paid, 'USD')}</td>
                  <td style={{ ...td, color: t.remaining < 0 ? 'var(--red)' : 'var(--ink)', fontWeight: 700 }}>{fmtMoney(t.remaining, 'USD')}</td>
                </tr>
              ))}
              <tr style={{ borderTop: '2px solid var(--border)', fontWeight: 800 }}>
                <td style={{ ...td, textAlign: 'left' }}>Total{orig(d.totals)}</td><td style={td}>{fmtMoney(d.totals.budget, 'USD')}</td><td style={td}>{fmtMoney(d.totals.committed, 'USD')}</td><td style={td}>{fmtMoney(d.totals.paid, 'USD')}</td>
                <td style={{ ...td, color: d.totals.remaining < 0 ? 'var(--red)' : 'var(--ink)' }}>{fmtMoney(d.totals.remaining, 'USD')}</td>
              </tr>
            </tbody>
          </table>
          <div style={{ color: 'var(--ink3)', fontSize: 11, marginTop: 6 }}>Committed = approved, not yet paid. Remaining = budget minus committed minus paid. Requests still in approval are not counted here.</div>
        </div>

        <div style={{ ...box }}>
          <div style={{ fontWeight: 800, marginBottom: 8 }}>Lines ({s.currency}) {revising && <span style={{ color: 'var(--ink3)', fontWeight: 500, fontSize: 12 }}>· edits become a proposed revision that the Board must approve</span>}</div>
          {drafts.length === 0 && <div style={{ color: 'var(--ink3)', fontSize: 13, marginBottom: 8 }}>No lines yet. Add one for each expense type and the month you expect to spend it.</div>}
          {drafts.map(x => {
            const ln = d.lines.find(l => l.id === x.key)
            return (
              <div key={x.key} style={{ display: 'flex', gap: 8, marginBottom: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <select disabled={!d.can.edit || !!ln} value={x.expense_type_id} onChange={e => upd(x.key, { expense_type_id: e.target.value })} style={{ ...inputStyle, width: 300 }}>
                  <option value="">Expense type…</option>{d.expense_types.map(t => <option key={t.id} value={t.id}>{t.group_name} › {t.name}</option>)}
                </select>
                <input type="month" disabled={!d.can.edit || !!ln} value={x.month} onChange={e => upd(x.key, { month: e.target.value })} style={inputStyle} />
                <input type="number" min="0" step="0.01" disabled={!d.can.edit} value={x.amount} onChange={e => upd(x.key, { amount: e.target.value })} style={{ ...inputStyle, width: 130 }} />
                <input disabled={!d.can.edit} value={x.note} onChange={e => upd(x.key, { note: e.target.value })} placeholder="Note (optional)" style={{ ...inputStyle, width: 200 }} />
                {ln && ln.original_amount !== null && Math.abs(ln.original_amount - ln.amount) >= 0.005 && <span style={{ color: 'var(--ink3)', fontSize: 12 }}>Originally {fmtMoney(ln.original_amount, s.currency)}, revised to {fmtMoney(ln.amount, s.currency)}</span>}
                {ln && ln.proposed_amount !== null && <span style={{ color: 'var(--info)', fontSize: 12 }}>was {fmtMoney(ln.amount, s.currency)}</span>}
              </div>
            )
          })}
          {d.can.edit && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button onClick={() => setDrafts(ds => [...ds, { key: `new${n++}`, expense_type_id: '', month: isEvent ? '' : `${s.year}-01`, amount: '', note: '' }])} style={smallBtn}>+ Add a line</button>
              <button disabled={busy} onClick={save} className="tbtn tbtn-teal">Save lines</button>
            </div>
          )}
          {!d.can.edit && !isEvent && s.status === 'awaiting_board' && <div style={{ color: 'var(--ink3)', fontSize: 12 }}>Waiting for the Board, so the lines are locked.</div>}
        </div>

        {(d.can.submit || d.can.submit_revision || d.can.review || d.can.board || d.set.revision_pending) && (
          <div style={{ ...box }}>
            <div style={{ fontWeight: 800, marginBottom: 8 }}>Next step</div>
            <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} placeholder="Reason or comment (needed for a revision, a send back or a rejection)" style={{ ...inputStyle, width: '100%', marginBottom: 8, resize: 'vertical' }} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {d.can.submit && <button disabled={busy} onClick={() => act('submit')} className="tbtn tbtn-teal">{isEvent ? 'Submit the breakdown to finance' : 'Send to the Board for approval'}</button>}
              {d.can.submit_revision && d.set.revision_pending && <button disabled={busy} onClick={() => act('submit_revision', true)} className="tbtn tbtn-teal">Send the revision to the Board</button>}
              {d.can.submit_revision && d.set.revision_pending && <button disabled={busy} onClick={() => act('withdraw_revision')} style={smallBtn}>Drop the proposed changes</button>}
              {d.can.review && <button disabled={busy} onClick={() => act('review')} className="tbtn tbtn-teal">Mark as reviewed</button>}
              {d.can.review && <button disabled={busy} onClick={() => act('send_back', true)} style={smallBtn}>Send back to the owner</button>}
              {d.can.board && <button disabled={busy} onClick={() => act('approve')} className="tbtn tbtn-teal">{s.status === 'awaiting_board' ? 'Approve the yearly budget' : 'Approve the revision'}</button>}
              {d.can.board && <button disabled={busy} onClick={() => act('reject', true)} style={{ ...smallBtn, color: 'var(--red)' }}>Reject</button>}
            </div>
          </div>
        )}
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
