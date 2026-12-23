'use client'
import { useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'

/* Connect GoDaddy read-only: create a Personal Access Token at developer.godaddy.com/personal-access-token with ONLY the "domains.domain:read" permission,
   paste it here once. It is saved encrypted and never shown again; with only that permission it cannot change anything at GoDaddy. */
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', flex: 1 } as const
type Res = { godaddy: { skipped?: string; matched?: number; updated?: number; untracked?: string[]; missing?: string[] }; registration: { checked?: number; updated?: number; failed?: string[] } }
export default function GodaddyPanel({ onDone }: { onDone?: () => void }) {
  const [st, setSt] = useState<{ configured: boolean } | null>(null)
  const [key, setKey] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [edit, setEdit] = useState(false)
  const load = () => fetch('/api/marketing/email-senders/godaddy').then(r => r.json()).then(d => { if (!d.error) setSt(d) }).catch(() => {})
  useEffect(() => { load() }, [])
  const post = (url: string, body?: object) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then(r => r.json()).catch(() => ({ error: 'Network error.' }))
  async function save() { setBusy(true); const r = await post('/api/marketing/email-senders/godaddy', { key }); setKey(''); setBusy(false); if (r.error) setMsg(r.error); else { setMsg('Saved (encrypted). Press "Sync now" to read your GoDaddy account.'); setEdit(false); load() } }
  async function sync() {
    setBusy(true); setMsg(''); const r: Res & { error?: string } = await post('/api/marketing/email-senders/godaddy/sync'); setBusy(false)
    if (r.error) { setMsg(r.error); return }
    const g = r.godaddy
    setMsg(g.skipped ? `GoDaddy: ${g.skipped}. Public registration records updated ${r.registration.updated ?? 0} domain(s).` : `Read ${g.matched} of our domains from GoDaddy, updated ${g.updated}.${g.untracked?.length ? ` In GoDaddy but not tracked here: ${g.untracked.join(', ')}.` : ''}${g.missing?.length ? ` Tracked here but not in this GoDaddy account: ${g.missing.join(', ')}.` : ''}`)
    onDone?.()
  }
  if (!st) return null
  return (
    <>
    {busy && <div role="alertdialog" aria-live="assertive" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'color-mix(in srgb, var(--ink, #000) 55%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ background: 'var(--card-hi, #fff)', color: 'var(--ink, #111)', padding: '24px 32px', borderRadius: 14, maxWidth: 380, textAlign: 'center', boxShadow: '0 10px 40px color-mix(in srgb, var(--ink, #000) 40%, transparent)' }}><div style={{ fontWeight: 800, fontSize: 17, marginBottom: 6 }}>Syncing with GoDaddy…</div><div style={{ fontSize: 13 }}>Reading expiry, auto-renew and prices for every domain. Please wait; this page is locked until it finishes.</div></div></div>}
    <Card padded>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ fontWeight: 700 }}>GoDaddy connection (read-only)</div>
        <Badge color={st.configured ? 'teal' : 'amber'}>{st.configured ? 'Token saved' : 'Not connected'}</Badge>
        <div style={{ flex: 1 }} />
        <Button variant="ghost" onClick={sync} disabled={busy}>Sync now</Button>
        <Button variant="ghost" onClick={() => { setEdit(!edit); setMsg('') }}>{st.configured ? 'Replace token' : 'Add token'}</Button>
      </div>
      {edit && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input type="password" autoComplete="off" style={inp} placeholder="GoDaddy personal access token" value={key} onChange={e => setKey(e.target.value)} />
        <Button variant="teal" onClick={save} disabled={busy || key.length < 10}>Save</Button>
      </div>}
      {msg && <div style={{ fontSize: 13, marginTop: 6 }}>{msg}</div>}
      <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>
        Without a token, renewal dates still come from the public registration records every day. With one, EventPilot also reads auto-renew status straight from your GoDaddy account.
        To create it: sign in at GoDaddy as the account owner, open developer.godaddy.com/personal-access-token, choose Generate Token, tick ONLY &quot;domains.domain:read&quot;, set the longest expiry (1 year), copy the token and paste it above. It cannot change or buy anything.
      </div>
    </Card>
    </>)
}
