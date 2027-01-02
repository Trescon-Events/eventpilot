'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'
import { deciders, PutLiveDialog, WaitingCard, type Waits } from '@/app/components/websites/PutLive'
import { trackingChanges } from '@/app/lib/website-admin/setting-changes'
import type { Register } from '@/app/lib/website-admin/tracking'

/* Tracking tab: (1) what the live site's Tag Manager container runs, compared with (2) the approved register the team keeps here. Nothing on the site is changed from this tab:
   the list only decides what the daily check treats as expected. Approvers put it live themselves, editors send it to one of them. Every change is kept as a version that can be restored. */

type Tag = { type: string; id: string; label: string; consent: 'necessary' | 'analytics' | 'marketing'; note?: string }
type Reg = { tags: Tag[] }
type Ver = { id: string; status: string; note: string | null; created_at: string; published_at: string | null; restored_from: string | null }
type State = { canApprove: boolean; approvers: string[]; hasRegister: boolean; live: Reg; liveId: string | null; pending: null | Waits; versions: Ver[] }
type Verdict = { key: string; type: string; id: string; status: 'approved' | 'unapproved' | 'not_seen'; detail: string; label?: string; consent?: Tag['consent'] }
type Scan = { scannedAt: string; containers: string[]; customHtml: number; customHosts: string[]; paused: number; legacy: number; version: string | null; error?: string }

const TYPES: Record<string, { label: string; consent: Tag['consent']; hint: string }> = {
  gtm: { label: 'Tag Manager container', consent: 'analytics', hint: 'GTM-XXXXXXX' }, ga4: { label: 'Google Analytics 4', consent: 'analytics', hint: 'G-XXXXXXXXXX' },
  google_ads: { label: 'Google Ads', consent: 'marketing', hint: 'AW-1234567890' }, linkedin: { label: 'LinkedIn Insight', consent: 'marketing', hint: 'partner ID' },
  meta: { label: 'Meta (Facebook) pixel', consent: 'marketing', hint: 'pixel ID' }, clarity: { label: 'Microsoft Clarity', consent: 'analytics', hint: 'project ID' },
  hubspot: { label: 'HubSpot tracking', consent: 'marketing', hint: 'portal ID' }, other: { label: 'Other', consent: 'marketing', hint: 'host or ID' },
}
const CONSENT: Record<Tag['consent'], string> = { necessary: 'Necessary (always on)', analytics: 'Analytics (after Accept)', marketing: 'Marketing (after Accept)' }
const STATUS: Record<string, string> = { pending: 'waiting', superseded: 'earlier', rejected: 'not put live' }
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const inp: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' }

export default function TrackingPanel({ eventId }: { eventId: string }) {
  const [st, setSt] = useState<State | null>(null)
  const [draft, setDraft] = useState<Reg>({ tags: [] })
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [scan, setScan] = useState<{ scan: Scan; verdicts: Verdict[] } | null>(null)
  const [scanning, setScanning] = useState(false)
  const [asking, setAsking] = useState<null | { title: string; changes: string[]; body: object }>(null)
  const [err, setErr] = useState('')
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/tracking?event_id=${eventId}`).then(r => r.json()).then((d: State & { error?: string }) => { if (!live) return; if (d.error) return setErr(d.error); setSt(d); setDraft(JSON.parse(JSON.stringify(d.live))) }).catch(() => { if (live) setErr('Could not load. Reload the page to try again.') })
    return () => { live = false }
  }, [eventId, reload])

  const dirty = useMemo(() => !!st && JSON.stringify(st.live) !== JSON.stringify(draft), [st, draft])
  /** What somebody typed stays on the page unless it was saved, or a newer version went live. */
  async function keepDraft() { const d = await fetch(`/api/events/website-admin/tracking?event_id=${eventId}`).then(r => r.json()).catch(() => null) as (State & { error?: string }) | null; if (d && !d.error) setSt(s => (s ? { ...s, pending: d.pending, versions: d.versions } : d)) }
  async function post(payload: object, ok?: string, keep = false) {
    setAsking(null); setBusy(true)
    const r = await fetch('/api/events/website-admin/tracking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...payload }) }).catch(() => null)
    const d = await r?.json().catch(() => ({})) ?? {}
    setBusy(false)
    setToast({ text: r?.ok ? (d.message ?? ok ?? 'Done.') : (d.error ?? 'Something went wrong. Try again.'), type: r?.ok ? 'success' : 'error' })
    if (r?.ok && !keep) { setNote(''); refresh() } else await keepDraft()
  }
  const how = (body: object) => ({ ...body, base: st?.liveId ?? null, live: !!st?.canApprove })
  async function restore(v: Ver) {
    const r = await fetch('/api/events/website-admin/tracking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'compare', version_id: v.id }) }).catch(() => null), d = await r?.json().catch(() => ({})) ?? {}
    if (!r?.ok || !d.changes?.length) return setToast({ text: d.error ?? (r?.ok ? 'This version is the same as what is live now.' : 'Something went wrong. Try again.'), type: 'error' })
    setAsking({ title: `Restore the list from ${when(v.created_at)}?`, changes: d.changes, body: { action: 'restore', version_id: v.id } })
  }
  async function runScan() {
    setScanning(true)
    const r = await fetch('/api/events/website-admin/tracking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'scan' }) })
    const d = await r.json().catch(() => ({}))
    setScanning(false)
    if (!r.ok) setToast({ text: d.error ?? 'Could not scan.', type: 'error' }); else setScan(d)
  }
  const addFromScan = (v: Verdict) => setDraft(d => d.tags.some(t => t.type === v.type && t.id === v.id) ? d : { tags: [...d.tags, { type: v.type, id: v.id, label: `${TYPES[v.type]?.label ?? v.type} ${v.id}`.slice(0, 60), consent: TYPES[v.type]?.consent ?? 'marketing' }] })
  const setTag = (i: number, patch: Partial<Tag>) => setDraft(d => ({ tags: d.tags.map((t, j) => j === i ? { ...t, ...patch } : t) }))

  if (!st) return <Card padded>{err || 'Loading…'}</Card>
  const unapproved = scan?.verdicts.filter(v => v.status === 'unapproved').length ?? 0
  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      {st.pending && <WaitingCard waits={st.pending} canApprove={st.canApprove} approvers={st.approvers} busy={busy} dirty={dirty} onApprove={() => post({ action: 'publish', version_id: st.pending!.id })} onReject={() => post({ action: 'reject', version_id: st.pending!.id }, 'Rejected.', true)} />}
      <Card padded>
        <div style={{ fontWeight: 700 }}>Tracking</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          The site loads one Tag Manager container (only after a visitor accepts cookies); the analytics and advertising tags live inside it. Here you keep the list of tracking that is <b>approved</b> (which tag, which ID, which cookie category) and check what the live site actually runs against it.
          Anything on the site that is not on the approved list is flagged, and the people chosen under Access are told by the daily check. <b>This tab does not change the site</b>; changes to the tags themselves are still made in Tag Manager. {st.canApprove ? 'You put changes to the list live yourself.' : `You send changes to the list to ${deciders(st.approvers)}.`} Every earlier list can be restored.
          {!st.hasRegister && <div style={{ marginTop: '6px' }}><Badge color="amber">no approved list yet</Badge> Run the check, add what is legitimate, then save: until there is a list, nothing is flagged or alerted.</div>}
        </div>
      </Card>

      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 700 }}>What the live site runs</div>
          <Button variant="teal" onClick={runScan} disabled={scanning}>{scanning ? 'Reading the container…' : scan ? 'Check again' : 'Check now'}</Button>
          {scan && st.hasRegister && <Badge color={unapproved ? 'red' : 'teal'}>{unapproved ? `${unapproved} not approved` : 'everything is approved'}</Badge>}
        </div>
        {scan?.scan.error && <div style={{ fontSize: '13px', color: 'var(--red, #c0392b)', marginTop: '6px' }}>{scan.scan.error}</div>}
        {scan && <>
          <div style={{ fontSize: '12px', color: 'var(--ink3)', margin: '6px 0' }}>Container {scan.scan.containers.join(', ') || '–'} · published version {scan.scan.version ?? '–'} · read {when(scan.scan.scannedAt)}</div>
          {scan.verdicts.map(v => (
            <div key={v.key} style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', padding: '6px 0', borderTop: '1px solid var(--line, #2a3a44)', fontSize: '13px' }}>
              <Badge color={v.status === 'approved' ? 'teal' : v.status === 'unapproved' ? (st.hasRegister ? 'red' : 'amber') : 'grey'}>{v.status === 'approved' ? 'approved' : v.status === 'unapproved' ? 'not approved' : 'not seen'}</Badge>
              <b>{TYPES[v.type]?.label ?? v.type}</b><code>{v.id}</code><span style={{ color: 'var(--ink3)' }}>{v.label ? `${v.label} · ` : ''}{v.detail}</span>
              {v.status === 'unapproved' && !draft.tags.some(t => t.type === v.type && t.id === v.id) && <Button variant="ghost" onClick={() => addFromScan(v)}>Add to approved list</Button>}
            </div>))}
          <div style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '8px', lineHeight: 1.6 }}>
            Also in the container: {scan.scan.customHtml} custom-code tag(s){scan.scan.customHosts.length ? ` that load scripts from ${scan.scan.customHosts.join(', ')}` : ''}; {scan.scan.paused} paused tag(s) that do not run{scan.scan.legacy ? ` (${scan.scan.legacy} are old Universal Analytics)` : ''}. Custom code can do anything, so it is worth a look in Tag Manager.
          </div>
        </>}
      </Card>

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '4px' }}>Approved tracking</div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '8px' }}>The category says when the tag may run: analytics and marketing tags only after the visitor accepts cookies.</div>
        {draft.tags.length === 0 && <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '8px' }}>Nothing approved yet.</div>}
        {draft.tags.map((t, i) => (
          <div key={`${t.type}|${t.id}|${i}`} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '6px 0', alignItems: 'center', borderTop: i ? '1px solid var(--border-light)' : 'none' }}>
            <select aria-label="Kind of tag" style={{ ...inp, flex: '1 1 165px', width: 'auto' }} value={t.type} onChange={e => setTag(i, { type: e.target.value, consent: TYPES[e.target.value]?.consent ?? t.consent })}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
            <input aria-label="ID" style={{ ...inp, flex: '2 1 165px', width: 'auto' }} placeholder={TYPES[t.type]?.hint ?? 'ID'} value={t.id} onChange={e => setTag(i, { id: e.target.value.trim() })} />
            <input aria-label="Name" style={{ ...inp, flex: '2 1 165px', width: 'auto' }} placeholder="Name, e.g. DFS main analytics" value={t.label} onChange={e => setTag(i, { label: e.target.value })} maxLength={60} />
            <select aria-label="Category" style={{ ...inp, flex: '1 1 165px', width: 'auto' }} value={t.consent} onChange={e => setTag(i, { consent: e.target.value as Tag['consent'] })}>{Object.entries(CONSENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <Button variant="ghost" onClick={() => setDraft(d => ({ tags: d.tags.filter((_, j) => j !== i) }))}>Remove</Button>
          </div>))}
        <Button variant="ghost" onClick={() => setDraft(d => ({ tags: [...d.tags, { type: 'ga4', id: '', label: '', consent: 'analytics' }] }))}>Add tag</Button>
      </Card>

      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input style={{ ...inp, flex: 1, minWidth: '220px' }} placeholder="What did you change, and why? (optional note)" value={note} onChange={e => setNote(e.target.value)} />
          <Button variant="teal" disabled={busy || !dirty || !!st.pending} onClick={() => setAsking({ title: st.canApprove ? 'Put this list live?' : 'Send this to an approver?', changes: trackingChanges(st.live as Register, draft as Register), body: { action: 'submit', register: draft, note } })}>{busy ? 'Saving…' : st.canApprove ? 'Save and put live' : 'Send to an approver'}</Button>
          {dirty && <Button variant="ghost" onClick={() => setDraft(JSON.parse(JSON.stringify(st.live)))}>Discard edits</Button>}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '8px' }}>{st.pending ? st.canApprove ? 'First decide about the change that is waiting, at the top of this page.' : 'You can save again once the change that is waiting has been decided.' : st.canApprove ? 'You see what changes before it goes live.' : `${deciders(st.approvers)} decides about it. Until then the list stays as it is.`}</div>
      </Card>

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '8px' }}>Earlier versions of the approved list</div>
        {st.versions.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Nothing saved yet.</div> : st.versions.map(v => (
          <div key={v.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0', flexWrap: 'wrap' }}>
            <Badge color={v.status === 'published' ? 'teal' : v.status === 'pending' ? 'amber' : 'grey'}>{v.status === 'published' ? 'live now' : STATUS[v.status] ?? v.status}</Badge>
            <span>{when(v.created_at)}{v.note ? ` · ${v.note}` : ''}{v.restored_from ? ' · restore' : ''}</span>
            {v.status !== 'published' && v.status !== 'pending' && !st.pending && <Button variant="ghost" disabled={busy} onClick={() => restore(v)}>Restore this version</Button>}
          </div>))}
      </Card>
      {asking && <PutLiveDialog title={asking.title} changes={asking.changes} live={st.canApprove} note={st.canApprove ? 'This is the list the daily check uses. The website itself does not change: tools are added and removed in Tag Manager. You can restore the list of today at any time.' : `Nothing changes until ${deciders(st.approvers)} approves it. EventPilot does not message them.`} onConfirm={() => void post(how(asking.body))} onCancel={() => setAsking(null)} />}
    </div>
  )
}
