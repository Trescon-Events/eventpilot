'use client'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'
import GuardedText from './GuardedText'
import { deciders, previewSeo, PutLiveDialog, Refused, WaitingCard, type Waits } from '@/app/components/websites/PutLive'
import { needsApproval, type SeoOverrides } from '@/app/lib/website-admin/seo-overrides'
import { sameJson } from '@/app/lib/website-admin/same-json'
import FeaturedLinks, { type Item } from './FeaturedLinks'

/* SEO settings editor: page titles/descriptions, redirects, Organization data. Saves through /api/events/website-admin/seo-editor
   (approvers put everything live themselves; for an editor, text-only changes go live and redirects, Organization data and menu/footer links wait for an approver). */

type Settings = { pages: Record<string, { title?: string; description?: string }>; redirects: { from: string; to: string; code: 301 | 302 }[]; organization: null | { name: string; url: string; logo?: string; sameAs?: string[] }; featured: Record<string, Item[]>; banners: unknown[]; event?: true }   // banners are edited in the Banners tab; this editor only carries them through unchanged
type Ver = { id: string; status: string; note: string | null; created_at: string; published_at: string | null; restored_from: string | null }
type Shared = { event: null | { name: string; place: string; start: string; end: string }; seriesHome: boolean }   // set for a website on a shared domain such as worldaishow.com
type State = { canApprove: boolean; approvers: string[]; publishReady: boolean; shared: Shared | null; live: Settings; liveId: string | null; pending: null | Waits; versions: Ver[] }
type SitePage = { path: string; title: string; description: string }

const STATUS: Record<string, string> = { published: 'live now', pending: 'waiting', superseded: 'earlier', rejected: 'not put live' }
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const inp: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' }
const EMPTY: Settings = { pages: {}, redirects: [], organization: null, featured: {}, banners: [] }

/** The event as Google is told about it. The values come from the event itself and follow it when they change there; here they are only switched on or off. */
function EventDetails({ facts, on, needs, change }: { facts: Shared['event']; on: boolean; needs: string; change: (on: boolean) => void }) {
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: '4px' }}>Event details for Google</div>
      <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '8px' }}>Lets Google list this edition as an event. The name, days and place come from the event in EventPilot and follow it when they change. Check that they match the website before you switch this on.{needs}</div>
      {facts
        ? <div style={{ fontSize: '13px', lineHeight: 1.7 }}><strong>{facts.name}</strong><br />{day(facts.start)}{facts.end !== facts.start ? ` to ${day(facts.end)}` : ''}<br />{facts.place}</div>
        : <div style={{ fontSize: '13px' }}><Badge color="amber">not ready</Badge> Google needs the exact event days and the place. Fill in the event dates (Staff Portal) and the public venue of this event first. Finished events are not announced.</div>}
      {(facts || on) && <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px', marginTop: '10px' }}><input type="checkbox" checked={on} onChange={e => change(e.target.checked)} /> Tell Google about this event</label>}
    </Card>)
}

/** children = the website check: it follows a change that waits, which is always the first thing on the page. */
export default function SeoEditor({ eventId, children }: { eventId: string; children?: React.ReactNode }) {
  const [st, setSt] = useState<State | null>(null)
  const [draft, setDraft] = useState<Settings>(EMPTY)
  const [pages, setPages] = useState<SitePage[] | null>(null)
  const [filter, setFilter] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [guide, setGuide] = useState<null | { usedFallback: boolean; sourceEventName: string | null; noDocs: boolean; guidelinesVersion: number }>(null)
  useEffect(() => {
    let live = true
    fetch('/api/events/website-admin/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'status' }) }).then(r => r.json()).then(d => { if (live && !d.error) setGuide(d) }).catch(() => {})
    return () => { live = false }
  }, [eventId])
  const [err, setErr] = useState('')
  const [asking, setAsking] = useState<null | { title: string; changes: string[]; notes: string[]; direct: boolean; body: object }>(null), [looking, setLooking] = useState(false), [refused, setRefused] = useState('')
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/seo-editor?event_id=${eventId}`).then(r => r.json()).then((d: State & { error?: string }) => { if (!live) return; if (d.error) return setErr(d.error); setSt(d); setDraft({ ...EMPTY, ...JSON.parse(JSON.stringify(d.live)) }) }).catch(() => { if (live) setErr('Could not load. Reload the page to try again.') })
    return () => { live = false }
  }, [eventId, reload])
  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/seo?event_id=${eventId}&mode=pages`).then(r => r.json()).then(d => { if (live) setPages(d.pages ?? []) }).catch(() => { if (live) setPages([]) })
    return () => { live = false }
  }, [eventId])

  const dirty = useMemo(() => !!st && !sameJson({ ...EMPTY, ...st.live }, draft), [st, draft])
  const shown = useMemo(() => (pages ?? []).filter(p => !filter || p.path.includes(filter.toLowerCase()) || p.title.toLowerCase().includes(filter.toLowerCase())).slice(0, 12), [pages, filter])

  /** What somebody typed stays on the page unless it was saved, or a newer version went live. */
  async function keepDraft() { const d = await fetch(`/api/events/website-admin/seo-editor?event_id=${eventId}`).then(r => r.json()).catch(() => null) as (State & { error?: string }) | null; if (d && !d.error) setSt(s => (s ? { ...s, pending: d.pending, versions: d.versions } : d)) }
  async function post(payload: object, ok?: string, keep = false) {
    setAsking(null); setBusy(true); setRefused('')
    const r = await fetch('/api/events/website-admin/seo-editor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...payload }) }).catch(() => null)
    const d = await r?.json().catch(() => ({})) ?? {}
    setBusy(false)
    if (r?.ok) setToast({ text: d.message ?? ok ?? 'Done.', type: 'success' }); else setRefused(d.error ?? 'Something went wrong. Try again.')
    if (r?.ok && (!keep || d.message)) { setNote(''); refresh() } else await keepDraft()      // also after a refused publish: the change is then shown as waiting
  }
  const how = (body: object) => ({ ...body, base: st?.liveId ?? null, live: !!st?.canApprove })
  const cleaned = (): Settings => ({ ...draft, pages: Object.fromEntries(Object.entries(draft.pages).filter(([, v]) => v.title || v.description)), redirects: draft.redirects.map(r => ({ ...r, from: r.from.trim(), to: r.to.trim() })), organization: draft.organization && (draft.organization.name || draft.organization.url) ? { ...draft.organization, sameAs: (draft.organization.sameAs ?? []).map(x => x.trim()).filter(Boolean) } : null })
  /** The server looks at the live website first and says what changes; only then is somebody asked to confirm. */
  async function confirm(title: (direct: boolean) => string, look: { settings?: Settings; version_id?: string }, body: object) {
    setLooking(true); setRefused('')
    const p = await previewSeo(eventId, { base: st?.liveId ?? null, ...look }); setLooking(false)
    if ('error' in p) { setRefused(p.error); return void keepDraft() }
    setAsking({ ...p, title: title(p.direct), body })
  }
  const ask = () => { const settings = cleaned(); return confirm(direct => (direct ? 'Put this live?' : 'Send this to an approver?'), { settings }, { action: 'submit', settings, note }) }
  const restore = (v: Ver) => confirm(() => `Restore the settings from ${when(v.created_at)}?`, { version_id: v.id }, { action: 'restore', version_id: v.id })
  const setPage = (path: string, k: 'title' | 'description', v: string) => setDraft(d => ({ ...d, pages: { ...d.pages, [path]: { ...d.pages[path], [k]: v } } }))
  const setFeatured = (slot: string, items: Item[]) => setDraft(d => { const f = { ...d.featured }; if (items.length) f[slot] = items; else delete f[slot]; return { ...d, featured: f } })
  const org = draft.organization ?? { name: '', url: '', logo: '', sameAs: [] }
  const setOrg = (patch: Partial<NonNullable<Settings['organization']>>) => setDraft(d => ({ ...d, organization: { ...org, ...patch } }))

  const above = <Fragment key="above">{children}</Fragment>
  if (!st) return <div style={{ display: 'grid', gap: '16px' }}>{above}<Card padded>{err || 'Loading settings…'}</Card></div>
  const needs = st.canApprove ? '' : ' Goes to an approver first.', speed = st.shared ? 'The website shows it within about 10 minutes.' : 'It is handed over to the website and appears with its next build, usually in 2 to 3 minutes.', direct = st.canApprove || !needsApproval({ ...EMPTY, ...st.live } as SeoOverrides, draft as SeoOverrides)
  const working = busy || looking, label = looking ? 'Looking at the website…' : busy ? 'Saving…' : st.canApprove ? 'Save and put live' : !dirty ? 'Save' : direct ? 'Save and put live' : 'Send to an approver'
  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      {st.pending && <WaitingCard waits={st.pending} canApprove={st.canApprove} approvers={st.approvers} busy={working} dirty={dirty} onApprove={() => post({ action: 'publish', version_id: st.pending!.id })} onReject={() => post({ action: 'reject', version_id: st.pending!.id }, 'Rejected.', true)} />}
      {above}
      <Card padded>
        <div style={{ fontWeight: 700 }}>SEO settings</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          Change how pages appear in Google. {st.canApprove ? 'You put changes live yourself, after a look at what changes.' : `Titles and descriptions go live when you save. Redirects${st.shared && !st.shared.seriesHome ? ', event details' : ''}${st.shared ? '' : ', menu and footer links'} and Organization data go to ${deciders(st.approvers)} first.`} Every change is saved as a version you can restore.
          {!st.publishReady && <div style={{ marginTop: '6px' }}><Badge color="amber">publishing off</Badge> The website connection is not switched on on the server yet, so changes are saved but can&apos;t go live.</div>}
          {guide && (guide.noDocs
            ? <div style={{ marginTop: '6px' }}><Badge color="amber">no guidelines</Badge> No reference docs found for this event, so suggestions are written plainly and only checked against general rules.</div>
            : guide.usedFallback
              ? <div style={{ marginTop: '6px' }}><Badge color="amber">using {guide.sourceEventName} guidelines</Badge> This event has no reference docs of its own yet, so suggestions and checks use those of {guide.sourceEventName}.</div>
              : <div style={{ marginTop: '6px' }}><Badge color="teal">guidelines v{guide.guidelinesVersion}</Badge> Suggestions and checks follow this event&apos;s reference docs.</div>)}
        </div>
      </Card>

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '8px' }}>Page titles &amp; descriptions</div>
        <input style={{ ...inp, marginBottom: '10px' }} placeholder="Find a page (address or title)…" value={filter} onChange={e => setFilter(e.target.value)} />
        {pages === null ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Reading the site&apos;s pages…</div> : shown.map(p => {
          const o = draft.pages[p.path] ?? {}
          return (
            <div key={p.path} style={{ borderTop: '1px solid var(--line, #2a3a44)', padding: '10px 0', display: 'grid', gap: '6px' }}>
              <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>{p.path}</div>
              <GuardedText eventId={eventId} kind="page_title" path={p.path} current={p.title} value={o.title ?? ''} onChange={v => setPage(p.path, 'title', v)} limit={65} />
              <GuardedText eventId={eventId} kind="page_description" path={p.path} current={p.description} value={o.description ?? ''} onChange={v => setPage(p.path, 'description', v)} limit={165} multiline />
            </div>)
        })}
        {pages && pages.length > shown.length && <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>Showing {shown.length} of {pages.length} pages: type above to find another.</div>}
      </Card>

      {!st.shared && <FeaturedLinks eventId={eventId} value={draft.featured ?? {}} onChange={setFeatured} pages={pages} canApprove={st.canApprove} />}
      {st.shared && !st.shared.seriesHome && <EventDetails needs={needs} facts={st.shared.event} on={!!draft.event} change={on => setDraft(d => { const n = { ...d }; if (on) n.event = true; else delete n.event; return n })} />}

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '4px' }}>Redirects</div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '8px' }}>Send an old address to a new one (for example a page that was renamed).{needs} The page it leads to has to open. Addresses of policies, terms and other legal pages are set by an administrator only.</div>
        {draft.redirects.map((r, i) => (
          <div key={i} style={{ display: 'grid', alignItems: 'center', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: '8px', padding: '6px 0', borderTop: i ? '1px solid var(--border-light)' : 'none' }}>
            <input style={inp} placeholder="/old-page/" value={r.from} onChange={e => setDraft(d => ({ ...d, redirects: d.redirects.map((x, j) => j === i ? { ...x, from: e.target.value } : x) }))} />
            <input style={inp} placeholder="/new-page/" value={r.to} onChange={e => setDraft(d => ({ ...d, redirects: d.redirects.map((x, j) => j === i ? { ...x, to: e.target.value } : x) }))} />
            <select style={inp} value={r.code} onChange={e => setDraft(d => ({ ...d, redirects: d.redirects.map((x, j) => j === i ? { ...x, code: Number(e.target.value) as 301 | 302 } : x) }))}><option value={301}>301</option><option value={302}>302</option></select>
            <div><Button variant="ghost" onClick={() => setDraft(d => ({ ...d, redirects: d.redirects.filter((_, j) => j !== i) }))}>Remove</Button></div>
          </div>))}
        <Button variant="ghost" onClick={() => setDraft(d => ({ ...d, redirects: [...d.redirects, { from: '', to: '', code: 301 }] }))}>Add redirect</Button>
      </Card>

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '4px' }}>Organization (brand name &amp; logo for Google)</div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '8px' }}>Helps Google show the right name and logo for the brand.{needs} Leave empty to remove.</div>
        <div style={{ display: 'grid', gap: '8px' }}>
          <input style={inp} placeholder="Name, e.g. Dubai FinTech Summit" value={org.name} onChange={e => setOrg({ name: e.target.value })} />
          <input style={inp} placeholder="Website, e.g. https://dubaifintechsummit.com/" value={org.url} onChange={e => setOrg({ url: e.target.value })} />
          <input style={inp} placeholder="Logo image address (https://…)" value={org.logo ?? ''} onChange={e => setOrg({ logo: e.target.value })} />
          <textarea style={{ ...inp, minHeight: '54px' }} placeholder="Social profile links, one per line (https://…)" value={(org.sameAs ?? []).join('\n')} onChange={e => setOrg({ sameAs: e.target.value.split('\n') })} />
          {draft.organization && <div><Button variant="ghost" onClick={() => setDraft(d => ({ ...d, organization: null }))}>Remove Organization data</Button></div>}
        </div>
      </Card>

      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input style={{ ...inp, flex: 1, minWidth: '220px' }} placeholder="What did you change? (optional note)" value={note} onChange={e => setNote(e.target.value)} />
          <Button variant="teal" disabled={working || !dirty || !!st.pending} onClick={() => void ask()}>{label}</Button>
          {dirty && <Button variant="ghost" onClick={() => setDraft({ ...EMPTY, ...JSON.parse(JSON.stringify(st.live)) })}>Discard edits</Button>}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '8px' }}>{st.pending ? st.canApprove ? 'First decide about the change that is waiting, at the top of this page.' : 'You can save again once the change that is waiting has been decided.' : !st.canApprove && !dirty ? 'You see what changes, and whether an approver decides about it, before anything is sent.' : direct ? 'You see what changes before it goes live.' : `${deciders(st.approvers)} decides about it. Until then nothing changes on the website.`}</div>
        <Refused text={refused} />
      </Card>

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '8px' }}>Earlier versions of these settings</div>
        {st.versions.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Nothing saved yet.</div> : st.versions.map(v => (
          <div key={v.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0', flexWrap: 'wrap' }}>
            <Badge color={v.status === 'published' ? 'teal' : v.status === 'pending' ? 'amber' : 'grey'}>{v.status === 'published' && !st.shared ? 'current' : STATUS[v.status] ?? v.status}</Badge>
            <span>{when(v.created_at)}{v.note ? ` · ${v.note}` : ''}{v.restored_from ? ' · restore' : ''}</span>
            {v.status !== 'published' && v.status !== 'pending' && !st.pending && <Button variant="ghost" disabled={working} onClick={() => void restore(v)}>Restore this version</Button>}
          </div>))}
      </Card>
      {asking && <PutLiveDialog title={asking.title} changes={asking.changes} notes={asking.notes} live={asking.direct} note={asking.direct ? `${speed} You can restore the settings of today at any time.` : `Nothing changes until ${deciders(st.approvers)} approves it. EventPilot does not message them.`} onConfirm={() => void post(how(asking.body))} onCancel={() => setAsking(null)} />}
    </div>
  )
}
