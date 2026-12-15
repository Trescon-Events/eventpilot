'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { Toast } from '@/app/components/ui'
import { api, box, inputStyle, smallBtn } from '../settings/ui'
import BudgetBox, { type Box } from '../budgets/BudgetBox'
import { StatusChip, fmtMoney, fmtDate, daysSince, type Req } from '../requests/shared'

type Opt = { approve: boolean; hold: boolean; reject: boolean; ask_info: boolean; why?: string } | null
type Row = Req & { trail: { step: string; action: string; comment: string | null; at: string; by: string }[]; documents: { id: string; kind: string; file_name: string }[]; board: Opt; budget?: Box | null }
const STEP = { internal: 'Internal', finance: 'Finance', board: 'Board' } as Record<string, string>
const ACT = { approve: 'approved', send_back: 'sent back', reject: 'rejected', hold: 'held', ask_info: 'asked a question', skipped: 'skipped', auto_moved: 'moved on automatically', answered: 'answered' } as Record<string, string>

/* The Board screen: one row per request, with files and the trail so far. Approve one by one, or tick several and approve together. */
export default function BoardPage() {
  const [tab, setTab] = useState<'waiting' | 'decided'>('waiting')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [budgetsWaiting, setBudgetsWaiting] = useState<{ id: string; label: string; revision: boolean; reason: string | null }[]>([])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { api('/api/finance/budgets?waiting=1').then(r => { if (r.ok) setBudgetsWaiting(r.data.waiting ?? []) }) }, [])
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)

  const load = useCallback(async () => {
    const r = await api(`/api/finance/board?tab=${tab}`)
    if (r.ok) { setRows(r.data); setErr('') } else { setRows([]); setErr(r.error || 'Could not load') }
  }, [tab])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load and when the tab changes
  useEffect(() => { setRows(null); setSel(new Set()); setOpen(null); load() }, [load])

  async function act(ids: string[], action: string, comment = '') {
    setBusy(true)
    const r = await api('/api/finance/board', 'POST', { ids, action, comment })
    if (!r.ok) setToast({ message: r.error || 'Failed', type: 'error' })
    else {
      const bad = r.data.results.filter((x: { ok: boolean }) => !x.ok)
      setToast({ message: bad.length ? `${ids.length - bad.length} done, ${bad.length} failed: ${bad[0].error}` : `${ids.length} done.`, type: bad.length ? 'error' : 'success' })
    }
    setNote(''); setOpen(null); setSel(new Set()); await load(); setBusy(false)
  }
  const canApprove = (r: Row) => !!r.board?.approve
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const ticked = [...sel]

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Board approvals" />
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14, alignItems: 'center' }}>
          {([['waiting', 'Waiting for the Board'], ['decided', 'Recently decided']] as const).map(([k, t]) => (
            <button key={k} onClick={() => setTab(k)} style={{ ...smallBtn, padding: '8px 14px', fontWeight: 800, background: tab === k ? 'var(--card-hi)' : 'transparent', color: tab === k ? 'var(--ink)' : 'var(--ink3)' }}>{t}</button>
          ))}
          {tab === 'waiting' && ticked.length > 0 && <button disabled={busy} onClick={() => act(ticked.filter(id => rows?.find(r => r.id === id && canApprove(r))), 'approve')} className="tbtn tbtn-teal" style={{ marginLeft: 'auto' }}>Approve {ticked.length} ticked</button>}
        </div>
        {tab === 'waiting' && budgetsWaiting.length > 0 && (
          <div style={{ ...box, marginBottom: 14 }}>
            <div style={{ fontWeight: 800, marginBottom: 6 }}>Budgets waiting for the Board</div>
            {budgetsWaiting.map(b => <div key={b.id} style={{ fontSize: 13, padding: '3px 0' }}><Link href={`/finance/budgets/${b.id}`} style={{ color: 'var(--info)', fontWeight: 700 }}>{b.label}</Link> <span style={{ color: 'var(--ink3)' }}>{b.revision ? `revision${b.reason ? `: ${b.reason}` : ''}` : 'yearly approval'}</span></div>)}
          </div>
        )}
        {err && <div style={{ color: 'var(--red)', marginBottom: 10 }}>{err}</div>}
        {rows === null && <div style={{ color: 'var(--ink3)' }}>Loading…</div>}
        {rows?.length === 0 && !err && <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 28, textAlign: 'center', color: 'var(--ink3)' }}>{tab === 'waiting' ? 'Nothing is waiting for the Board.' : 'Nothing decided yet.'}</div>}
        {rows?.map(r => (
          <div key={r.id} style={{ ...box, borderColor: r.urgent ? 'var(--red-border)' : undefined }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              {tab === 'waiting' && <input type="checkbox" disabled={!canApprove(r)} checked={sel.has(r.id)} onChange={() => toggle(r.id)} style={{ marginTop: 4 }} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Link href={`/finance/requests/${r.id}`} style={{ color: 'var(--ink3)', fontWeight: 800, textDecoration: 'none' }}>{r.ref}</Link>
                  <StatusChip status={r.status} label={r.status_label} />
                  {r.urgent && <span style={{ color: 'var(--red)', fontWeight: 800, fontSize: 12 }}>⚡ URGENT — {r.urgent_reason}</span>}
                  {tab === 'waiting' && <span style={{ color: 'var(--ink3)', fontSize: 12 }}>waiting {daysSince(r.waiting_since)} day(s)</span>}
                </div>
                <div style={{ fontWeight: 700, margin: '6px 0 2px' }}>{r.description}</div>
                <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.vendor_name ?? r.payee_name ?? ''}{r.vendor_name || r.payee_name ? ' · ' : ''}{r.group_name} › {r.type_name} · by {r.requester_name} · due {fmtDate(r.due_date)}</div>
                <div style={{ marginTop: 6, fontSize: 12 }}>
                  {r.documents.length === 0 && <span style={{ color: 'var(--red)' }}>No files attached</span>}
                  {r.documents.map(d => <a key={d.id} href={`/api/finance/documents/${d.id}`} style={{ color: 'var(--info)', marginRight: 12 }}>{d.file_name}</a>)}
                </div>
                <div style={{ marginTop: 6, color: 'var(--ink2)', fontSize: 12 }}>
                  {r.trail.map((t, i) => <span key={i}>{i ? ' → ' : ''}{STEP[t.step]} {ACT[t.action] ?? t.action}{t.by ? ` (${t.by})` : ''}{t.comment && t.action !== 'approve' ? ` “${t.comment}”` : ''}</span>)}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 800, fontSize: 16 }}>{fmtMoney(r.amount, r.currency)}</div>
                {r.currency !== 'USD' && <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.amount_usd !== null ? `≈ ${fmtMoney(r.amount_usd, 'USD')}` : 'no rate set yet'}</div>}
              </div>
            </div>
            {tab === 'waiting' && <BudgetBox budget={r.budget} />}
            {r.board && (
              <div style={{ marginTop: 10 }}>
                {r.board.why && <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 6 }}>{r.board.why}</div>}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {r.board.approve && <button disabled={busy} onClick={() => act([r.id], 'approve')} className="tbtn tbtn-teal">{r.status === 'on_hold' ? 'Release and approve' : 'Approve'}</button>}
                  {(r.board.hold || r.board.reject || r.board.ask_info) && <button disabled={busy} onClick={() => { setOpen(open === r.id ? null : r.id); setNote('') }} style={smallBtn}>Hold / ask / reject…</button>}
                </div>
                {open === r.id && (
                  <div style={{ marginTop: 8 }}>
                    <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Say why (required)" style={{ ...inputStyle, width: '100%', marginBottom: 8, resize: 'vertical' }} />
                    <div style={{ display: 'flex', gap: 8 }}>
                      {r.board.hold && <button disabled={busy} onClick={() => act([r.id], 'hold', note)} style={smallBtn}>Hold</button>}
                      {r.board.ask_info && <button disabled={busy} onClick={() => act([r.id], 'ask_info', note)} style={smallBtn}>Ask for more information</button>}
                      {r.board.reject && <button disabled={busy} onClick={() => act([r.id], 'reject', note)} style={{ ...smallBtn, color: 'var(--red)' }}>Reject</button>}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
