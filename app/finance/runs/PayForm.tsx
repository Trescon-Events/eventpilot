'use client'

import { useRef, useState } from 'react'
import { inputStyle, smallBtn } from '../settings/ui'

/** Mark one request paid: date, amount, bank reference and the proof file (required). */
export default function PayForm({ id, amount, currency, outside, onDone, onError }: {
  id: string; amount: number; currency: string; outside?: boolean; onDone: (message: string) => void; onError: (message: string) => void
}) {
  const [today] = useState(() => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10))
  const [date, setDate] = useState(today)
  const [paid, setPaid] = useState(String(amount))
  const [ref, setRef] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const differs = Number(paid.replace(/,/g, '')) !== Number(amount)

  async function submit() {
    if (!file) return onError('Attach the proof of payment first')
    setBusy(true)
    const fd = new FormData(); fd.append('proof', file); fd.append('paid_date', date); fd.append('amount_paid', paid); fd.append('bank_reference', ref)
    const res = await fetch(`/api/finance/requests/${id}/pay`, { method: 'POST', body: fd })
    const j = await res.json().catch(() => null)
    setBusy(false)
    if (res.ok) onDone(outside ? 'Marked paid outside the run.' : 'Marked paid.'); else onError(j?.error || 'Could not record the payment')
  }
  const lab: React.CSSProperties = { fontSize: 11, fontWeight: 800, color: 'var(--ink3)', display: 'block', marginBottom: 3 }
  return (
    <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <div><label style={lab}>Paid on</label><input type="date" value={date} max={today} onChange={e => setDate(e.target.value)} style={inputStyle} /></div>
      <div><label style={lab}>Amount paid ({currency})</label><input value={paid} onChange={e => setPaid(e.target.value)} inputMode="decimal" style={{ ...inputStyle, width: 130 }} /></div>
      <div><label style={lab}>Bank reference</label><input value={ref} onChange={e => setRef(e.target.value)} style={{ ...inputStyle, width: 160 }} /></div>
      <div>
        <label style={lab}>Proof of payment (required)</label>
        <button onClick={() => input.current?.click()} style={smallBtn}>{file ? file.name.slice(0, 28) : 'Choose file'}</button>
        <input ref={input} type="file" hidden onChange={e => setFile(e.target.files?.[0] ?? null)} />
      </div>
      <button disabled={busy || !file} onClick={submit} className="tbtn tbtn-teal">{busy ? 'Saving…' : 'Mark paid'}</button>
      {differs && <div style={{ fontSize: 12, color: 'var(--red)', width: '100%' }}>The amount paid is different from the request ({amount} {currency}). It will be recorded as entered.</div>}
    </div>
  )
}
