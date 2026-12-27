'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Button, Badge, Toast } from '@/app/components/ui'

/* Event Integrations → YouTube. Chooses which already-connected channel this event's session videos upload to.
   Channels are connected once, globally, in Admin → Global Integrations. Playlists (per day × stage) are set in Session Videos → YouTube,
   which can also choose the channel — both save to the same place. */

type Shorts = { playlistId?: string | null; playlistTitle?: string | null; tags?: string[]; categoryId?: string | null; language?: string | null; madeForKids?: boolean; license?: 'youtube' | 'creativeCommon'; embeddable?: boolean; firstComment?: string | null }
type Pl = { id: string; title: string }
const CATEGORIES: Array<[string, string]> = [['', 'Leave as HubSpot set it'], ['22', 'People & Blogs'], ['28', 'Science & Technology'], ['27', 'Education'], ['25', 'News & Politics'], ['24', 'Entertainment'], ['26', 'Howto & Style'], ['1', 'Film & Animation'], ['10', 'Music'], ['23', 'Comedy'], ['17', 'Sports'], ['19', 'Travel & Events']]

type Conn = { id: string; channel_title: string; channel_handle: string | null; channel_thumbnail_url: string | null; google_email: string | null; status: string }

export default function EventYouTubeCard({ eventId, canManage, isAdmin }: { eventId: string; canManage: boolean; isAdmin: boolean }) {
  const [conns, setConns] = useState<Conn[] | null>(null)
  const [connectionId, setConnectionId] = useState('')
  const [saved, setSaved] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [shorts, setShorts] = useState<Shorts>({})
  const [tagsText, setTagsText] = useState('')
  const [playlists, setPlaylists] = useState<Pl[]>([])
  const [savingShorts, setSavingShorts] = useState(false)
  const [newPl, setNewPl] = useState<string | null>(null)
  const [creatingPl, setCreatingPl] = useState(false)

  useEffect(() => {
    fetch(`/api/events/youtube-channel?event_id=${eventId}`).then(r => r.json()).then(d => {
      setConns(d.connections ?? []); setConnectionId(d.connectionId ?? ''); setSaved(d.connectionId ?? '')
      setShorts(d.shortsSettings ?? {}); setTagsText(((d.shortsSettings?.tags ?? []) as string[]).join(', ')); setPlaylists(d.playlists ?? [])
    }).catch(() => setConns([]))
  }, [eventId])

  async function save() {
    setSaving(true)
    try {
      const res = await fetch(`/api/events/youtube-channel?event_id=${eventId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connection_id: connectionId || null }) })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save.')
      setSaved(connectionId); setMsg({ text: 'Saved.', ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setSaving(false) }
  }

  async function createShortsPlaylist() {
    const title = (newPl ?? '').trim()
    if (!title) return
    setCreatingPl(true)
    try {
      const res = await fetch(`/api/events/youtube-channel?event_id=${eventId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, shorts: true }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not create the playlist.')
      setPlaylists(p => [...p, { id: d.playlist.id, title: d.playlist.title }])
      setShorts(p => ({ ...p, playlistId: d.playlist.id }))
      setNewPl(null); setMsg({ text: `Playlist "${d.playlist.title}" created on YouTube. Click Save Shorts settings to use it.`, ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not create the playlist.', ok: false }) } finally { setCreatingPl(false) }
  }

  async function saveShorts() {
    setSavingShorts(true)
    try {
      const pl = playlists.find(p => p.id === shorts.playlistId)
      const body = { ...shorts, playlistTitle: pl?.title ?? null, tags: tagsText.split(',').map(t => t.trim()).filter(Boolean) }
      const res = await fetch(`/api/events/youtube-channel?event_id=${eventId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shorts_settings: body }) })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save.')
      setMsg({ text: 'Shorts settings saved.', ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setSavingShorts(false) }
  }

  const chosen = conns?.find(c => c.id === connectionId)
  const sel = { width: '100%', padding: '9px 10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--ink)', fontSize: '13.5px' } as const

  return (
    <Card padded>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '4px' }}>
        <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ink)' }}>YouTube channel</div>
        {conns && <Badge color={saved ? 'teal' : 'amber'}>{saved ? 'Channel chosen' : 'No channel chosen'}</Badge>}
      </div>
      <div style={{ fontSize: '12.5px', color: 'var(--ink3)', lineHeight: 1.6, marginBottom: '14px' }}>
        The channel this event&apos;s session videos upload to (unlisted for review, public once published). Several events can share one channel.
        Playlists for each day and stage are set in <Link href={`/admin/events/${eventId}/session-videos?tab=youtube`} style={{ color: 'var(--teal)', fontWeight: 700 }}>Session Videos → YouTube</Link>.
        {isAdmin ? <> Channels are connected in <Link href="/admin/settings/integrations" style={{ color: 'var(--teal)', fontWeight: 700 }}>Global Integrations</Link>.</> : ' Ask an admin to connect a channel in Global Integrations if yours is missing.'}
      </div>
      {conns === null ? <div style={{ fontSize: '13px', color: 'var(--ink4)' }}>Loading…</div> : conns.length === 0 ? (
        <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>No YouTube channels are connected yet.</div>
      ) : (
        <div style={{ display: 'grid', gap: '12px', maxWidth: '460px' }}>
          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>Upload to</label>
            <select style={sel} value={connectionId} disabled={!canManage} onChange={e => setConnectionId(e.target.value)}>
              <option value="">— No channel —</option>
              {conns.map(c => <option key={c.id} value={c.id}>{c.channel_title}{c.channel_handle ? ` (${c.channel_handle})` : ''}{c.google_email ? ` — ${c.google_email}` : ''}{c.status === 'needs_reconnect' ? ' — reconnect needed' : ''}</option>)}
            </select>
            {chosen?.status === 'needs_reconnect' && <div style={{ fontSize: '12px', color: 'var(--amber)', marginTop: '4px' }}>This channel&apos;s connection has expired — an admin needs to reconnect it.</div>}
            {saved && connectionId !== saved && <div style={{ fontSize: '12px', color: 'var(--amber)', marginTop: '4px' }}>Changing the channel clears this event&apos;s playlist choices.</div>}
          </div>
          {canManage && <div><Button variant="teal" onClick={save} disabled={saving || connectionId === saved}>{saving ? 'Saving…' : 'Save'}</Button></div>}
        </div>
      )}
      {saved && (
        <div style={{ marginTop: '22px', paddingTop: '18px', borderTop: '1px solid var(--border-light)', maxWidth: '460px', display: 'grid', gap: '12px' }}>
          <div>
            <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ink)' }}>Shorts settings</div>
            <div style={{ fontSize: '12.5px', color: 'var(--ink3)', lineHeight: 1.6 }}>HubSpot publishes the short. As soon as it is live, EventPilot applies these on YouTube automatically. Blank = leave what HubSpot set.</div>
          </div>
          <div><label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>Playlist</label>
            <select style={sel} value={shorts.playlistId ?? ''} disabled={!canManage} onChange={e => setShorts(p => ({ ...p, playlistId: e.target.value || null }))}>
              <option value="">— No playlist —</option>{playlists.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            {canManage && (newPl === null
              ? <button type="button" onClick={() => setNewPl('')} style={{ marginTop: '6px', background: 'none', border: 'none', padding: 0, color: 'var(--teal)', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>+ Create a new playlist on YouTube</button>
              : <div style={{ marginTop: '8px', display: 'flex', gap: '8px' }}>
                  <input style={sel} value={newPl} autoFocus onChange={e => setNewPl(e.target.value)} placeholder="New playlist name, e.g. DFS 2027 Shorts" onKeyDown={e => { if (e.key === 'Enter') void createShortsPlaylist() }} />
                  <Button variant="teal" onClick={createShortsPlaylist} disabled={creatingPl || !newPl.trim()}>{creatingPl ? 'Creating…' : 'Create'}</Button>
                  <Button variant="ghost" onClick={() => setNewPl(null)}>Cancel</Button>
                </div>)}
          </div>
          <div><label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>Tags (comma separated)</label>
            <input style={sel} value={tagsText} disabled={!canManage} onChange={e => setTagsText(e.target.value)} placeholder="DubaiFinTechSummit, fintech" /></div>
          <div><label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>Category</label>
            <select style={sel} value={shorts.categoryId ?? ''} disabled={!canManage} onChange={e => setShorts(p => ({ ...p, categoryId: e.target.value || null }))}>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div><label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>Language (e.g. en)</label>
            <input style={sel} value={shorts.language ?? ''} disabled={!canManage} onChange={e => setShorts(p => ({ ...p, language: e.target.value || null }))} placeholder="en" /></div>
          <div><label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>Audience</label>
            <select style={sel} value={shorts.madeForKids ? 'kids' : 'no'} disabled={!canManage} onChange={e => setShorts(p => ({ ...p, madeForKids: e.target.value === 'kids' }))}>
              <option value="no">No, not made for kids</option><option value="kids">Yes, made for kids</option>
            </select></div>
          <div><label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>License</label>
            <select style={sel} value={shorts.license ?? 'youtube'} disabled={!canManage} onChange={e => setShorts(p => ({ ...p, license: e.target.value as 'youtube' | 'creativeCommon' }))}>
              <option value="youtube">Standard YouTube License</option><option value="creativeCommon">Creative Commons</option>
            </select></div>
          <label style={{ fontSize: '13px', color: 'var(--ink)', display: 'flex', gap: '8px', alignItems: 'center' }}><input type="checkbox" checked={shorts.embeddable !== false} disabled={!canManage} onChange={e => setShorts(p => ({ ...p, embeddable: e.target.checked }))} /> Allow embedding</label>
          <div><label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: '4px' }}>First comment</label>
            <textarea style={{ ...sel, minHeight: '70px', fontFamily: 'inherit' }} value={shorts.firstComment ?? ''} disabled={!canManage} onChange={e => setShorts(p => ({ ...p, firstComment: e.target.value || null }))} placeholder="Optional — posted on every short" /></div>
          {canManage && <div><Button variant="teal" onClick={saveShorts} disabled={savingShorts}>{savingShorts ? 'Saving…' : 'Save Shorts settings'}</Button></div>}
        </div>
      )}
      <Toast message={msg?.text ?? null} type={msg?.ok ? 'success' : 'error'} onClose={() => setMsg(null)} />
    </Card>
  )
}
