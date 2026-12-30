'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Badge, Button, Input, SearchableSelect, Toast } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'

/* "Set up a website": add an edition of a series without an administrator, a code change or a deploy. Choose the event, the folder, the name and the country; someone else approves. */
type Ev = { id: string; name: string; date: string | null; place: string; country: string }
type Vals = { folder: string; place: string; country: string }
type Edition = Vals & { eventId: string; eventName: string | null; archived: boolean }
type Waiting = Vals & { id: string; eventId: string; eventName: string | null; isNew: boolean; before: Vals | null; by: string | null; at: string; own: boolean }
type Data = { series: { key: string; name: string }; ready: boolean; canApprove: boolean; countries: string[]; folders: string[]; events: Ev[]; editions: Edition[]; pending: Waiting[] }
const OTHER = '__other__'
const dim: React.CSSProperties = { fontSize: '13px', color: 'var(--ink3)', lineHeight: 1.6 }
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'no date yet')
const url = '/api/events/website-admin/new-website'

function Step({ n, title, help, children }: { n: number; title: string; help: string; children: React.ReactNode }) {
  return <div style={{ display: 'grid', gap: '6px' }}><div style={{ fontWeight: 600, fontSize: '14px' }}>{n}. {title}</div><div style={dim}>{help}</div><div style={{ maxWidth: '460px' }}>{children}</div></div>
}

export default function SetUpWebsitePage() {
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [reload, setReload] = useState(0)
  const [eventId, setEventId] = useState('')
  const [editing, setEditing] = useState<Edition | null>(null)
  const [pick, setPick] = useState('')
  const [typed, setTyped] = useState('')
  const [place, setPlace] = useState('')
  const [country, setCountry] = useState('')
  const [archiving, setArchiving] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const refresh = useCallback(() => setReload(n => n + 1), [])
  useEffect(() => {
    let alive = true
    fetch(url).then(r => r.json()).then(x => { if (!alive) return; if (x.error) setErr(x.error); else { setErr(''); setD(x) } }).catch(() => { if (alive) setErr('Could not load. Reload the page to try again.') })
    return () => { alive = false }
  }, [reload])

  const clear = () => { setEventId(''); setEditing(null); setPick(''); setTyped(''); setPlace(''); setCountry('') }
  async function send(payload: object, done?: () => void) {
    if (!d) return
    setBusy(true)
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series: d.series.key, ...payload }) }).catch(() => null)
    const x = await r?.json().catch(() => ({})) ?? {}
    setBusy(false)
    setToast({ text: r?.ok ? (x.message ?? 'Done.') : (x.error ?? 'Something went wrong. Try again.'), type: r?.ok ? 'success' : 'error' })
    if (r?.ok) { done?.(); refresh() }
  }
  function chooseEvent(id: string) {
    setEventId(id)
    const e = d?.events.find(x => x.id === id); if (!e || !d) return
    setPlace(e.place); setCountry(e.country)
    const words = `${e.place} ${e.country}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    setPick(d.folders.find(f => f.split('/').filter(Boolean).every(p => p.split('-').every(w => words.includes(w)))) ?? ''); setTyped('')
  }
  function edit(e: Edition) { setEditing(e); setEventId(e.eventId); setPick(OTHER); setTyped(`${d!.series.key}${e.folder}`); setPlace(e.place); setCountry(e.country); window.scrollTo({ top: 0, behavior: 'smooth' }) }

  const folder = pick === OTHER ? typed.trim() : pick
  const same = d && country ? [...d.editions.filter(e => !e.archived), ...d.pending].filter(e => e.eventId !== eventId && e.country === country) : []
  const values = (v: Vals) => `${d!.series.key}${v.folder} · ${v.place} · ${v.country}`

  return (
    <div style={{ padding: '24px', maxWidth: '900px' }}>
      <PageHeader eyebrow="Websites" title="Set up a website" backHref="/admin/websites" backLabel="All websites" description="Add an edition of an event series. Nothing changes until an approver approves it." />
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      <div style={{ display: 'grid', gap: '16px', marginTop: '16px' }}>
        {err && <Card padded>{err}</Card>}
        {!d && !err && <Card padded>Loading…</Card>}
        {d && !d.ready && <Card padded><b>The {d.series.name} series page is not in EventPilot yet.</b><div style={{ ...dim, marginTop: '4px' }}>An administrator adds it once. After that, editions can be added here without an administrator.</div></Card>}

        {d?.ready && d.pending.length > 0 && <Card padded>
          <div style={{ fontWeight: 700, marginBottom: '6px' }}>Waiting for approval</div>
          {d.pending.map(p => <div key={p.id} style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--border-light)' }}>
            <div style={{ flex: 1, minWidth: '260px' }}><b>{p.eventName ?? p.place}</b> <Badge color="amber">{p.isNew ? 'new website' : 'correction'}</Badge>
              {p.before && <div style={dim}>Now: {values(p.before)}</div>}<div style={dim}>{p.before ? 'After approval: ' : ''}{values(p)}</div><div style={dim}>Sent by {p.by ?? 'an administrator'}</div></div>
            {p.own ? <span style={dim}>Someone else has to approve your own request.</span> : d.canApprove && <Button variant="teal" disabled={busy} onClick={() => send({ action: 'approve', version_id: p.id })}>Approve</Button>}
            {(p.own || d.canApprove) && <Button variant="ghost" disabled={busy} onClick={() => send({ action: 'reject', version_id: p.id })}>{p.own ? 'Withdraw' : 'Reject'}</Button>}
          </div>)}
        </Card>}

        {d?.ready && <Card padded>
          <div style={{ fontWeight: 700, marginBottom: '14px' }}>{editing ? `Correct ${d.series.name} ${editing.place}` : `New ${d.series.name} website`}</div>
          <div style={{ display: 'grid', gap: '20px' }}>
            {!editing && <Step n={1} title="Event" help="From the Staff Portal. Is an event missing? Add it there first."><SearchableSelect options={d.events.map(e => ({ id: e.id, label: e.name, sublabel: day(e.date) }))} value={eventId} onChange={chooseEvent} placeholder="Search events…" /></Step>}
            {eventId && <>
              <Step n={editing ? 1 : 2} title="Website address" help="The edition's own folder. The website has to be published first.">
                <SearchableSelect options={[...d.folders.map(f => ({ id: f, label: d.series.key + f })), { id: OTHER, label: 'Another address…' }]} value={pick} onChange={setPick} placeholder="Choose the address…" />
                {pick === OTHER && <div style={{ marginTop: '8px' }}><Input aria-label="Website address" placeholder={`${d.series.key}/vietnam/`} value={typed} onChange={e => setTyped(e.target.value)} /></div>}
              </Step>
              <Step n={editing ? 2 : 3} title="Name of the edition" help={`Shown after "${d.series.name}" in EventPilot and in the daily email.`}><Input aria-label="Name of the edition" value={place} onChange={e => setPlace(e.target.value)} /></Step>
              <Step n={editing ? 3 : 4} title="Country" help="Contacts are counted by this country, as written on the website's forms.">
                <SearchableSelect options={d.countries.map(c => ({ id: c, label: c }))} value={country} onChange={setCountry} placeholder="Choose the country…" />
                {same.length > 0 && <div style={{ ...dim, marginTop: '8px' }}><Badge color="amber">same country</Badge> {d.series.name} {same.map(e => e.place).join(', ')} is also in {country}. Until the forms name the edition, both will show the same contacts. You can still continue.</div>}
              </Step>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <Button variant="teal" disabled={busy || !folder || !place.trim() || !country} onClick={() => send({ action: 'submit', event_id: eventId, folder, place, country }, clear)}>{busy ? 'Checking…' : 'Send for approval'}</Button>
                <Button variant="ghost" disabled={busy} onClick={clear}>Cancel</Button>
              </div>
            </>}
          </div>
        </Card>}

        {d?.ready && d.editions.length > 0 && <Card padded>
          <div style={{ fontWeight: 700 }}>{d.series.name} websites</div>
          <div style={{ ...dim, marginBottom: '6px' }}>Every active website has its own section in the {d.series.name} daily email.</div>
          {d.editions.map(e => <div key={e.eventId} style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--border-light)' }}>
            <div style={{ flex: 1, minWidth: '260px' }}><b>{d.series.name} {e.place}</b> <Badge color={e.archived ? 'grey' : 'teal'}>{e.archived ? 'archived' : 'active'}</Badge><div style={dim}>{values(e)}</div></div>
            <Button variant="ghost" href={`/admin/websites/${e.eventId}`}>Manage</Button>
            {!e.archived && <Button variant="ghost" disabled={busy} onClick={() => edit(e)}>Correct</Button>}
            {d.canApprove && (e.archived ? <Button variant="ghost" disabled={busy} onClick={() => send({ action: 'reopen', event_id: e.eventId })}>Make active again</Button>
              : archiving === e.eventId ? <div style={{ flexBasis: '100%', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}><span style={dim}>It leaves the daily email, its checks stop, and the shared cookie banner and tracking are switched off. The website itself stays online.</span>
                <Button variant="red" disabled={busy} onClick={() => send({ action: 'archive', event_id: e.eventId }, () => setArchiving(''))}>Archive it</Button><Button variant="ghost" onClick={() => setArchiving('')}>Keep it active</Button></div>
              : <Button variant="ghost" disabled={busy} onClick={() => setArchiving(e.eventId)}>Archive</Button>)}
          </div>)}
        </Card>}
      </div>
    </div>
  )
}
