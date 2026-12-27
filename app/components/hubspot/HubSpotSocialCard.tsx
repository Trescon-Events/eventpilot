'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, Button, Badge, Input, Toast } from '@/app/components/ui'

/* Global Integrations → HubSpot social publishing (replaces Postiz). Step 1 (admin, once): paste the HubSpot MCP connector's
   client ID + secret. Step 2 (each poster): "Connect HubSpot" — HubSpot posts as the person who signs in, so marketing
   managers and producers each connect their own account once. */

type Conn = { staff_id: string; name?: string | null; hubspot_email: string | null; hub_id: number | null; status: 'active' | 'needs_reconnect'; connected_at: string }
type State = { configured: boolean; mine: Conn | null; everyone: Conn[] | null }
type ClientStatus = { configured: boolean; clientId: string | null; updatedAt: string | null; updatedByName: string | null; redirectUri: string }

const ERRORS: Record<string, string> = {
  client_not_configured: 'An admin needs to paste the HubSpot connector client first.',
  invalid_state: 'The connection attempt expired or came from another session. Try again.',
  token_exchange_failed: 'HubSpot rejected the sign-in (check the client ID/secret and that this redirect URL is registered on the connector).',
  save_failed: 'Connected, but saving failed. Try again.',
  access_denied: 'Sign-in was cancelled in HubSpot.',
}

export default function HubSpotSocialCard({ isAdmin }: { isAdmin: boolean }) {
  const [st, setSt] = useState<State | null>(null)
  const [client, setClient] = useState<ClientStatus | null>(null)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([
      fetch('/api/integrations/hubspot-social/connection').then(r => r.json()),
      isAdmin ? fetch('/api/integrations/hubspot-social/client').then(r => r.json()) : Promise.resolve(null),
    ])
    setSt(s); setClient(c)
  }, [isAdmin])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- standard fetch-on-mount
    load()
    const q = new URLSearchParams(window.location.search)
    const ok = q.get('hubspot_connected'), err = q.get('hubspot_error')
    if (ok) setMsg({ text: 'HubSpot connected.', ok: true })
    else if (err) setMsg({ text: ERRORS[err] ?? `HubSpot connection failed (${err}).`, ok: false })
    if (ok || err) window.history.replaceState({}, '', window.location.pathname)
  }, [load])

  async function saveClient() {
    setSaving(true)
    try {
      const res = await fetch('/api/integrations/hubspot-social/client', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, clientSecret }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not save.')
      setClientId(''); setClientSecret(''); setEditing(false); setMsg({ text: 'Saved.', ok: true }); await load()
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setSaving(false) }
  }

  async function disconnect(staffId?: string) {
    const res = await fetch(`/api/integrations/hubspot-social/connection${staffId ? `?staffId=${staffId}` : ''}`, { method: 'DELETE' })
    setMsg(res.ok ? { text: 'Disconnected.', ok: true } : { text: 'Could not disconnect.', ok: false })
    await load()
  }

  const label = { fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' } as const
  const configured = st?.configured ?? false
  const showForm = isAdmin && client && (!client.configured || editing)
  const connectHref = `/api/integrations/hubspot-social/connect?return=${encodeURIComponent(typeof window === 'undefined' ? '/admin/settings/integrations' : window.location.pathname)}`

  return (
    <Card padded>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '4px' }}>
        <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ink)' }}>HubSpot social publishing</div>
        {st && <Badge color={configured ? 'teal' : 'amber'}>{configured ? 'Connector set' : 'Set up needed'}</Badge>}
      </div>
      <div style={{ fontSize: '12.5px', color: 'var(--ink3)', lineHeight: 1.6, marginBottom: '14px' }}>
        Posts, schedules and analytics for all channels go through HubSpot, so the team manages one social calendar. HubSpot posts as the person who connects, so each marketing manager or producer who publishes connects their own HubSpot account once.
      </div>

      {!st ? <div style={{ fontSize: '13px', color: 'var(--ink4)' }}>Loading…</div> : (
        <>
          {showForm && (
            <div style={{ border: '1px solid var(--border)', borderRadius: '10px', padding: '14px', marginBottom: '14px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--ink)', marginBottom: '6px' }}>Step 1 — HubSpot connector (admin, once)</div>
              <div style={{ fontSize: '12px', color: 'var(--ink3)', lineHeight: 1.6, marginBottom: '10px' }}>
                In HubSpot → Development → MCP Connectors, open the “EventPilot Publisher” connector and add this exact redirect URL:
                <code style={{ display: 'block', margin: '6px 0', padding: '6px 8px', background: 'var(--surface)', borderRadius: '6px', wordBreak: 'break-all' }}>{client.redirectUri}</code>
                Then paste its client ID and client secret below.
              </div>
              <div style={{ display: 'grid', gap: '8px' }}>
                <div><label style={label}>Client ID</label><Input value={clientId} onChange={e => setClientId(e.target.value)} autoComplete="off" /></div>
                <div><label style={label}>Client secret</label><Input type="password" value={clientSecret} onChange={e => setClientSecret(e.target.value)} autoComplete="off" /></div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <Button variant="teal" onClick={saveClient} disabled={saving || !clientId.trim() || !clientSecret.trim()}>{saving ? 'Saving…' : 'Save connector'}</Button>
                  {editing && <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>}
                </div>
              </div>
            </div>
          )}
          {isAdmin && client?.configured && !editing && (
            <div style={{ fontSize: '12px', color: 'var(--ink4)', marginBottom: '14px' }}>
              Connector {client.clientId ? `…${client.clientId.slice(0, 8)}` : ''} set{client.updatedByName ? ` by ${client.updatedByName}` : ''}. <button onClick={() => setEditing(true)} style={{ background: 'none', border: 'none', color: 'var(--teal)', cursor: 'pointer', padding: 0, font: 'inherit', fontWeight: 700 }}>Replace</button>
            </div>
          )}

          {configured ? (
            <div style={{ border: '1px solid var(--border)', borderRadius: '10px', padding: '10px 12px', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 220px' }}>
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--ink)' }}>Your HubSpot account</div>
                <div style={{ fontSize: '11.5px', color: 'var(--ink4)' }}>{st.mine ? `Connected${st.mine.hubspot_email ? ` as ${st.mine.hubspot_email}` : ''}` : 'Not connected — you cannot publish until you connect.'}</div>
              </div>
              {st.mine?.status === 'needs_reconnect' && <Badge color="amber">Reconnect needed</Badge>}
              {st.mine?.status === 'active' && <Badge color="teal">Connected</Badge>}
              {(!st.mine || st.mine.status === 'needs_reconnect') && <a href={connectHref}><Button variant="teal">{st.mine ? 'Reconnect HubSpot' : 'Connect HubSpot'}</Button></a>}
              {st.mine && <Button variant="ghost" onClick={() => disconnect()}>Disconnect</Button>}
            </div>
          ) : !isAdmin && <div style={{ fontSize: '13px', color: 'var(--ink4)' }}>An admin has not finished setting up the HubSpot connector yet.</div>}

          {isAdmin && st.everyone && st.everyone.length > 0 && (
            <div style={{ display: 'grid', gap: '6px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)' }}>Connected team members</div>
              {st.everyone.map(c => (
                <div key={c.staff_id} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12.5px', color: 'var(--ink2)' }}>
                  <span style={{ flex: 1 }}>{c.name ?? 'Unknown'}{c.hubspot_email ? ` · ${c.hubspot_email}` : ''}</span>
                  {c.status === 'needs_reconnect' && <Badge color="amber">Reconnect needed</Badge>}
                  <Button variant="ghost" onClick={() => disconnect(c.staff_id)}>Remove</Button>
                </div>
              ))}
            </div>
          )}
          <Toast message={msg?.text ?? null} type={msg?.ok ? 'success' : 'error'} onClose={() => setMsg(null)} />
        </>
      )}
    </Card>
  )
}
