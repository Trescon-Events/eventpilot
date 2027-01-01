'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'

/* Traffic alerts tab: thresholds for the daily "web-visit" check. Saved straight away (low risk), kept as versions. "Try these thresholds" shows the last 8 days from Google Analytics
   and which alerts the numbers on screen would have raised, without sending anything. */

type Settings = { enabled: boolean; min_avg_sessions: number; drop: { on: boolean; below_percent: number }; spike: { on: boolean; above_percent: number }; leads: { on: boolean; event_name: string; below_percent: number; min_avg: number } }
type Ver = { id: string; status: string; note: string | null; created_at: string; restored_from: string | null }
type Preview = { host: string; days: { date: string; sessions: number; leads: number }[]; alerts: { key: string; text: string }[]; avgSessions: number; avgLeads: number }

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const day = (d: string) => `${d.slice(6, 8)}/${d.slice(4, 6)}`
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const inp: React.CSSProperties = { width: '90px', padding: '6px 8px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' }
const DEFAULTS: Settings = { enabled: false, min_avg_sessions: 30, drop: { on: true, below_percent: 50 }, spike: { on: true, above_percent: 300 }, leads: { on: true, event_name: 'generate_lead', below_percent: 30, min_avg: 2 } }

export default function VisitAlertsPanel({ eventId }: { eventId: string }) {
  const [live, setLive] = useState<Settings | null>(null)
  const [saved, setSaved] = useState(false)
  const [start, setStart] = useState<string | null>(null)   // the alerts hold until this day: the cookie banner went on less than 30 days ago
  const [versions, setVersions] = useState<Ver[]>([])
  const [draft, setDraft] = useState<Settings>(DEFAULTS)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [prev, setPrev] = useState<Preview | null>(null)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/visit-alerts?event_id=${eventId}`).then(r => r.json()).then(d => { if (!alive || d.error) return; setLive(d.settings); setSaved(d.saved); setStart(d.start ?? null); setVersions(d.versions ?? []); setDraft(JSON.parse(JSON.stringify(d.settings))) }).catch(() => {})
    return () => { alive = false }
  }, [eventId, reload])

  const dirty = useMemo(() => !!live && JSON.stringify(live) !== JSON.stringify(draft), [live, draft])
  async function post(payload: object, okText?: string) {
    setBusy(true)
    const r = await fetch('/api/events/website-admin/visit-alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...payload }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    return { ok: r.ok, d, msg: r.ok ? (d.message ?? okText ?? 'Done.') : (d.error ?? 'Something went wrong.') }
  }
  async function save(payload: object) { const x = await post(payload); setToast({ text: x.msg, type: x.ok ? 'success' : 'error' }); if (x.ok) { setNote(''); refresh() } }
  async function tryIt() { const x = await post({ action: 'preview', settings: draft }); if (!x.ok) { setToast({ text: x.msg, type: 'error' }); return } setPrev(x.d) }
  const num = (v: string) => (v === '' ? 0 : Number(v.replace(/[^0-9]/g, '')))
  const set = (patch: Partial<Settings>) => setDraft(d => ({ ...d, ...patch }))

  if (!live) return <Card padded>Loading…</Card>
  const row: React.CSSProperties = { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderTop: '1px solid var(--line, #2a3a44)', fontSize: '13px' }
  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 700 }}>Traffic alerts</div>
          <Badge color={live.enabled ? 'teal' : 'grey'}>{live.enabled ? 'on' : saved ? 'off' : 'not set up'}</Badge>
        </div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          Every morning EventPilot compares <b>yesterday&apos;s visits</b> (and form leads) with the <b>average of the same weekday over the previous 4 weeks</b> (so a quiet Sunday isn&apos;t judged against busy weekdays) and tells the people chosen under Access if a threshold below is crossed. Figures come from Google Analytics and only count visitors who accepted cookies, so they are lower than real traffic, but the comparison with the site&apos;s own average still holds. Nothing here changes the website.
        </div>
      </Card>

      {(!saved || (live.enabled && start)) && <Card padded color={saved ? undefined : 'amber'}>
        <div style={{ fontWeight: 700 }}>{saved ? `Switched on, first comparison on ${longDay(start!)}` : 'Should EventPilot warn you about sharp changes?'}</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          {start ? <>The cookie banner went on recently, so visits before and after it cannot be compared fairly. {saved ? <>Until then no alerts are sent.</> : <>Press Switch on now and the alerts begin on <b>{longDay(start)}</b>, with nothing more to do. If nobody decides, the people under Access are reminded that day.</>}</> : <>The suggested settings below are fine to start with. The people under Access get the alerts, each with what to do.</>}
        </div>
        {!saved && <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
          <Button variant="teal" disabled={busy} onClick={() => save({ action: 'save', settings: { ...draft, enabled: true }, note: 'Switched on' })}>Switch on</Button>
          <Button variant="ghost" disabled={busy} onClick={() => save({ action: 'save', settings: { ...draft, enabled: false }, note: 'Not needed for this website' })}>Not needed</Button>
        </div>}
      </Card>}

      <Card padded>
        <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', fontWeight: 600 }}>
          <input type="checkbox" checked={draft.enabled} onChange={e => set({ enabled: e.target.checked })} /> Send these alerts every day
        </label>
        <div style={row}>
          <span>Ignore the comparison while the usual figure for that weekday is below</span><input style={inp} value={draft.min_avg_sessions} onChange={e => set({ min_avg_sessions: num(e.target.value) })} /><span>visits a day (too small to judge).</span>
        </div>
        <div style={row}>
          <label><input type="checkbox" checked={draft.drop.on} onChange={e => set({ drop: { ...draft.drop, on: e.target.checked } })} /> Visits fell:</label>
          <span>yesterday below</span><input style={inp} value={draft.drop.below_percent} onChange={e => set({ drop: { ...draft.drop, below_percent: num(e.target.value) } })} /><span>% of the usual figure for that weekday.</span>
        </div>
        <div style={row}>
          <label><input type="checkbox" checked={draft.spike.on} onChange={e => set({ spike: { ...draft.spike, on: e.target.checked } })} /> Visits jumped:</label>
          <span>yesterday above</span><input style={inp} value={draft.spike.above_percent} onChange={e => set({ spike: { ...draft.spike, above_percent: num(e.target.value) } })} /><span>% of the usual figure (a campaign worked, or something odd is happening).</span>
        </div>
        <div style={row}>
          <label><input type="checkbox" checked={draft.leads.on} onChange={e => set({ leads: { ...draft.leads, on: e.target.checked } })} /> Form leads fell:</label>
          <span>event</span><input style={{ ...inp, width: '130px' }} value={draft.leads.event_name} onChange={e => set({ leads: { ...draft.leads, event_name: e.target.value.trim() } })} />
          <span>yesterday below</span><input style={inp} value={draft.leads.below_percent} onChange={e => set({ leads: { ...draft.leads, below_percent: num(e.target.value) } })} /><span>% of the usual figure, once that is at least</span><input style={inp} value={draft.leads.min_avg} onChange={e => set({ leads: { ...draft.leads, min_avg: num(e.target.value) } })} /><span>a day.</span>
        </div>
        <div style={{ ...row, gap: '10px' }}>
          <input style={{ ...inp, width: 'auto', flex: 1, minWidth: '200px' }} placeholder="What did you change? (optional note)" value={note} onChange={e => setNote(e.target.value)} />
          <Button variant="ghost" onClick={tryIt} disabled={busy}>Try these thresholds on yesterday</Button>
          <Button variant="teal" disabled={busy || !dirty} onClick={() => save({ action: 'save', settings: draft, note })}>{busy ? 'Working…' : 'Save'}</Button>
          {dirty && <Button variant="ghost" onClick={() => setDraft(JSON.parse(JSON.stringify(live)))}>Discard edits</Button>}
        </div>
      </Card>

      {prev && (
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: '6px' }}>Last 8 days on {prev.host}</div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', fontSize: '12px' }}>
            {prev.days.map(d => <div key={d.date} style={{ border: '1px solid var(--line, #2a3a44)', borderRadius: '8px', padding: '6px 10px' }}><div style={{ color: 'var(--ink3)' }}>{day(d.date)}</div><div><b>{d.sessions}</b> visits</div><div>{d.leads} leads</div></div>)}
          </div>
          <div style={{ fontSize: '13px', marginTop: '8px', lineHeight: 1.6 }}>
            Usual figure for yesterday&apos;s weekday (average of the same weekday over the previous 4 weeks): {Math.round(prev.avgSessions)} visits, {prev.avgLeads.toFixed(1)} leads a day.
            {prev.alerts.length === 0 ? <div><Badge color="teal">no alert</Badge> With these thresholds, yesterday would not have raised an alert.</div> : prev.alerts.map(a => <div key={a.key}><Badge color="amber">would alert</Badge> {a.text}</div>)}
          </div>
        </Card>)}

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '8px' }}>Earlier versions</div>
        {versions.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Nothing saved yet.</div> : versions.map((v, i) => (
          <div key={v.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0', flexWrap: 'wrap' }}>
            <Badge color={v.status === 'published' ? 'teal' : 'grey'}>{v.status === 'published' ? 'current' : v.status}</Badge>
            <span>{when(v.created_at)}{v.note ? ` · ${v.note}` : ''}{v.restored_from ? ' · restore' : ''}</span>
            {i > 0 && v.status !== 'published' && <Button variant="ghost" disabled={busy} onClick={() => save({ action: 'restore', version_id: v.id })}>Restore this version</Button>}
          </div>))}
      </Card>
    </div>
  )
}
