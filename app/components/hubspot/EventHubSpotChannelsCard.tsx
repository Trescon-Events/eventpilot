'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'

/* Event Integrations → Social channels (HubSpot). Which of the HubSpot social channels this event posts to. Shorts, session videos and
   speaker announcements offer only these. The list shown is what YOUR HubSpot account can see. */

type Ch = { id: string; network: string; name: string; handle: string; canPublish?: boolean }
type Data = { selected: Ch[]; available: Ch[] | null; problem: { code: string; message: string } | null }
const NETWORK: Record<string, string> = { YOUTUBE: 'YouTube', LINKEDIN: 'LinkedIn', TWITTER: 'X', INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook', TIKTOK: 'TikTok' }

export default function EventHubSpotChannelsCard({ eventId, canManage }: { eventId: string; canManage: boolean }) {
  const [d, setD] = useState<Data | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)

  const load = useCallback(async () => {
    const r = await fetch(`/api/events/hubspot-channels?event_id=${eventId}`)
    const j = await r.json().catch(() => null)
    if (!r.ok || !j) { setD({ selected: [], available: null, problem: { code: 'error', message: j?.error ?? 'Could not load.' } }); return }
    setD(j); setSel(new Set((j.selected as Ch[]).map(c => c.id)))
  }, [eventId])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- standard fetch-on-mount
    load()
  }, [load])

  const shown = useMemo(() => {
    const list = d?.available ?? []
    const needle = q.trim().toLowerCase()
    return list.filter(c => !needle || `${c.name} ${c.handle} ${NETWORK[c.network] ?? c.network}`.toLowerCase().includes(needle) || sel.has(c.id))
      .sort((a, b) => Number(sel.has(b.id)) - Number(sel.has(a.id)) || a.name.localeCompare(b.name))
  }, [d, q, sel])

  async function save() {
    setSaving(true)
    try {
      const res = await fetch(`/api/events/hubspot-channels?event_id=${eventId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channels: [...sel].map(id => ({ id })) }) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error || 'Could not save.')
      setMsg({ text: 'Saved.', ok: true }); await load()
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setSaving(false) }
  }

  const connectHref = `/api/integrations/hubspot-social/connect?return=${encodeURIComponent(typeof window === 'undefined' ? '/' : window.location.pathname)}`
  return (
    <Card padded>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 4 }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)' }}>Social channels (HubSpot)</div>
        {d && <Badge color={d.selected.length ? 'teal' : 'amber'}>{d.selected.length ? `${d.selected.length} channel${d.selected.length === 1 ? '' : 's'}` : 'None chosen'}</Badge>}
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--ink3)', lineHeight: 1.6, marginBottom: 14 }}>
        The social channels this event posts to. Shorts, session videos and speaker announcements offer only these, and publish through HubSpot as the person who clicks Publish.
      </div>
      {!d ? <div style={{ fontSize: 13, color: 'var(--ink4)' }}>Loading…</div> : d.problem ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: 'var(--ink2)' }}>
          <span style={{ flex: '1 1 260px' }}>{d.problem.message}</span>
          {['not_connected', 'needs_reconnect'].includes(d.problem.code) && <a href={connectHref}><Button variant="teal">{d.problem.code === 'needs_reconnect' ? 'Reconnect HubSpot' : 'Connect HubSpot'}</Button></a>}
        </div>
      ) : (
        <>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search channels (name, network)…" aria-label="Search channels" style={{ width: '100%', fontSize: 13, border: '1px solid var(--border-light)', borderRadius: 8, padding: '6px 10px', marginBottom: 10, background: 'var(--surface)', color: 'var(--ink)' }} />
          <div style={{ display: 'grid', gap: 4, maxHeight: 340, overflowY: 'auto', marginBottom: 12 }}>
            {shown.map(c => (
              <label key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, cursor: canManage ? 'pointer' : 'default' }}>
                <input type="checkbox" disabled={!canManage} checked={sel.has(c.id)} onChange={e => setSel(s => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n })} />
                <b style={{ minWidth: 70 }}>{NETWORK[c.network] ?? c.network}</b>
                <span style={{ color: 'var(--ink)' }}>{c.name}</span>
                {c.handle && <span style={{ color: 'var(--ink4)' }}>@{c.handle}</span>}
                {c.canPublish === false && <Badge color="amber">Read only</Badge>}
              </label>
            ))}
            {shown.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink4)' }}>No channels match.</div>}
          </div>
          {canManage && <Button variant="teal" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save channels'}</Button>}
        </>
      )}
      <Toast message={msg?.text ?? null} type={msg?.ok ? 'success' : 'error'} onClose={() => setMsg(null)} />
    </Card>
  )
}
