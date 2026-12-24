'use client'
import { useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'

/* Connections EventPilot needs to do domain work by itself: Microsoft 365 (add domains to the outreach tenant) and Google (Postmaster Tools). Credentials are pasted once, stored encrypted and never shown again.
   The step-by-step set-up for each is in Domains > Tasks (EventPilot opened the tasks for you). */
type St = { microsoft: { tenant: string; configured: boolean }; google: { hasClient: boolean; connected: boolean } }
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', flex: 1, minWidth: 180 } as const
export default function ConnectionsCard() {
  const [st, setSt] = useState<St | null>(null); const [msg, setMsg] = useState(() => { if (typeof window === 'undefined') return ''; const q = new URLSearchParams(window.location.search).get('google'); return !q ? '' : q === 'ok' ? 'Google connected.' : q === 'noclient' ? 'Save the OAuth client id and secret first.' : 'Google sign-in did not complete. Try Connect Google again.' }); const [busy, setBusy] = useState(false)
  const [ms, setMs] = useState({ tenantId: '', clientId: '', clientSecret: '' }); const [gg, setGg] = useState({ clientId: '', clientSecret: '' })
  const load = () => fetch('/api/marketing/email-senders/connections').then(r => r.json()).then(j => { if (!j.error) setSt(j) }).catch(() => {})
  useEffect(() => { load() }, [])
  const post = (b: object) => fetch('/api/marketing/email-senders/connections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json()).catch(() => ({ error: 'Network error.' }))
  async function run(b: object, after?: () => void) { setBusy(true); setMsg(''); const r = await post(b); setBusy(false); setMsg(r.error ?? r.test?.message ?? r.message ?? 'Saved.'); after?.(); load() }
  if (!st) return null
  return (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Connections for automatic domain set-up</div>
      <div style={{ fontSize: 13, color: 'var(--ink3)', marginBottom: 10 }}>Optional, one time each. Without them EventPilot still shows every step, but a person does the Microsoft and Google parts by hand. The exact set-up steps are in Domains &gt; Tasks.</div>
      <div style={{ display: 'grid', gap: 14 }}>
        <div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><b>Microsoft 365 ({st.microsoft.tenant})</b><Badge color={st.microsoft.configured ? 'teal' : 'amber'}>{st.microsoft.configured ? 'Connected' : 'Not connected'}</Badge><div style={{ flex: 1 }} />{st.microsoft.configured && <Button variant="ghost" disabled={busy} onClick={() => run({ kind: 'microsoft', test: true })}>Test</Button>}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            <input style={inp} placeholder="Directory (tenant) ID" value={ms.tenantId} onChange={e => setMs({ ...ms, tenantId: e.target.value })} />
            <input style={inp} placeholder="Application (client) ID" value={ms.clientId} onChange={e => setMs({ ...ms, clientId: e.target.value })} />
            <input style={inp} type="password" autoComplete="off" placeholder="Client secret value" value={ms.clientSecret} onChange={e => setMs({ ...ms, clientSecret: e.target.value })} />
            <Button variant="teal" disabled={busy || !ms.tenantId || !ms.clientId || !ms.clientSecret} onClick={() => run({ kind: 'microsoft', ...ms }, () => setMs({ tenantId: '', clientId: '', clientSecret: '' }))}>{st.microsoft.configured ? 'Replace' : 'Save'}</Button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>App permission needed: Microsoft Graph, Application, Domain.ReadWrite.All, admin-consented. It can manage domains only: no mailboxes, no mail.</div>
        </div>
        <div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><b>Google Postmaster Tools</b><Badge color={st.google.connected ? 'teal' : st.google.hasClient ? 'amber' : 'grey'}>{st.google.connected ? 'Connected' : st.google.hasClient ? 'Client saved, not signed in' : 'Not connected'}</Badge><div style={{ flex: 1 }} />{st.google.connected && <Button variant="ghost" disabled={busy} onClick={() => run({ kind: 'google', test: true })}>Test</Button>}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            <input style={inp} placeholder="OAuth client ID" value={gg.clientId} onChange={e => setGg({ ...gg, clientId: e.target.value })} />
            <input style={inp} type="password" autoComplete="off" placeholder="OAuth client secret" value={gg.clientSecret} onChange={e => setGg({ ...gg, clientSecret: e.target.value })} />
            <Button variant="teal" disabled={busy || !gg.clientId || !gg.clientSecret} onClick={() => run({ kind: 'google', ...gg }, () => setGg({ clientId: '', clientSecret: '' }))}>Save</Button>
            <a href="/api/marketing/email-senders/google/connect" style={{ alignSelf: 'center', color: 'var(--teal)', fontWeight: 700, fontSize: 13 }}>{st.google.connected ? 'Sign in again' : 'Connect Google →'}</a>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>Sign in with the Google account that owns the Postmaster domains. Google no longer publishes the old High/Medium/Low/Bad domain rating; EventPilot reads spam rate, authentication and delivery errors instead.</div>
        </div>
      </div>
      {msg && <div style={{ fontSize: 13, marginTop: 10 }}>{msg}</div>}
    </Card>)
}
