'use client'
import { useEffect, useState } from 'react'
import { Card, Button } from '@/app/components/ui'
import { THRESHOLD_LABEL, RANGE, type Thresholds } from '@/app/lib/email-senders/thresholds-shared'

/* Admin-editable alert thresholds. Changing one needs a reason and is recorded in the history. */
export default function ThresholdsCard() {
  const [t, setT] = useState<Record<string, string> | null>(null); const [reason, setReason] = useState(''); const [msg, setMsg] = useState('')
  useEffect(() => { fetch('/api/marketing/email-senders/thresholds').then(r => r.json()).then(d => { if (!d.error) setT(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, String(v)]))) }) }, [])
  if (!t) return null
  async function save() {
    const r = await fetch('/api/marketing/email-senders/thresholds', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...t, reason }) }).then(x => x.json()).catch(() => ({ error: 'Network error.' }))
    setMsg(r.error ?? 'Saved. The next daily check uses these.'); if (!r.error) setReason('')
  }
  return (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>Alert thresholds</div>
      <div style={{ display: 'grid', gap: 8 }}>
        {(Object.keys(THRESHOLD_LABEL) as (keyof Thresholds)[]).map(k => (
          <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}>
            <input style={{ width: 70, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' }} inputMode="numeric" value={t[k]} onChange={e => setT({ ...t, [k]: e.target.value })} />
            <span>{THRESHOLD_LABEL[k]} <span style={{ color: 'var(--ink3)' }}>({RANGE[k][0]} to {RANGE[k][1]})</span></span>
          </label>))}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <input style={{ flex: 1, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' }} placeholder="Why are you changing these?" value={reason} onChange={e => setReason(e.target.value)} />
        <Button variant="teal" disabled={reason.trim().length < 3} onClick={save}>Save</Button>
      </div>
      {msg && <div style={{ fontSize: 13, marginTop: 6 }}>{msg}</div>}
    </Card>)
}
