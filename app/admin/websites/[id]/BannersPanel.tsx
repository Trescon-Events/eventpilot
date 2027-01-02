'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'
import { previewSeo, PutLiveDialog, Refused, WaitingCard, type Preview, type Waits } from '@/app/components/websites/PutLive'
import type { SeoOverrides } from '@/app/lib/website-admin/seo-overrides'
import GuardedText from './GuardedText'

/* Banners & pop-ups tab: announcement bars and pop-ups shown on the current-edition pages, with start/end dates (Dubai time), chosen pages and a "hide for N days" memory.
   Marketing publishes these directly (no approver). Saved through the SEO editor's endpoint, so they share its versions and restore; the other settings are carried through untouched.
   Text is plain text only. Nothing shows to a visitor before they have answered the cookie banner. */

type Banner = { id: string; name: string; type: 'bar' | 'popup'; enabled: boolean; title?: string; text: string; button?: string; link?: string; starts?: string; ends?: string; pages: 'all' | 'home' | string[]; dismiss_days: number; delay_s?: number }
type Live = Record<string, unknown> & { banners?: Banner[] }
type State = { canApprove: boolean; approvers: string[]; live: Live; liveId: string | null; pending: null | Waits; publishReady: boolean }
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
  const [err, setErr] = useState('')
  const [asking, setAsking] = useState<Preview | null>(null), [looking, setLooking] = useState(false), [refused, setRefused] = useState('')
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/seo-editor?event_id=${eventId}`).then(r => r.json()).then(d => { if (!alive) return; if (d.error) return setErr(d.error); setSt(d); setDraft(JSON.parse(JSON.stringify(d.live?.banners ?? []))) }).catch(() => { if (alive) setErr('Could not load. Reload the page to try again.') })
    return () => { alive = false }
  }, [eventId, reload])
  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/seo?event_id=${eventId}&mode=pages`).then(r => r.json()).then(d => { if (alive) setPages(d.pages ?? []) }).catch(() => {})
    return () => { alive = false }
  }, [eventId])

  const dirty = useMemo(() => !!st && JSON.stringify(st.live.banners ?? []) !== JSON.stringify(draft), [st, draft])
  const set = (i: number, patch: Partial<Banner>) => setDraft(d => d.map((b, j) => j === i ? { ...b, ...patch } : b))

  const full = (banners: unknown[]) => ({ pages: {}, redirects: [], organization: null, featured: {}, ...st!.live, banners }) as unknown as SeoOverrides
  /** What somebody typed stays on the page unless it was saved, or a newer version went live. */
  async function keepDraft() { const d = await fetch(`/api/events/website-admin/seo-editor?event_id=${eventId}`).then(r => r.json()).catch(() => null) as (State & { error?: string }) | null; if (d && !d.error) setSt(s => (s ? { ...s, pending: d.pending } : d)) }
  async function post(body: object, ok: string, keep = false) {
    setAsking(null); setBusy(true); setRefused('')
    const r = await fetch('/api/events/website-admin/seo-editor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...body }) }).catch(() => null)
    const d = await r?.json().catch(() => ({})) ?? {}
    setBusy(false)
    if (r?.ok) setToast({ text: d.message ?? ok, type: 'success' }); else setRefused(d.error ?? 'Something went wrong. Try again.')
    if (r?.ok && (!keep || d.message)) { setNote(''); refresh() } else await keepDraft()
  }
  async function ask() { setLooking(true); setRefused(''); const p = await previewSeo(eventId, { base: st!.liveId, settings: full(draft) }); setLooking(false); if ('error' in p) { setRefused(p.error); return void keepDraft() } setAsking(p) }
  const save = () => post({ action: 'submit', base: st!.liveId, settings: full(draft), note: note || 'Banners & pop-ups', live: st!.canApprove }, 'Saved.')

  if (!st) return <Card padded>{err || 'Loading…'}</Card>
  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      {st.pending && <WaitingCard waits={st.pending} canApprove={st.canApprove} approvers={st.approvers} busy={busy} dirty={dirty} onApprove={() => post({ action: 'publish', version_id: st.pending!.id }, 'Done.')} onReject={() => post({ action: 'reject', version_id: st.pending!.id }, 'Rejected.', true)} />}
      <Card padded>
        <div style={{ fontWeight: 700 }}>Banners &amp; pop-ups</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          An <b>announcement bar</b> sits along the bottom of the page; a <b>pop-up</b> appears in the middle after a few seconds. Both appear only after the visitor has answered the cookie banner, can be closed (and then stay hidden for the number of days you choose), and switch on and off by themselves on the dates you set (Dubai time). Plain text only. They never show on the 2026 archive pages.
          {!st.publishReady && <div style={{ marginTop: '6px' }}><Badge color="amber">publishing off</Badge> The website connection is not switched on on the server yet, so changes are saved but can&apos;t go live.</div>}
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
          <Button variant="teal" disabled={busy || looking || !dirty || !!st.pending} onClick={() => void ask()}>{looking ? 'Checking…' : busy ? 'Saving…' : 'Save and put live'}</Button>
          {dirty && <Button variant="ghost" onClick={() => setDraft(JSON.parse(JSON.stringify(st.live.banners ?? [])))}>Discard edits</Button>}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '8px' }}>You see what changes before it goes live. New items start switched off, so you can finish writing before anything shows. Earlier versions (and Restore) are in the SEO tab&apos;s version list.</div>
        <Refused text={refused} />
      </Card>
      {asking && <PutLiveDialog title="Put this live?" changes={asking.changes} notes={asking.notes} note="It is handed over to the website and appears with its next build, usually in 2 to 3 minutes. You can restore the settings of today in the SEO tab." onConfirm={() => void save()} onCancel={() => setAsking(null)} />}
    </div>
  )
}
