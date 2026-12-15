'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { Toast } from '@/app/components/ui'
import { api, box, inputStyle, smallBtn, PersonPicker, type Person } from '../settings/ui'
import { fmtMoney, fmtDate } from '../requests/shared'

type Sub = {
  id: string; tool_name: string; owner_staff_id: string | null; owner_name: string | null; purpose: string | null; billing_cycle: string; next_renewal_date: string | null
  amount: number; currency: string; card_last4: string | null; cost_kind: string; event_id: string | null; office_code: string | null; expense_type_id: string | null; type_name: string | null
  status: string; cancelled_reason: string | null; can_edit: boolean; cancel_it: boolean; date_passed: boolean
  renewal_request: { id: string; ref: string; status: string; status_label: string } | null
}
type Hist = { id: string; ref: string; kind: string; status_label: string; amount: number; currency: string; due_date: string; payment: { amount_paid: number; currency: string; paid_date: string } | null }
const CYCLE = { monthly: 'Monthly', yearly: 'Yearly', usage: 'Usage credits' } as Record<string, string>
const lab: React.CSSProperties = { fontSize: 11, fontWeight: 800, color: 'var(--ink3)', display: 'block', marginBottom: 3 }

const blank = { tool_name: '', purpose: '', billing_cycle: 'monthly', next_renewal_date: '', amount: '', currency: 'USD', card_last4: '', cost_kind: 'corporate', office_code: '', event_id: '', expense_type_id: '' }

/* The subscription register. Finance admins add and edit; owners and the Board can see. Only the last 4 digits of a card are kept. */
export default function SubscriptionsPage() {
  const [rows, setRows] = useState<Sub[] | null>(null)
  const [err, setErr] = useState('')
  const [form, setForm] = useState<(typeof blank & { id?: string }) | null>(null)
  const [owner, setOwner] = useState<Person | null>(null)
  const [offices, setOffices] = useState<{ code: string; name: string }[]>([])
  const [events, setEvents] = useState<{ id: string; name: string }[]>([])
  const [types, setTypes] = useState<{ id: string; name: string }[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [hist, setHist] = useState<Hist[]>([])
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const say = (message: string, type: 'success' | 'error' = 'error') => setToast({ message, type })
  const load = useCallback(async () => { const r = await api('/api/finance/subscriptions'); if (r.ok) setRows(r.data); else { setRows([]); setErr(r.error || 'Could not load') } }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load(); api('/api/finance/offices').then(r => { if (r.ok) setOffices(r.data) }); api('/api/finance/events').then(r => { if (r.ok) setEvents(r.data) }); api('/api/finance/types').then(r => { if (r.ok) setTypes(r.data.types.filter((t: { active: boolean }) => t.active)) }) }, [load])

  const canEdit = !!rows?.[0]?.can_edit
  async function showHistory(id: string) { if (open === id) return setOpen(null); setOpen(id); setHist([]); const r = await api(`/api/finance/subscriptions/${id}`); if (r.ok) setHist(r.data) }
  async function save() {
    if (!form) return
    setBusy(true)
    const body = { ...form, owner_staff_id: owner?.id, event_id: form.cost_kind === 'event' ? form.event_id : undefined, office_code: form.cost_kind === 'office' ? form.office_code : undefined, expense_type_id: form.expense_type_id || undefined }
    const r = form.id ? await api('/api/finance/subscriptions', 'PATCH', { ...body, id: form.id }) : await api('/api/finance/subscriptions', 'POST', body)
    setBusy(false)
    if (!r.ok) return say(r.error || 'Could not save')
    say('Saved.', 'success'); setForm(null); setOwner(null); load()
  }
  function edit(s: Sub) {
    setForm({ id: s.id, tool_name: s.tool_name, purpose: s.purpose ?? '', billing_cycle: s.billing_cycle, next_renewal_date: s.next_renewal_date ?? '', amount: String(s.amount), currency: s.currency, card_last4: s.card_last4 ?? '', cost_kind: s.cost_kind, office_code: s.office_code ?? '', event_id: s.event_id ?? '', expense_type_id: s.expense_type_id ?? '' })
    setOwner(s.owner_staff_id ? { id: s.owner_staff_id, name: s.owner_name ?? '', email: '' } : null)
  }
  async function cancel(s: Sub) {
    const reason = window.prompt(`Why is ${s.tool_name} being cancelled?`); if (!reason) return
    const r = await api('/api/finance/subscriptions', 'PATCH', { id: s.id, cancel: true, reason }); say(r.ok ? 'Marked as cancelled.' : r.error || 'Failed', r.ok ? 'success' : 'error'); load()
  }
  const set = (k: keyof typeof blank, v: string) => setForm(f => (f ? { ...f, [k]: v } : f))

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Subscriptions" />
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        {err && <div style={{ color: 'var(--red)', marginBottom: 10 }}>{err}</div>}
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontSize: 12, color: 'var(--ink3)', flex: 1 }}>14 days before each renewal, a request is raised automatically and goes through approval. Only the last 4 digits of a card are stored.</div>
          {canEdit && !form && <button onClick={() => { setForm({ ...blank }); setOwner(null) }} className="tbtn tbtn-teal">+ Add subscription</button>}
        </div>

        {form && (
          <div style={box}>
            <div style={{ fontWeight: 800, marginBottom: 10 }}>{form.id ? 'Edit subscription' : 'New subscription'}</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: '2 1 220px' }}><label style={lab}>Tool</label><input value={form.tool_name} onChange={e => set('tool_name', e.target.value)} style={{ ...inputStyle, width: '100%' }} /></div>
              <div style={{ flex: '1 1 160px' }}><label style={lab}>Billing</label><select value={form.billing_cycle} onChange={e => set('billing_cycle', e.target.value)} style={{ ...inputStyle, width: '100%' }}><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="usage">Usage credits</option></select></div>
              <div style={{ flex: '1 1 160px' }}><label style={lab}>Next renewal</label><input type="date" value={form.next_renewal_date} onChange={e => set('next_renewal_date', e.target.value)} style={{ ...inputStyle, width: '100%' }} /></div>
              <div style={{ flex: '1 1 120px' }}><label style={lab}>Expected amount</label><input value={form.amount} onChange={e => set('amount', e.target.value)} inputMode="decimal" style={{ ...inputStyle, width: '100%' }} /></div>
              <div style={{ flex: '0 0 90px' }}><label style={lab}>Currency</label><input value={form.currency} onChange={e => set('currency', e.target.value.toUpperCase())} maxLength={3} style={{ ...inputStyle, width: '100%' }} /></div>
              <div style={{ flex: '0 0 120px' }}><label style={lab}>Card: last 4 digits</label><input value={form.card_last4} onChange={e => set('card_last4', e.target.value)} maxLength={4} inputMode="numeric" placeholder="1234" style={{ ...inputStyle, width: '100%' }} /></div>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
              <div style={{ flex: '2 1 260px' }}><label style={lab}>What it is for</label><input value={form.purpose} onChange={e => set('purpose', e.target.value)} style={{ ...inputStyle, width: '100%' }} /></div>
              <div style={{ flex: '1 1 200px' }}><label style={lab}>Owner (gets the renewal request)</label>{owner ? <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><strong style={{ fontSize: 13 }}>{owner.name}</strong><button onClick={() => setOwner(null)} style={smallBtn}>Change</button></div> : <PersonPicker onPick={setOwner} />}</div>
              <div style={{ flex: '1 1 160px' }}><label style={lab}>Cost belongs to</label><select value={form.cost_kind} onChange={e => set('cost_kind', e.target.value)} style={{ ...inputStyle, width: '100%' }}><option value="corporate">Corporate</option><option value="office">An office</option><option value="event">An event</option></select></div>
              {form.cost_kind === 'office' && <div style={{ flex: '1 1 160px' }}><label style={lab}>Office</label><select value={form.office_code} onChange={e => set('office_code', e.target.value)} style={{ ...inputStyle, width: '100%' }}><option value="">Choose</option>{offices.map(o => <option key={o.code} value={o.code}>{o.name}</option>)}</select></div>}
              {form.cost_kind === 'event' && <div style={{ flex: '1 1 200px' }}><label style={lab}>Event</label><select value={form.event_id} onChange={e => set('event_id', e.target.value)} style={{ ...inputStyle, width: '100%' }}><option value="">Choose</option>{events.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></div>}
              <div style={{ flex: '1 1 200px' }}><label style={lab}>Expense type (default: Software and subscriptions)</label><select value={form.expense_type_id} onChange={e => set('expense_type_id', e.target.value)} style={{ ...inputStyle, width: '100%' }}><option value="">Software and subscriptions</option>{types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}><button disabled={busy} onClick={save} className="tbtn tbtn-teal">{busy ? 'Saving…' : 'Save'}</button><button onClick={() => { setForm(null); setOwner(null) }} style={smallBtn}>Cancel</button></div>
          </div>
        )}

        {rows === null && <div style={{ color: 'var(--ink3)' }}>Loading…</div>}
        {rows?.length === 0 && !err && <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 24, textAlign: 'center', color: 'var(--ink3)' }}>{canEdit ? 'No subscriptions yet. Add the tools the company pays for.' : 'No subscriptions to show.'}</div>}
        {rows?.map(s => (
          <div key={s.id} style={{ ...box, opacity: s.status === 'cancelled' ? 0.6 : 1 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>{s.tool_name} {s.status === 'cancelled' && <span style={{ color: 'var(--ink3)', fontWeight: 600, fontSize: 12 }}>· cancelled{s.cancelled_reason ? `: ${s.cancelled_reason}` : ''}</span>}</div>
                <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{s.purpose ?? ''}{s.purpose ? ' · ' : ''}owner {s.owner_name ?? 'not set'} · {s.type_name ?? ''}{s.card_last4 ? ` · card ••••${s.card_last4}` : ''}</div>
                {s.cancel_it && <div style={{ color: 'var(--red)', fontWeight: 800, fontSize: 12, marginTop: 4 }}>Its renewal was rejected — cancel it with the provider before {fmtDate(s.next_renewal_date)}, then mark it cancelled here.</div>}
                {s.date_passed && !s.cancel_it && <div style={{ color: 'var(--red)', fontSize: 12, marginTop: 4 }}>The renewal date has passed. Update it if the tool has renewed.</div>}
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 800 }}>{fmtMoney(s.amount, s.currency)} <span style={{ color: 'var(--ink3)', fontWeight: 600, fontSize: 12 }}>{CYCLE[s.billing_cycle]}</span></div>
                {s.billing_cycle !== 'usage' && <div style={{ color: 'var(--ink2)', fontSize: 12 }}>renews {fmtDate(s.next_renewal_date)}</div>}
                {s.renewal_request && <div style={{ fontSize: 12 }}><Link href={`/finance/requests/${s.renewal_request.id}`} style={{ color: 'var(--info)' }}>{s.renewal_request.ref}</Link> · {s.renewal_request.status_label}</div>}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button onClick={() => showHistory(s.id)} style={smallBtn}>{open === s.id ? 'Hide history' : 'History'}</button>
              {s.can_edit && s.status === 'active' && <><button onClick={() => edit(s)} style={smallBtn}>Edit</button><button onClick={() => cancel(s)} style={{ ...smallBtn, color: 'var(--red)' }}>Mark cancelled</button></>}
            </div>
            {open === s.id && (
              <div style={{ marginTop: 8, fontSize: 13 }}>
                {hist.length === 0 && <div style={{ color: 'var(--ink3)' }}>No renewals or top-ups raised yet.</div>}
                {hist.map(h => <div key={h.id} style={{ display: 'flex', gap: 12, padding: '4px 0', borderTop: '1px solid var(--border)' }}><Link href={`/finance/requests/${h.id}`} style={{ color: 'var(--info)', width: 90 }}>{h.ref}</Link><span style={{ width: 90 }}>{h.kind === 'top_up' ? 'Top-up' : 'Renewal'}</span><span style={{ flex: 1 }}>due {fmtDate(h.due_date)} · {h.status_label}</span><span>{h.payment ? `paid ${fmtMoney(h.payment.amount_paid, h.payment.currency)} on ${fmtDate(h.payment.paid_date)}` : fmtMoney(h.amount, h.currency)}</span></div>)}
              </div>
            )}
          </div>
        ))}
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
