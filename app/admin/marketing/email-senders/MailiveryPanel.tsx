'use client'
import { useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'

/* Connect Mailivery: paste the API key once (Mailivery > Settings > Team Settings > API Access). It is saved encrypted and never shown again. "Test" makes one read-only call. */
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', flex: 1 } as const
export default function MailiveryPanel() {
  const [st, setSt] = useState<{ configured: boolean; updatedAt: string | null } | null>(null)
  const [key, setKey] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [edit, setEdit] = useState(false)
  const load = () => fetch('/api/marketing/email-senders/mailivery').then(r => r.json()).then(d => { if (!d.error) setSt(d) }).catch(() => {})
  useEffect(() => { load() }, [])
  const post = (url: string, body?: object) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then(r => r.json()).catch(() => ({ error: 'Failed.' }))
  async function save() { setBusy(true); const r = await post('/api/marketing/email-senders/mailivery', { key }); setKey(''); setBusy(false); if (r.error) setMsg(r.error); else { setMsg('Saved (encrypted).'); setEdit(false); load() } }
  async function test() { setBusy(true); setMsg(''); const r = await post('/api/marketing/email-senders/mailivery/test'); setBusy(false); setMsg(r.error ?? `${r.message}${r.fields?.length ? ` Fields seen: ${r.fields.join(', ')}.` : ''}`) }
  if (!st) return null
  return (
    <Card padded>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ fontWeight: 700 }}>Mailivery connection</div>
        <Badge color={st.configured ? 'teal' : 'amber'}>{st.configured ? 'Key saved' : 'Not connected'}</Badge>
        <div style={{ flex: 1 }} />
        {st.configured && <Button variant="ghost" onClick={test} disabled={busy}>Test</Button>}
        <Button variant="ghost" onClick={() => { setEdit(!edit); setMsg('') }}>{st.configured ? 'Replace key' : 'Add key'}</Button>
      </div>
      {edit && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input type="password" autoComplete="off" style={inp} placeholder="Mailivery API key" value={key} onChange={e => setKey(e.target.value)} />
        <Button variant="teal" onClick={save} disabled={busy || key.length < 10}>Save</Button>
      </div>}
      {msg && <div style={{ fontSize: 13, marginTop: 6, color: msg.startsWith('Saved') || msg.startsWith('Connected') ? 'var(--teal)' : 'crimson' }}>{msg}</div>}
      <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>Used to read each mailbox&apos;s health score and connection status once a day. The key stays encrypted in the database.</div>
    </Card>)
}
