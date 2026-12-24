'use client'
import { useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'

/* GoDaddy WRITE token: lets EventPilot apply approved DNS fixes and switch auto-renew, never buy or transfer. Paste it once; it is saved encrypted and never shown again.
   Kept separate from the read-only token. "Test" makes a harmless read call. */
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', flex: 1 } as const
export default function CloudflarePanel() {
  const [st, setSt] = useState<{ configured: boolean } | null>(null)
  const [key, setKey] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [edit, setEdit] = useState(false)
  const load = () => fetch('/api/marketing/email-senders/cloudflare').then(r => r.json()).then(d => { if (!d.error) setSt(d) }).catch(() => {})
  useEffect(() => { load() }, [])
  const post = (body: object) => fetch('/api/marketing/email-senders/cloudflare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ error: 'Network error.' }))
  async function save() { setBusy(true); const r = await post({ key }); setKey(''); setBusy(false); if (r.error) setMsg(r.error); else { setMsg(`Saved (encrypted). ${r.test?.message ?? ''}`); setEdit(false); load() } }
  async function test() { setBusy(true); setMsg(''); const r = await post({ test: true }); setBusy(false); setMsg(r.error ?? r.message) }
  if (!st) return null
  return (
    <Card padded>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ fontWeight: 700 }}>Cloudflare DNS token (main event sites)</div>
        <Badge color={st.configured ? 'teal' : 'amber'}>{st.configured ? 'Token saved' : 'Not connected'}</Badge>
        <div style={{ flex: 1 }} />
        {st.configured && <Button variant="ghost" onClick={test} disabled={busy}>Test</Button>}
        <Button variant="ghost" onClick={() => { setEdit(!edit); setMsg('') }}>{st.configured ? 'Replace token' : 'Add token'}</Button>
      </div>
      {edit && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input type="password" autoComplete="off" style={inp} placeholder="Cloudflare API token" value={key} onChange={e => setKey(e.target.value)} />
        <Button variant="teal" onClick={save} disabled={busy || key.length < 20}>Save</Button>
      </div>}
      {msg && <div style={{ fontSize: 13, marginTop: 6 }}>{msg}</div>}
      <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>Needs Zone, DNS, Edit and Zone, Zone, Read on all zones. Used only to apply DNS records an admin approves (or allowlisted automatic fixes, if switched on). It has no Workers, security or cache rights. Saved encrypted; never shown again.</div>
    </Card>)
}
