'use client'

import { useEffect, useState } from 'react'
import { Button, Card, Toast } from '@/app/components/ui'

/* Session Videos → YouTube → Shorts. The event's ONE Shorts playlist and the YouTube settings EventPilot applies to every short after HubSpot
   publishes it (the connector can only set title, description and video). Stored per event: /api/events/youtube-channel (shorts_settings). */

type Shorts = { playlistId?: string | null; playlistTitle?: string | null; tags?: string[]; categoryId?: string | null; language?: string | null; madeForKids?: boolean; license?: 'youtube' | 'creativeCommon'; embeddable?: boolean }
type Pl = { id: string; title: string }
const CATEGORIES: Array<[string, string]> = [['', 'Leave as HubSpot set it'], ['28', 'Science & Technology'], ['27', 'Education'], ['25', 'News & Politics'], ['22', 'People & Blogs'], ['24', 'Entertainment'], ['26', 'Howto & Style'], ['1', 'Film & Animation'], ['10', 'Music'], ['23', 'Comedy'], ['17', 'Sports'], ['19', 'Travel & Events']]
const sel = { width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border-light)', background: 'var(--surface)', color: 'var(--ink1)', fontSize: 13, fontFamily: 'inherit' } as const
const lab = { fontSize: 11, fontWeight: 700, color: 'var(--ink4)', display: 'block', marginBottom: 4 } as const

export default function ShortsYouTubeCard({ eventId, channelKey }: { eventId: string; channelKey: string | null }) {
  const [shorts, setShorts] = useState<Shorts>({})
  const [tagsText, setTagsText] = useState('')
  const [playlists, setPlaylists] = useState<Pl[]>([])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [newPl, setNewPl] = useState<string | null>(null)
  const [creatingPl, setCreatingPl] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)

  useEffect(() => {
    fetch(`/api/events/youtube-channel?event_id=${eventId}`, { cache: 'no-store' }).then(r => r.json()).then(d => {
      setShorts(d.shortsSettings ?? {}); setTagsText(((d.shortsSettings?.tags ?? []) as string[]).join(', ')); setPlaylists(d.playlists ?? []); setLoaded(true)
    }).catch(() => setLoaded(true))
  }, [eventId, channelKey])

  async function createPlaylist() {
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

  async function save() {
    setSaving(true)
    try {
      const pl = playlists.find(p => p.id === shorts.playlistId)
      const body = { ...shorts, playlistTitle: pl?.title ?? null, tags: tagsText.split(',').map(t => t.trim()).filter(Boolean) }
      const res = await fetch(`/api/events/youtube-channel?event_id=${eventId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shorts_settings: body }) })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save.')
      setMsg({ text: 'Shorts settings saved.', ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setSaving(false) }
  }

  async function suggest() {
    setSuggesting(true)
    try {
      const r = await fetch(`/api/events/youtube-channel/suggest?event_id=${eventId}`, { method: 'POST' })
      const d = await r.json()
      if (!r.ok) { setMsg({ ok: false, text: d.error ?? 'Could not draft tags.' }); return }
      if (d.tags?.length) setTagsText(d.tags.join(', '))
      setMsg({ ok: true, text: 'Tags drafted from the event guidelines. Review, then click Save Shorts settings.' })
    } catch { setMsg({ ok: false, text: 'Could not draft tags.' }) } finally { setSuggesting(false) }
  }

  return (
    <Card padded>
      <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 4 }}>Shorts</div>
      <div style={{ fontSize: 12.5, color: 'var(--ink3)', lineHeight: 1.55, marginBottom: 12 }}>
        One playlist for every short of this event, whatever the day or stage. HubSpot publishes each short; as soon as it is live, EventPilot applies these settings on YouTube and posts the short&rsquo;s first comment (written in the Shorts editor). Blank = leave what HubSpot set.
      </div>
      {!loaded ? <div style={{ fontSize: 13, color: 'var(--ink4)' }}>Loading…</div> : (
        <div style={{ display: 'grid', gap: 12, maxWidth: 520 }}>
          <div><label style={lab}>Shorts playlist</label>
            <select style={sel} value={shorts.playlistId ?? ''} onChange={e => setShorts(p => ({ ...p, playlistId: e.target.value || null }))}>
              <option value="">— No playlist —</option>{playlists.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            {newPl === null
              ? <button type="button" onClick={() => setNewPl('')} style={{ marginTop: 6, background: 'none', border: 'none', padding: 0, color: 'var(--teal)', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>+ Create a new playlist on YouTube</button>
              : <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                  <input style={sel} value={newPl} autoFocus onChange={e => setNewPl(e.target.value)} placeholder="New playlist name, e.g. DFS 2027 Shorts" onKeyDown={e => { if (e.key === 'Enter') void createPlaylist() }} />
                  <Button variant="teal" onClick={createPlaylist} disabled={creatingPl || !newPl.trim()}>{creatingPl ? 'Creating…' : 'Create'}</Button>
                  <Button variant="ghost" onClick={() => setNewPl(null)}>Cancel</Button>
                </div>}
          </div>
          <div><label style={lab}>Tags (comma separated)</label>
            <div style={{ marginBottom: 6 }}><Button variant="ghost" onClick={suggest} disabled={suggesting}>{suggesting ? 'Drafting…' : '✨ Draft tags from the event guidelines'}</Button></div>
            <input style={sel} value={tagsText} onChange={e => setTagsText(e.target.value)} placeholder="DubaiFinTechSummit, fintech" /></div>
          <div><label style={lab}>Category</label>
            <select style={sel} value={shorts.categoryId ?? ''} onChange={e => setShorts(p => ({ ...p, categoryId: e.target.value || null }))}>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div><label style={lab}>Language (e.g. en)</label>
            <input style={sel} value={shorts.language ?? ''} onChange={e => setShorts(p => ({ ...p, language: e.target.value || null }))} placeholder="en" /></div>
          <div><label style={lab}>Audience</label>
            <select style={sel} value={shorts.madeForKids ? 'kids' : 'no'} onChange={e => setShorts(p => ({ ...p, madeForKids: e.target.value === 'kids' }))}>
              <option value="no">No, not made for kids</option><option value="kids">Yes, made for kids</option>
            </select></div>
          <div><label style={lab}>License</label>
            <select style={sel} value={shorts.license ?? 'youtube'} onChange={e => setShorts(p => ({ ...p, license: e.target.value as 'youtube' | 'creativeCommon' }))}>
              <option value="youtube">Standard YouTube License</option><option value="creativeCommon">Creative Commons</option>
            </select></div>
          <label style={{ fontSize: 13, color: 'var(--ink1)', display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={shorts.embeddable !== false} onChange={e => setShorts(p => ({ ...p, embeddable: e.target.checked }))} /> Allow embedding</label>
          <div><Button variant="teal" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save Shorts settings'}</Button></div>
        </div>
      )}
      <Toast message={msg?.text ?? null} type={msg?.ok ? 'success' : 'error'} onClose={() => setMsg(null)} />
    </Card>
  )
}
