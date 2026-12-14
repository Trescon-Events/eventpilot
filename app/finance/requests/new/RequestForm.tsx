'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Toast } from '@/app/components/ui'
import { api, box, inputStyle, smallBtn } from '../../settings/ui'
import type { Req } from '../shared'

type Group = { code: string; name: string; kind: string }
type EType = { id: string; group_code: string; name: string }
type Ev = { id: string; name: string }
type Office = { code: string; name: string }
type Vendor = { id: string; name: string }
type Commit = { id: string; description: string; agreed_total: number; currency: string; remaining: number }
type Pending = { file: File; kind: string }
type Sub = { id: string; tool_name: string; currency: string; amount: number; expense_type_id: string | null }

const CURRENCIES = ['AED', 'INR', 'USD', 'SAR', 'AUD', 'EUR', 'GBP', 'SGD', 'IDR', 'MYR']
const KINDS: [string, string][] = [['invoice', 'Invoice'], ['quote', 'Quote'], ['po', 'Purchase order'], ['receipt', 'Receipt'], ['other', 'Other']]
const label: React.CSSProperties = { fontSize: 12, fontWeight: 800, color: 'var(--ink2)', marginBottom: 4, display: 'block' }
const field: React.CSSProperties = { ...inputStyle, width: '100%' }

export default function RequestForm() {
  const router = useRouter()
  const editId = useSearchParams().get('edit')
  const [groups, setGroups] = useState<Group[]>([]); const [types, setTypes] = useState<EType[]>([])
  const [events, setEvents] = useState<Ev[]>([]); const [offices, setOffices] = useState<Office[]>([])

  const [kind, setKind] = useState<'vendor_payment' | 'reimbursement' | 'top_up' | 'subscription_renewal'>('vendor_payment')
  const [subs, setSubs] = useState<Sub[]>([]); const [subId, setSubId] = useState('')
  const [costKind, setCostKind] = useState<'event' | 'office' | 'corporate'>('event')
  const [eventId, setEventId] = useState(''); const [office, setOffice] = useState('')
  const [typeId, setTypeId] = useState('')
  const [vendor, setVendor] = useState<Vendor | null>(null); const [vq, setVq] = useState(''); const [vHits, setVHits] = useState<Vendor[]>([])
  const [description, setDescription] = useState(''); const [amount, setAmount] = useState(''); const [currency, setCurrency] = useState('AED')
  const [dueDate, setDueDate] = useState('')
  const [stage, setStage] = useState<'planned' | 'invoice_received'>('planned')
  const [paymentKind, setPaymentKind] = useState('full')
  const [commits, setCommits] = useState<Commit[]>([]); const [commitId, setCommitId] = useState(''); const [newTotal, setNewTotal] = useState('')
  const [urgent, setUrgent] = useState(false); const [urgentReason, setUrgentReason] = useState('')
  const [files, setFiles] = useState<Pending[]>([]); const fileInput = useRef<HTMLInputElement>(null)
  const [draftId, setDraftId] = useState<string | null>(editId)
  const [busy, setBusy] = useState(false); const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [status, setStatus] = useState<string>('')

  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => {
    api('/api/finance/types').then(r => { if (r.ok) { setGroups(r.data.groups); setTypes(r.data.types) } })
    api('/api/finance/events').then(r => { if (r.ok) setEvents(r.data) })
    api('/api/finance/offices').then(r => { if (r.ok) setOffices(r.data) })
    api('/api/finance/subscriptions?pick=1').then(r => { if (r.ok) setSubs(r.data) })
  }, [])
  // Editing a draft / sent-back request: fill the form from it.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => {
    if (!editId) return
    api(`/api/finance/requests/${editId}`).then(r => {
      if (!r.ok) { setToast({ message: r.error || 'Could not load the request', type: 'error' }); return }
      const q: Req = r.data.request
      setStatus(q.status); setKind(q.kind as 'vendor_payment'); setSubId(q.subscription_id ?? ''); setCostKind(q.cost_kind as 'event'); setEventId(q.event_id ?? ''); setOffice(q.office_code ?? '')
      setTypeId(q.type_id); setVendor(q.vendor_id ? { id: q.vendor_id, name: q.vendor_name ?? '' } : null); setDescription(q.description); setAmount(String(q.amount))
      setCurrency(q.currency); setDueDate(q.due_date); setStage(q.stage as 'planned'); setPaymentKind(q.payment_kind); setCommitId(q.commitment_id ?? '')
      setUrgent(q.urgent); setUrgentReason(q.urgent_reason ?? '')
    })
  }, [editId])
  // Vendor search.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- debounced search
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the hits when the search is not active
    if (kind !== 'vendor_payment' || vendor || vq.trim().length < 1) { setVHits([]); return }
    const t = setTimeout(async () => { const r = await api(`/api/finance/vendors?q=${encodeURIComponent(vq.trim())}`); setVHits(r.ok ? r.data : []) }, 200)
    return () => clearTimeout(t)
  }, [vq, vendor, kind])
  // Earlier commitments with this vendor (for balances and further part payments).
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch when the vendor changes
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the list when there is no part payment
    if (!vendor || paymentKind === 'full') { setCommits([]); return }
    api(`/api/finance/commitments?vendor_id=${vendor.id}`).then(r => setCommits(r.ok ? r.data.filter((c: Commit) => c.currency === currency) : []))
  }, [vendor, paymentKind, currency])

  const say = (message: string, type: 'success' | 'error' = 'error') => setToast({ message, type })

  async function addVendor() {
    const r = await api('/api/finance/vendors', 'POST', { name: vq })
    if (!r.ok) return say(r.error || 'Could not add the vendor')
    setVendor(r.data.vendor); setVq(''); say(r.data.existing ? 'That vendor already exists; it is selected.' : 'Vendor added to the directory.', 'success')
  }
  function addFiles(list: FileList | null) {
    if (!list) return
    setFiles(f => [...f, ...Array.from(list).map(file => ({ file, kind: kind === 'reimbursement' ? 'receipt' : 'invoice' }))])
  }

  const body = () => ({
    kind, cost_kind: costKind, event_id: costKind === 'event' ? eventId : undefined, office_code: costKind === 'office' ? office : undefined,
    expense_type_id: typeId, vendor_id: kind === 'vendor_payment' ? vendor?.id : undefined, subscription_id: kind === 'top_up' || kind === 'subscription_renewal' ? subId : undefined, description, amount, currency, due_date: dueDate, stage,
    payment_kind: kind === 'vendor_payment' ? paymentKind : 'full', commitment_id: commitId || undefined, new_commitment_total: !commitId && paymentKind !== 'full' ? newTotal : undefined,
    urgent, urgent_reason: urgent ? urgentReason : undefined,
  })

  async function save(send: boolean) {
    setBusy(true)
    try {
      let id = draftId
      if (id) { const r = await api(`/api/finance/requests/${id}`, 'PATCH', body()); if (!r.ok) return say(r.error || 'Could not save') }
      else { const r = await api('/api/finance/requests', 'POST', body()); if (!r.ok) return say(r.error || 'Could not save'); id = r.data.id; setDraftId(id) }
      const left: Pending[] = []
      for (const p of files) {
        const fd = new FormData(); fd.append('file', p.file); fd.append('kind', p.kind)
        const res = await fetch(`/api/finance/requests/${id}/documents`, { method: 'POST', body: fd })
        if (!res.ok) { left.push(p); const j = await res.json().catch(() => null); say(`${p.file.name}: ${j?.error || 'upload failed'}`) }
      }
      setFiles(left)
      if (left.length) return                                  // stay on the page: the draft is saved, retry the files
      if (send) {
        const r = await api(`/api/finance/requests/${id}/submit`, 'POST')
        if (!r.ok) return say(r.error || 'Saved as a draft, but it could not be sent')
      }
      router.push(`/finance/requests/${id}`)
    } finally { setBusy(false) }
  }

  const visibleTypes = groups.map(g => ({ g, items: types.filter(t => t.group_code === g.code) })).filter(x => x.items.length)
  const showCommit = kind === 'vendor_payment' && paymentKind !== 'full'

  return (
    <div style={{ maxWidth: 780, margin: '0 auto', padding: 24 }}>
      {status === 'sent_back' && <div style={{ ...box, borderColor: 'var(--red-border)', background: 'var(--red-light)', fontSize: 13 }}>This request was sent back. Fix what was asked, then send it again.</div>}
      <div style={box}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          {([['vendor_payment', 'Pay a vendor'], ['reimbursement', 'Claim back an expense'], ['top_up', 'Top up a subscription']] as const).map(([k, t]) => (
            <button key={k} disabled={!!editId} onClick={() => { setKind(k); setFiles(f => f.map(x => ({ ...x, kind: k === 'reimbursement' ? 'receipt' : 'invoice' }))) }} style={{ ...smallBtn, padding: '8px 14px', fontWeight: 800, background: kind === k ? 'var(--card-hi)' : 'transparent', color: kind === k ? 'var(--ink)' : 'var(--ink3)' }}>{t}</button>
          ))}
        </div>

        <span style={label}>Where does this cost belong?</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <select value={costKind} onChange={e => setCostKind(e.target.value as 'event')} style={inputStyle}><option value="event">An event</option><option value="office">An office</option><option value="corporate">Corporate (not one event or office)</option></select>
          {costKind === 'event' && <select value={eventId} onChange={e => setEventId(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 220 }}><option value="">Choose the event</option>{events.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>}
          {costKind === 'office' && <select value={office} onChange={e => setOffice(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 220 }}><option value="">Choose the office</option>{offices.map(o => <option key={o.code} value={o.code}>{o.name}</option>)}</select>}
        </div>

        <label style={label}>Expense type</label>
        <select value={typeId} onChange={e => setTypeId(e.target.value)} style={{ ...field, marginBottom: 14 }}>
          <option value="">Choose the type of expense</option>
          {visibleTypes.map(({ g, items }) => <optgroup key={g.code} label={g.name}>{items.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}
        </select>

        {(kind === 'top_up' || kind === 'subscription_renewal') && (
          <div style={{ marginBottom: 14 }}>
            <label style={label}>Subscription</label>
            <select value={subId} disabled={kind === 'subscription_renewal'} onChange={e => { const s = subs.find(x => x.id === e.target.value); setSubId(e.target.value); if (s) { setCurrency(s.currency); if (s.expense_type_id) setTypeId(s.expense_type_id) } }} style={field}>
              <option value="">Choose the subscription</option>{subs.map(s => <option key={s.id} value={s.id}>{s.tool_name} ({s.currency})</option>)}
            </select>
            {subs.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>No subscriptions in the register yet. Finance adds them under Subscriptions.</div>}
          </div>
        )}

        {kind === 'vendor_payment' && (
          <div style={{ marginBottom: 14 }}>
            <label style={label}>Vendor</label>
            {vendor ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><strong>{vendor.name}</strong><button onClick={() => { setVendor(null); setCommitId('') }} style={smallBtn}>Change</button></div>
            ) : (
              <>
                <input value={vq} onChange={e => setVq(e.target.value)} placeholder="Type to search the vendor directory" style={field} />
                {vHits.map(v => <div key={v.id} onClick={() => { setVendor(v); setVq('') }} style={{ padding: '6px 4px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--border)' }}>{v.name}</div>)}
                {vq.trim().length > 1 && !vHits.some(v => v.name.toLowerCase() === vq.trim().toLowerCase()) && <button onClick={addVendor} style={{ ...smallBtn, marginTop: 6 }}>Add “{vq.trim()}” as a new vendor</button>}
              </>
            )}
          </div>
        )}

        <label style={label}>What is it for?</label>
        <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} placeholder="For example: stage and lighting for Day 1, 50% advance" style={{ ...field, marginBottom: 14, resize: 'vertical' }} />

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ flex: '1 1 160px' }}><label style={label}>Amount</label><input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" style={field} /></div>
          <div style={{ flex: '0 0 110px' }}><label style={label}>Currency</label><select value={currency} onChange={e => setCurrency(e.target.value)} style={field}>{[...new Set([currency, ...CURRENCIES])].map(c => <option key={c}>{c}</option>)}</select></div>
          <div style={{ flex: '1 1 170px' }}><label style={label}>Due date</label><input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} style={field} /></div>
        </div>

        {kind === 'vendor_payment' && (
          <>
            <label style={label}>Where are you with the invoice?</label>
            <div style={{ display: 'flex', gap: 14, marginBottom: 14, fontSize: 13 }}>
              <label><input type="radio" checked={stage === 'planned'} onChange={() => setStage('planned')} /> Heads-up only (no invoice yet)</label>
              <label><input type="radio" checked={stage === 'invoice_received'} onChange={() => setStage('invoice_received')} /> Invoice received</label>
            </div>
            <label style={label}>This payment is</label>
            <select value={paymentKind} onChange={e => setPaymentKind(e.target.value)} style={{ ...field, marginBottom: 14 }}>
              <option value="full">The full amount</option><option value="advance">An advance</option><option value="part">A part payment</option><option value="balance">The balance</option>
            </select>
            {showCommit && (
              <div style={{ ...box, background: 'var(--card-hi)' }}>
                <div style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 8 }}>Part payments are tracked against the total agreed with the vendor, so finance can see what has been paid and what is left.</div>
                {commits.length > 0 && (
                  <select value={commitId} onChange={e => setCommitId(e.target.value)} style={{ ...field, marginBottom: 8 }}>
                    <option value="">{paymentKind === 'balance' ? 'Choose the earlier agreement' : 'Start a new agreement'}</option>
                    {commits.map(c => <option key={c.id} value={c.id}>{c.description.slice(0, 50)} — agreed {c.agreed_total} {c.currency}, {c.remaining} left to request</option>)}
                  </select>
                )}
                {!commitId && paymentKind !== 'balance' && <><label style={label}>Total agreed with the vendor ({currency})</label><input value={newTotal} onChange={e => setNewTotal(e.target.value)} inputMode="decimal" style={field} /></>}
                {!commitId && paymentKind === 'balance' && commits.length === 0 && <div style={{ fontSize: 12, color: 'var(--red)' }}>No earlier agreement with this vendor in {currency}. Raise the advance or part payment first.</div>}
              </div>
            )}
          </>
        )}

        <label style={{ fontSize: 13, display: 'block', marginBottom: 6 }}><input type="checkbox" checked={urgent} onChange={e => setUrgent(e.target.checked)} /> Urgent — cannot wait for the Wednesday payment run</label>
        {urgent && <input value={urgentReason} onChange={e => setUrgentReason(e.target.value)} placeholder="Why can it not wait?" style={{ ...field, marginBottom: 14 }} />}
      </div>

      <div style={box}>
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 4 }}>Files</div>
        <div style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 10 }}>{kind === 'reimbursement' ? 'Attach the receipt (required).' : stage === 'invoice_received' ? 'Attach the invoice, quote or PO (required).' : 'Attach the quote or PO if you have one. The invoice is needed before it can go to the Board.'} PDF, images, Word, Excel or CSV, up to 15 MB each. Stored privately.</div>
        <div onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files) }} onClick={() => fileInput.current?.click()}
          style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 18, textAlign: 'center', color: 'var(--ink3)', fontSize: 13, cursor: 'pointer' }}>Drop files here or click to choose</div>
        <input ref={fileInput} type="file" multiple hidden onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
        {files.map((p, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', fontSize: 13 }}>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.file.name}</span>
            <select value={p.kind} onChange={e => setFiles(f => f.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))} style={inputStyle}>{KINDS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
            <button onClick={() => setFiles(f => f.filter((_, j) => j !== i))} style={smallBtn}>Remove</button>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 10 }}>
        <button disabled={busy} onClick={() => save(true)} className="tbtn tbtn-teal">{busy ? 'Working…' : status === 'sent_back' ? 'Send again' : 'Send request'}</button>
        {status !== 'sent_back' && <button disabled={busy} onClick={() => save(false)} style={smallBtn}>Save as draft</button>}
        <button disabled={busy} onClick={() => router.push('/finance/requests')} style={{ ...smallBtn, marginLeft: 'auto' }}>Cancel</button>
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
