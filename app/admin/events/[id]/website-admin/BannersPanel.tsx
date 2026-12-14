'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'
import GuardedText from './GuardedText'

/* Banners & pop-ups tab: announcement bars and pop-ups shown on the current-edition pages, with start/end dates (Dubai time), chosen pages and a "hide for N days" memory.
   Marketing publishes these directly (no approver). Saved through the SEO editor's endpoint, so they share its versions and restore; the other settings are carried through untouched.
   Text is plain text only. Nothing shows to a visitor before they have answered the cookie banner. */

type Banner = { id: string; name: string; type: 'bar' | 'popup'; enabled: boolean; title?: string; text: string; button?: string; link?: string; starts?: string; ends?: string; pages: 'all' | 'home' | string[]; dismiss_days: number; delay_s?: number }
type Live = Record<string, unknown> & { banners?: Banner[] }
type State = { live: Live; pending: null | { id: string }; publishReady: boolean }
type SitePage = { path: string; title: string }

const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px', width: '100%' }
const lbl: React.CSSProperties = { fontSize: '12px', color: 'var(--ink3)', marginBottom: '3px' }
const newId = (name: string) => (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'banner') + '-' + Math.random().toString(36).slice(2, 6)
const today = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10)
function status(b: Banner): { label: string; color: 'teal' | 'amber' | 'grey' } {
  if (!b.enabled) return { label: 'switched off', color: 'grey' }
  const t = today()
  if (b.starts && t < b.starts) return { label: `starts ${b.starts}`, color: 'amber' }
  if (b.ends && t > b.ends) return { label: 'ended', color: 'grey' }
  return { label: 'showing', color: 'teal' }
}

export default function BannersPanel({ eventId }: { eventId: string }) {
  const [st, setSt] = useState<State | null>(null)
  const [draft, setDraft] = useState<Banner[]>([])
  const [pages, setPages] = useState<SitePage[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/seo-editor?event_id=${eventId}`).then(r => r.json()).then(d => { if (!alive || d.error) return; setSt(d); setDraft(JSON.parse(JSON.stringify(d.live?.banners ?? []))) }).catch(() => {})
    return () => { alive = false }
  }, [eventId, reload])
  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/seo?event_id=${eventId}&mode=pages`).then(r => r.json()).then(d => { if (alive) setPages(d.pages ?? []) }).catch(() => {})
    return () => { alive = false }
  }, [eventId])

  const dirty = useMemo(() => !!st && JSON.stringify(st.live.banners ?? []) !== JSON.stringify(draft), [st, draft])
  const set = (i: number, patch: Partial<Banner>) => setDraft(d => d.map((b, j) => j === i ? { ...b, ...patch } : b))

  async function save() {
    if (!st) return
    setBusy(true)
    const r = await fetch('/api/events/website-admin/seo-editor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'submit', settings: { ...st.live, banners: draft }, note: note || 'Banners & pop-ups' }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setToast({ text: r.ok ? (d.message ?? 'Saved.') : (d.error ?? 'Something went wrong.'), type: r.ok ? 'success' : 'error' })
    if (r.ok) setNote('')
    refresh()
  }

  if (!st) return <Card padded>Loading…</Card>
  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <Card padded>
        <div style={{ fontWeight: 700 }}>Banners &amp; pop-ups</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          An <b>announcement bar</b> sits along the bottom of the page; a <b>pop-up</b> appears in the middle after a few seconds. Both appear only after the visitor has answered the cookie banner, can be closed (and then stay hidden for the number of days you choose), and switch on and off by themselves on the dates you set (Dubai time). Plain text only. They never show on the 2026 archive pages.
          {!st.publishReady && <div style={{ marginTop: '6px' }}><Badge color="amber">publishing off</Badge> The website connection is not switched on on the server yet, so changes are saved but can&apos;t go live.</div>}
          {st.pending && <div style={{ marginTop: '6px' }}><Badge color="amber">change waiting</Badge> A change is waiting for approval in the SEO tab; an approver must settle it before banners can be saved.</div>}
        </div>
      </Card>

      {draft.map((b, i) => {
        const stt = status(b)
        return (
          <Card padded key={b.id}>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
              <Badge color={stt.color}>{stt.label}</Badge>
              <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '13px' }}><input type="checkbox" checked={b.enabled} onChange={e => set(i, { enabled: e.target.checked })} /> Switched on</label>
              <div style={{ flex: 1 }} />
              <Button variant="ghost" onClick={() => setDraft(d => d.filter((_, j) => j !== i))}>Delete</Button>
            </div>
            <div style={{ display: 'grid', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '10px' }}>
                <div><div style={lbl}>Name (for the team only)</div><input style={inp} value={b.name} maxLength={60} onChange={e => set(i, { name: e.target.value })} /></div>
                <div><div style={lbl}>Type</div><select style={inp} value={b.type} onChange={e => set(i, { type: e.target.value as Banner['type'] })}><option value="bar">Announcement bar</option><option value="popup">Pop-up</option></select></div>
              </div>
              {b.type === 'popup' && <div><div style={lbl}>Headline</div><GuardedText eventId={eventId} kind="page_title" path="/" current="" value={b.title ?? ''} onChange={v => set(i, { title: v })} limit={80} suggest={false} hint="in the headline" placeholder="Headline" /></div>}
              <div><div style={lbl}>Message</div><GuardedText eventId={eventId} kind="page_description" path="/" current="" value={b.text} onChange={v => set(i, { text: v })} limit={b.type === 'bar' ? 140 : 220} multiline suggest={false} hint="in the message" placeholder="What do you want visitors to know?" /></div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '10px' }}>
                <div><div style={lbl}>Button label (optional)</div><input style={inp} value={b.button ?? ''} maxLength={30} onChange={e => set(i, { button: e.target.value })} placeholder="e.g. Register" /></div>
                <div><div style={lbl}>Button goes to (a page of the site, or https://…)</div><input style={inp} list={`pages-${b.id}`} value={b.link ?? ''} onChange={e => set(i, { link: e.target.value.trim() })} placeholder="/register-your-interest/" />
                  <datalist id={`pages-${b.id}`}>{pages.slice(0, 200).map(p => <option key={p.path} value={p.path}>{p.title}</option>)}</datalist></div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
                <div><div style={lbl}>Shows from (optional)</div><input type="date" style={inp} value={b.starts ?? ''} onChange={e => set(i, { starts: e.target.value || undefined })} /></div>
                <div><div style={lbl}>Shows until, including (optional)</div><input type="date" style={inp} value={b.ends ?? ''} onChange={e => set(i, { ends: e.target.value || undefined })} /></div>
                <div><div style={lbl}>After closing, hide for (days)</div><input type="number" min={1} max={90} style={inp} value={b.dismiss_days} onChange={e => set(i, { dismiss_days: Number(e.target.value) })} /></div>
                {b.type === 'popup' && <div><div style={lbl}>Appears after (seconds)</div><input type="number" min={0} max={30} style={inp} value={b.delay_s ?? 4} onChange={e => set(i, { delay_s: Number(e.target.value) })} /></div>}
              </div>
              <div>
                <div style={lbl}>Which pages</div>
                <select style={inp} value={Array.isArray(b.pages) ? 'some' : b.pages} onChange={e => set(i, { pages: e.target.value === 'some' ? [] : (e.target.value as 'all' | 'home') })}>
                  <option value="all">All pages (current edition)</option><option value="home">Home page only</option><option value="some">Only the pages I list</option>
                </select>
                {Array.isArray(b.pages) && <textarea style={{ ...inp, minHeight: '60px', marginTop: '6px' }} placeholder="One page address per line, e.g. /speakers/" value={b.pages.join('\n')} onChange={e => set(i, { pages: e.target.value.split('\n').map(x => x.trim()).filter(Boolean) })} />}
              </div>
            </div>
          </Card>)
      })}

      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <Button variant="ghost" disabled={draft.length >= 10} onClick={() => { const name = 'New announcement'; setDraft(d => [...d, { id: newId(name), name, type: 'bar', enabled: false, text: '', pages: 'all', dismiss_days: 7 }]) }}>Add a banner or pop-up</Button>
          <input style={{ ...inp, flex: 1, minWidth: '200px', width: 'auto' }} placeholder="What did you change? (optional note)" value={note} onChange={e => setNote(e.target.value)} />
          <Button variant="teal" disabled={busy || !dirty || !!st.pending} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
          {dirty && <Button variant="ghost" onClick={() => setDraft(JSON.parse(JSON.stringify(st.live.banners ?? [])))}>Discard edits</Button>}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '8px' }}>New items start switched off, so you can finish writing before anything shows. Earlier versions (and Restore) are in the SEO tab&apos;s version list.</div>
      </Card>
    </div>
  )
}
