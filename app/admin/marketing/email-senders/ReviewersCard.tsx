'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Button } from '@/app/components/ui'

/* Who takes part in the monthly domain renewal review. Admins add or remove people here; each person added also gets user access to Email Senders so they can open the review. */
type P = { id: string; name: string; email: string }
export default function ReviewersCard() {
  const [d, setD] = useState<{ reviewers: P[]; candidates: P[] } | null>(null); const [pick, setPick] = useState(''); const [msg, setMsg] = useState('')
  const load = useCallback(() => { fetch('/api/marketing/email-senders/renewal-reviewers').then(r => r.json()).then(x => { if (!x.error) setD(x) }) }, [])
  useEffect(() => { load() }, [load])
  const call = (method: string, id: string) => fetch('/api/marketing/email-senders/renewal-reviewers', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staff_id: id }) }).then(r => r.json())
  if (!d) return null
  return (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Renewal reviewers</div>
      <div style={{ fontSize: 13, color: 'var(--ink3)', marginBottom: 8 }}>These people get the monthly email on the 15th and decide keep or discard for each domain expiring the next month. Changes apply from the next round.</div>
      {d.reviewers.length === 0 ? <div style={{ fontSize: 13 }}><i>No reviewers yet.</i></div> : d.reviewers.map(p => <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, padding: '3px 0' }}><span style={{ flex: 1 }}>{p.name} <span style={{ color: 'var(--ink3)' }}>{p.email}</span></span><Button variant="ghost" onClick={async () => { await call('DELETE', p.id); load() }}>Remove</Button></div>)}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <select value={pick} onChange={e => setPick(e.target.value)} style={{ flex: 1, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' }}><option value="">Add a reviewer…</option>{d.candidates.map(p => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}</select>
        <Button variant="teal" disabled={!pick} onClick={async () => { const r = await call('POST', pick); setMsg(r.error ?? (r.grantedAccess ? 'Added, and given user access to Email Senders.' : 'Added.')); setPick(''); load() }}>Add</Button>
      </div>
      {msg && <div style={{ fontSize: 13, marginTop: 6 }}>{msg}</div>}
    </Card>)
}
