'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Toast } from '@/app/components/ui'
import { api, box, inputStyle, smallBtn, row } from '../../settings/ui'
import PayForm from '../../runs/PayForm'
import BudgetBox, { type Box } from '../../budgets/BudgetBox'
import { StatusChip, fmtMoney, fmtDate, daysSince, whereOf, type Req } from '../shared'

type Named = { name: string } | { name: string }[] | null
const nm = (v: Named | undefined) => (Array.isArray(v) ? v[0]?.name : v?.name) ?? ''
type Step = { id: string; step: string; action: string; comment: string | null; created_at: string; actor: Named; expected: Named }
type Comment = { id: string; body: string; created_at: string; author: Named }
type Doc = { id: string; kind: string; file_name: string; size_bytes: number | null; created_at: string; uploader: Named }
type BoardOpt = { approve: boolean; hold: boolean; reject: boolean; ask_info: boolean; why?: string; needsInvoice?: boolean }
type Pay = { amount_paid: number; currency: string; paid_date: string; bank_reference: string | null; rate_to_usd: number; outside_run: boolean; proof_document_id: string | null; payer: string }
type Detail = {
  payment: Pay | null; can_pay: boolean; outside_run: boolean; budget?: Box | null
  board: BoardOpt | null
  decision: { step: 'internal' | 'finance'; can: boolean; why?: string; needsInvoice?: boolean } | null
  request: Req; steps: Step[]; comments: Comment[]; documents: Doc[]; documents_hidden: boolean
  commitment: { description: string; agreed_total: number; currency: string; requested_so_far: number; paid_so_far: number; balance_due: number } | null
  actions: { edit: boolean; submit: boolean; cancel: boolean; attach: boolean }
}
const STEP_LABEL: Record<string, string> = { internal: 'Internal approval', finance: 'Finance check', board: 'Board' }
const ACTION_LABEL: Record<string, string> = { approve: 'Approved', send_back: 'Sent back', reject: 'Rejected', hold: 'Put on hold', ask_info: 'Asked for more information', skipped: 'Step skipped', auto_moved: 'Moved on automatically', answered: 'Answered' }
const KIND_LABEL: Record<string, string> = { invoice: 'Invoice', quote: 'Quote', po: 'PO', receipt: 'Receipt', proof_of_payment: 'Proof of payment', other: 'Other' }
const PK: Record<string, string> = { full: 'Full amount', advance: 'Advance', part: 'Part payment', balance: 'Balance' }

export default function RequestView({ id }: { id: string }) {
  const router = useRouter()
  const [d, setD] = useState<Detail | null>(null)
  const [err, setErr] = useState('')
  const [offices, setOffices] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [note, setNote] = useState('')
  const [upKind, setUpKind] = useState('invoice')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => { const r = await api(`/api/finance/requests/${id}`); if (r.ok) setD(r.data); else setErr(r.error || 'Could not load') }, [id])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load(); api('/api/finance/offices').then(r => { if (r.ok) setOffices(Object.fromEntries(r.data.map((o: { code: string; name: string }) => [o.code, o.name]))) }) }, [load])
  const say = (message: string, type: 'success' | 'error' = 'error') => setToast({ message, type })

  if (err) return <div style={{ padding: 24, color: 'var(--ink3)' }}>{err === 'Not found' ? 'This request does not exist, or you cannot see it.' : err} <Link href="/finance/requests" style={{ color: 'var(--info)' }}>Back to requests</Link></div>
  if (!d) return <div style={{ padding: 24, color: 'var(--ink3)' }}>Loading…</div>
  const r = d.request

  async function act(fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) { setBusy(true); const x = await fn(); say(x.ok ? okMsg : x.error || 'Failed', x.ok ? 'success' : 'error'); await load(); setBusy(false) }
  const cancel = () => { const reason = window.prompt('Why are you cancelling this request?'); if (reason) act(() => api(`/api/finance/requests/${id}/cancel`, 'POST', { reason }), 'Request cancelled.') }
  const send = () => act(() => api(`/api/finance/requests/${id}/submit`, 'POST'), 'Sent.')
  const comment = () => { if (!msg.trim()) return; act(() => api(`/api/finance/requests/${id}/comments`, 'POST', { body: msg }), 'Message sent.').then(() => setMsg('')) }
  async function upload(list: FileList | null) {
    if (!list?.length) return
    setBusy(true)
    for (const file of Array.from(list)) {
      const fd = new FormData(); fd.append('file', file); fd.append('kind', upKind)
      const res = await fetch(`/api/finance/requests/${id}/documents`, { method: 'POST', body: fd })
      const j = await res.json().catch(() => null)
      say(res.ok ? `${file.name} attached.` : `${file.name}: ${j?.error || 'upload failed'}`, res.ok ? 'success' : 'error')
    }
    await load(); setBusy(false)
  }
  async function decide(action: 'approve' | 'send_back' | 'reject') {
    if (action === 'reject' && !window.confirm('Reject this request? The requester will have to raise a new one.')) return
    setBusy(true)
    const x = await api(`/api/finance/requests/${id}/decision`, 'POST', { action, comment: note })
    say(x.ok ? { approve: 'Approved.', send_back: 'Sent back to the requester.', reject: 'Rejected.' }[action] : x.error || 'Failed', x.ok ? 'success' : 'error')
    if (x.ok) setNote('')
    await load(); setBusy(false)
  }
  async function boardAct(action: 'approve' | 'hold' | 'reject' | 'ask_info') {
    if (action === 'reject' && !window.confirm('Reject this request? The requester will have to raise a new one.')) return
    setBusy(true)
    const x = await api(`/api/finance/requests/${id}/board`, 'POST', { action, comment: note })
    say(x.ok ? { approve: 'Approved.', hold: 'Put on hold.', reject: 'Rejected.', ask_info: 'Question sent to the requester.' }[action] : x.error || 'Failed', x.ok ? 'success' : 'error')
    if (x.ok) setNote('')
    await load(); setBusy(false)
  }
  const voidDoc = (doc: Doc) => { if (window.confirm(`Remove ${doc.file_name}? It stays in the record but disappears from this list.`)) act(() => api(`/api/finance/requests/${id}/documents`, 'PATCH', { document_id: doc.id }), 'File removed.') }

  const cell = (k: string, v: React.ReactNode) => <div style={{ minWidth: 160 }}><div style={{ fontSize: 11, color: 'var(--ink3)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.4 }}>{k}</div><div style={{ fontSize: 14, marginTop: 2 }}>{v}</div></div>

  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: 24 }}>
      <div style={{ marginBottom: 10 }}><Link href="/finance/requests" style={{ color: 'var(--ink3)', fontSize: 13 }}>← All requests</Link></div>
      <div style={box}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--ink3)', fontWeight: 800 }}>{r.ref}</span><StatusChip status={r.status} label={r.status_label} />
          {r.urgent && <span style={{ color: 'var(--red)', fontWeight: 800, fontSize: 12 }}>⚡ URGENT — {r.urgent_reason}</span>}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            {d.actions.edit && <Link href={`/finance/requests/new?edit=${id}`} style={{ ...smallBtn, textDecoration: 'none' }}>Edit</Link>}
            {d.actions.submit && <button disabled={busy} onClick={send} className="tbtn tbtn-teal">{r.status === 'sent_back' ? 'Send again' : 'Send request'}</button>}
            {d.actions.cancel && <button disabled={busy} onClick={cancel} style={{ ...smallBtn, color: 'var(--red)' }}>Cancel request</button>}
          </div>
        </div>
        <div style={{ fontSize: 18, fontWeight: 800, margin: '12px 0 14px' }}>{r.description}</div>
        <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap' }}>
          {cell('Amount', <><strong>{fmtMoney(r.amount, r.currency)}</strong>{r.currency !== 'USD' && <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.amount_usd !== null ? `≈ ${fmtMoney(r.amount_usd, 'USD')}${r.rate_exact === false ? ' (earlier month’s rate)' : ''}` : 'No exchange rate set yet'}</div>}</>)}
          {cell('Due', fmtDate(r.due_date))}
          {cell('Cost belongs to', whereOf(r, offices))}
          {cell('Expense type', `${r.group_name ?? ''} › ${r.type_name ?? ''}`)}
          {r.kind === 'vendor_payment' ? cell('Vendor', r.vendor_name) : r.subscription_name ? cell(r.kind === 'top_up' ? 'Top-up for' : 'Subscription renewal', <Link href="/finance/subscriptions" style={{ color: 'var(--info)' }}>{r.subscription_name}</Link>) : cell('Paid back to', r.payee_name)}
          {cell('Raised by', r.requester_name)}
          {r.kind === 'vendor_payment' && cell('Invoice', r.stage === 'invoice_received' ? 'Received' : 'Heads-up only (no invoice yet)')}
          {r.kind === 'vendor_payment' && cell('Payment', PK[r.payment_kind] ?? r.payment_kind)}
          {r.waiting_on_name && cell('Waiting on', <>{r.waiting_on_name}{r.waiting_since ? <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{daysSince(r.waiting_since)} day(s)</div> : null}</>)}
        </div>
        {r.cancelled_reason && <div style={{ marginTop: 12, fontSize: 13, color: 'var(--ink2)' }}>Cancelled: {r.cancelled_reason}</div>}
        {d.commitment && <div style={{ marginTop: 14, fontSize: 13, color: 'var(--ink2)' }}>Agreed with the vendor: <strong>{fmtMoney(d.commitment.agreed_total, d.commitment.currency)}</strong> · paid so far <strong>{fmtMoney(d.commitment.paid_so_far, d.commitment.currency)}</strong> · balance due <strong>{fmtMoney(d.commitment.balance_due, d.commitment.currency)}</strong> · requested so far {fmtMoney(d.commitment.requested_so_far, d.commitment.currency)}</div>}
      </div>

      <BudgetBox budget={d.budget} />

      {d.decision && (
        <div style={{ ...box, borderColor: 'var(--amber-border)' }}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 4 }}>{d.decision.step === 'internal' ? 'Your decision: internal approval' : 'Your decision: finance check'}</div>
          {!d.decision.can && <div style={{ fontSize: 13, color: 'var(--ink3)' }}>{d.decision.why}</div>}
          {d.decision.can && (
            <>
              <div style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 8 }}>{d.decision.step === 'internal'
                ? 'Approve to pass it to the finance check. Send back if the requester must fix or explain something. Reject if it should not go ahead.'
                : 'Check the files and details. Approve sends it to the Board. Send back asks the requester to fix something.'}</div>
              {d.decision.needsInvoice && <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>The invoice is not attached yet, so this cannot go to the Board. Send it back, or ask the requester to attach the invoice.</div>}
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Comment (needed to send back or reject)" style={{ ...inputStyle, width: '100%', marginBottom: 8, resize: 'vertical' }} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button disabled={busy || !!d.decision.needsInvoice} onClick={() => decide('approve')} className="tbtn tbtn-teal">{d.decision.step === 'internal' ? 'Approve' : 'Approve and send to the Board'}</button>
                <button disabled={busy} onClick={() => decide('send_back')} style={smallBtn}>Send back</button>
                <button disabled={busy} onClick={() => decide('reject')} style={{ ...smallBtn, color: 'var(--red)' }}>Reject</button>
              </div>
            </>
          )}
        </div>
      )}

      {d.payment && (
        <div style={box}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 6 }}>Payment</div>
          <div style={{ fontSize: 13 }}>Paid <strong>{fmtMoney(d.payment.amount_paid, d.payment.currency)}</strong> on {fmtDate(d.payment.paid_date)} by {d.payment.payer}{d.payment.outside_run ? ' (outside the run)' : ''}{d.payment.bank_reference ? ` · bank reference ${d.payment.bank_reference}` : ''}</div>
          {d.payment.currency !== 'USD' && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 3 }}>Rate used: 1 {d.payment.currency} = {d.payment.rate_to_usd} USD ≈ {fmtMoney(d.payment.amount_paid * d.payment.rate_to_usd, 'USD')}. This rate is kept even if rates change later.</div>}
          {d.payment.proof_document_id && <div style={{ marginTop: 6 }}><a href={`/api/finance/documents/${d.payment.proof_document_id}`} style={{ color: 'var(--info)', fontWeight: 700, fontSize: 13 }}>Proof of payment</a></div>}
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>This request is paid and locked.</div>
        </div>
      )}
      {d.can_pay && (
        <div style={{ ...box, borderColor: 'var(--amber-border)' }}>
          <div style={{ fontWeight: 800, fontSize: 14 }}>{d.outside_run ? 'Pay outside the run (urgent)' : 'Mark paid'}</div>
          <PayForm id={id} amount={Number(r.amount)} currency={r.currency} outside={d.outside_run} onDone={m => { say(m, 'success'); load() }} onError={m => say(m)} />
        </div>
      )}

      {d.board && (
        <div style={{ ...box, borderColor: 'var(--amber-border)' }}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 4 }}>Board decision</div>
          {(r.status === 'approved' || r.status === 'in_run') && <div style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 8 }}>Already approved. You can still put it on hold, reject it or ask a question until it is paid.</div>}
          {d.board.why && <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>{d.board.why}</div>}
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Comment (needed for hold, reject or a question)" style={{ ...inputStyle, width: '100%', marginBottom: 8, resize: 'vertical' }} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {d.board.approve && <button disabled={busy} onClick={() => boardAct('approve')} className="tbtn tbtn-teal">{r.status === 'on_hold' ? 'Release and approve' : 'Approve'}</button>}
            {d.board.hold && <button disabled={busy} onClick={() => boardAct('hold')} style={smallBtn}>Hold</button>}
            {d.board.ask_info && <button disabled={busy} onClick={() => boardAct('ask_info')} style={smallBtn}>Ask for more information</button>}
            {d.board.reject && <button disabled={busy} onClick={() => boardAct('reject')} style={{ ...smallBtn, color: 'var(--red)' }}>Reject</button>}
          </div>
        </div>
      )}

      <div style={box}>
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}>Files</div>
        {d.documents_hidden && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>You can see this request but not its files.</div>}
        {!d.documents_hidden && d.documents.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>No files attached.</div>}
        {d.documents.map(f => (
          <div key={f.id} style={row}>
            <span style={{ color: 'var(--ink3)', width: 110 }}>{KIND_LABEL[f.kind] ?? f.kind}</span>
            <a href={`/api/finance/documents/${f.id}`} style={{ color: 'var(--info)', fontWeight: 700 }}>{f.file_name}</a>
            <span style={{ color: 'var(--ink3)', fontSize: 12 }}>{nm(f.uploader)} · {fmtDate(f.created_at)}</span>
            {(r.status === 'planned' || r.status === 'sent_back') && d.actions.attach && <button disabled={busy} onClick={() => voidDoc(f)} style={{ ...smallBtn, marginLeft: 'auto' }}>Remove</button>}
          </div>
        ))}
        {d.actions.attach && (
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <select value={upKind} onChange={e => setUpKind(e.target.value)} style={inputStyle}>{['invoice', 'quote', 'po', 'receipt', 'other'].map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
            <button disabled={busy} onClick={() => fileInput.current?.click()} style={smallBtn}>Attach a file</button>
            <input ref={fileInput} type="file" multiple hidden onChange={e => { upload(e.target.files); e.target.value = '' }} />
          </div>
        )}
      </div>

      <div style={box}>
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}>What has happened</div>
        <div style={row}><span style={{ width: 130, color: 'var(--ink3)' }}>{fmtDate(r.created_at)}</span><span>Raised by {r.requester_name}</span></div>
        {d.steps.map(s => (
          <div key={s.id} style={row}>
            <span style={{ width: 130, color: 'var(--ink3)' }}>{fmtDate(s.created_at)}</span>
            <strong>{STEP_LABEL[s.step] ?? s.step}</strong><span>{ACTION_LABEL[s.action] ?? s.action}{nm(s.actor) ? ` by ${nm(s.actor)}` : ''}</span>
            {s.comment && <span style={{ color: 'var(--ink3)' }}>— {s.comment}</span>}
          </div>
        ))}
      </div>

      <div style={box}>
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}>Messages</div>
        {d.comments.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 8 }}>No messages yet.</div>}
        {d.comments.map(c => <div key={c.id} style={{ ...row, alignItems: 'flex-start' }}><span style={{ width: 130, color: 'var(--ink3)', flexShrink: 0 }}>{nm(c.author)}<div style={{ fontSize: 11 }}>{fmtDate(c.created_at)}</div></span><span style={{ whiteSpace: 'pre-wrap', flex: 1 }}>{c.body}</span></div>)}
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <input value={msg} onChange={e => setMsg(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') comment() }} placeholder="Write a message to everyone on this request" style={{ ...inputStyle, flex: 1 }} />
          <button disabled={busy || !msg.trim()} onClick={comment} style={smallBtn}>Send</button>
        </div>
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
