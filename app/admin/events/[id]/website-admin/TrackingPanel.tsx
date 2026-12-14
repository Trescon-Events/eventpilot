'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'

/* Tracking tab: (1) what the live site's Tag Manager container runs, compared with (2) the approved register the team keeps here. Nothing on the site is changed from this tab:
   approving only decides what the daily check treats as expected. Every change needs an approver and is kept as a version that can be restored. */

type Tag = { type: string; id: string; label: string; consent: 'necessary' | 'analytics' | 'marketing'; note?: string }
type Reg = { tags: Tag[] }
type Ver = { id: string; status: string; note: string | null; created_at: string; published_at: string | null; restored_from: string | null }
type State = { canApprove: boolean; hasRegister: boolean; live: Reg; pending: null | { id: string; note: string | null; created_at: string; register: Reg }; versions: Ver[] }
type Verdict = { key: string; type: string; id: string; status: 'approved' | 'unapproved' | 'not_seen'; detail: string; label?: string; consent?: Tag['consent'] }
type Scan = { scannedAt: string; containers: string[]; customHtml: number; customHosts: string[]; paused: number; legacy: number; version: string | null; error?: string }

const TYPES: Record<string, { label: string; consent: Tag['consent']; hint: string }> = {
  gtm: { label: 'Tag Manager container', consent: 'analytics', hint: 'GTM-XXXXXXX' }, ga4: { label: 'Google Analytics 4', consent: 'analytics', hint: 'G-XXXXXXXXXX' },
  google_ads: { label: 'Google Ads', consent: 'marketing', hint: 'AW-1234567890' }, linkedin: { label: 'LinkedIn Insight', consent: 'marketing', hint: 'partner ID' },
  meta: { label: 'Meta (Facebook) pixel', consent: 'marketing', hint: 'pixel ID' }, clarity: { label: 'Microsoft Clarity', consent: 'analytics', hint: 'project ID' },
  hubspot: { label: 'HubSpot tracking', consent: 'marketing', hint: 'portal ID' }, other: { label: 'Other', consent: 'marketing', hint: 'host or ID' },
}
const CONSENT: Record<Tag['consent'], string> = { necessary: 'Necessary (always on)', analytics: 'Analytics (after Accept)', marketing: 'Marketing (after Accept)' }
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
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/tracking?event_id=${eventId}`).then(r => r.json()).then((d: State & { error?: string }) => { if (!live || d.error) return; setSt(d); setDraft(JSON.parse(JSON.stringify(d.live))) }).catch(() => {})
    return () => { live = false }
  }, [eventId, reload])

  const dirty = useMemo(() => !!st && JSON.stringify(st.live) !== JSON.stringify(draft), [st, draft])
  async function post(payload: object, ok?: string) {
    setBusy(true)
    const r = await fetch('/api/events/website-admin/tracking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...payload }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setToast({ text: r.ok ? (d.message ?? ok ?? 'Done.') : (d.error ?? 'Something went wrong.'), type: r.ok ? 'success' : 'error' })
    if (r.ok) setNote('')
    refresh()
    return r.ok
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

  if (!st) return <Card padded>Loading…</Card>
  const unapproved = scan?.verdicts.filter(v => v.status === 'unapproved').length ?? 0
  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <Card padded>
        <div style={{ fontWeight: 700 }}>Tracking</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          The site loads one Tag Manager container (only after a visitor accepts cookies); the analytics and advertising tags live inside it. Here you keep the list of tracking that is <b>approved</b> (which tag, which ID, which cookie category) and check what the live site actually runs against it.
          Anything on the site that is not on the approved list is flagged, and the people chosen under Access are told by the daily check. <b>This tab does not change the site</b>; changes to the tags themselves are still made in Tag Manager. Every change to the list needs an approver and can be restored.
          {!st.hasRegister && <div style={{ marginTop: '6px' }}><Badge color="amber">no approved list yet</Badge> Run the check, approve what is legitimate, then save: until a list is approved nothing is flagged or alerted.</div>}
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

      {st.pending && (
        <Card padded>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge color="amber">waiting for approval</Badge><span style={{ fontSize: '13px' }}>Saved {when(st.pending.created_at)}{st.pending.note ? `: ${st.pending.note}` : ''} · {st.pending.register.tags.length} tag(s)</span>
            {st.canApprove ? <>
              <Button variant="teal" disabled={busy} onClick={() => post({ action: 'publish', version_id: st.pending!.id })}>Approve</Button>
              <Button variant="ghost" disabled={busy} onClick={() => post({ action: 'reject', version_id: st.pending!.id }, 'Rejected.')}>Reject</Button>
            </> : <span style={{ fontSize: '13px', color: 'var(--ink3)' }}>An approver for this site needs to approve it.</span>}
          </div>
        </Card>)}

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '4px' }}>Approved tracking</div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '8px' }}>The category says when the tag may run: analytics and marketing tags only after the visitor accepts cookies.</div>
        {draft.tags.length === 0 && <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '8px' }}>Nothing approved yet.</div>}
        {draft.tags.map((t, i) => (
          <div key={`${t.type}|${t.id}|${i}`} style={{ display: 'grid', gridTemplateColumns: '170px 1.2fr 1.4fr 190px auto', gap: '8px', marginBottom: '6px', alignItems: 'center' }}>
            <select style={inp} value={t.type} onChange={e => setTag(i, { type: e.target.value, consent: TYPES[e.target.value]?.consent ?? t.consent })}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
            <input style={inp} placeholder={TYPES[t.type]?.hint ?? 'ID'} value={t.id} onChange={e => setTag(i, { id: e.target.value.trim() })} />
            <input style={inp} placeholder="Name, e.g. DFS main analytics" value={t.label} onChange={e => setTag(i, { label: e.target.value })} maxLength={60} />
            <select style={inp} value={t.consent} onChange={e => setTag(i, { consent: e.target.value as Tag['consent'] })}>{Object.entries(CONSENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <Button variant="ghost" onClick={() => setDraft(d => ({ tags: d.tags.filter((_, j) => j !== i) }))}>Remove</Button>
          </div>))}
        <Button variant="ghost" onClick={() => setDraft(d => ({ tags: [...d.tags, { type: 'ga4', id: '', label: '', consent: 'analytics' }] }))}>Add tag</Button>
      </Card>

      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input style={{ ...inp, flex: 1, minWidth: '220px' }} placeholder="What did you change, and why? (optional note)" value={note} onChange={e => setNote(e.target.value)} />
          <Button variant="teal" disabled={busy || !dirty} onClick={() => post({ action: 'submit', register: draft, note })}>{busy ? 'Saving…' : 'Save for approval'}</Button>
          {dirty && <Button variant="ghost" onClick={() => setDraft(JSON.parse(JSON.stringify(st.live)))}>Discard edits</Button>}
        </div>
      </Card>

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '8px' }}>Earlier versions of the approved list</div>
        {st.versions.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Nothing saved yet.</div> : st.versions.map(v => (
          <div key={v.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0', flexWrap: 'wrap' }}>
            <Badge color={v.status === 'published' ? 'teal' : v.status === 'pending' ? 'amber' : 'grey'}>{v.status === 'published' ? 'approved (current)' : v.status}</Badge>
            <span>{when(v.created_at)}{v.note ? ` · ${v.note}` : ''}{v.restored_from ? ' · restore' : ''}</span>
            {v.status !== 'published' && v.status !== 'pending' && <Button variant="ghost" disabled={busy} onClick={() => post({ action: 'restore', version_id: v.id })}>Restore this version</Button>}
          </div>))}
      </Card>
    </div>
  )
}
