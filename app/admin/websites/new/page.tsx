'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Badge, Button, Input, SearchableSelect, Toast } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { CardHead, dim, niceDate, row } from '@/app/components/websites/Attention'

/* "Set up a website": add an edition of a series without an administrator, a code change or a deploy. Choose the event, the folder, the name and the country; someone else approves. */
type Ev = { id: string; name: string; date: string | null; place: string; country: string }
type Vals = { folder: string; place: string; country: string }
type Edition = Vals & { eventId: string; eventName: string | null; archived: boolean }
type Waiting = Vals & { id: string; eventId: string; eventName: string | null; isNew: boolean; before: Vals | null; by: string | null; at: string; own: boolean }
type Data = { series: { key: string; name: string }; ready: boolean; canApprove: boolean; countries: string[]; folders: string[]; events: Ev[]; editions: Edition[]; pending: Waiting[] }
const url = '/api/events/website-admin/new-website'

function Step({ n, title, help, done, waiting, children }: { n: number; title: string; help: string; done: boolean; waiting?: boolean; children?: React.ReactNode }) {
  return (
    <Card padded style={{ overflow: 'visible', opacity: waiting ? 0.6 : 1 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><div style={{ fontWeight: 700 }}>{n}. {title}</div><Badge color={done ? 'teal' : waiting ? 'grey' : 'red'}>{done ? 'Done' : waiting ? 'Later' : 'Needs you'}</Badge></div>
      <div style={{ ...dim, margin: '4px 0 8px' }}>{help}</div>{!waiting && <div style={{ maxWidth: 480 }}>{children}</div>}
    </Card>)
}

export default function SetUpWebsitePage() {
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [reload, setReload] = useState(0)
  const [eventId, setEventId] = useState('')
  const [editing, setEditing] = useState<Edition | null>(null)
  const [link, setLink] = useState('')
  const [found, setFound] = useState<{ folder: string; title: string } | null>(null)
  const [linkError, setLinkError] = useState('')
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

  const clear = () => { setEventId(''); setEditing(null); setLink(''); setFound(null); setLinkError(''); setPlace(''); setCountry('') }
  async function send(payload: object, done?: () => void) {
    if (!d) return
    setBusy(true)
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series: d.series.key, ...payload }) }).catch(() => null)
    const x = await r?.json().catch(() => ({})) ?? {}
    setBusy(false)
    setToast({ text: r?.ok ? (x.message ?? 'Done.') : (x.error ?? 'Something went wrong. Try again.'), type: r?.ok ? 'success' : 'error' })
    if (r?.ok) { done?.(); refresh() }
  }
  const changeLink = (v: string) => { setLink(v); setFound(null); setLinkError('') }
  async function check(value: string, forEvent = eventId) {
    if (!d || !value.trim()) return
    setBusy(true); setFound(null); setLinkError('')
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series: d.series.key, action: 'check', link: value, event_id: forEvent }) }).catch(() => null)
    const x = await r?.json().catch(() => ({})) ?? {}
    setBusy(false)
    if (r?.ok) setFound({ folder: x.folder, title: x.title }); else setLinkError(x.error ?? 'The link could not be checked. Try again.')
  }
  function chooseEvent(id: string) {
    setEventId(id)
    const e = d?.events.find(x => x.id === id); if (!e || !d) return
    setPlace(e.place); setCountry(e.country)
    const words = `${e.place} ${e.country}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    changeLink(((f?: string) => (f ? `https://${d.series.key}${f}` : ''))(d.folders.find(f => f.split('/').filter(Boolean).every(p => p.split('-').every(w => words.includes(w))))))
  }
  function edit(e: Edition) { setEditing(e); setEventId(e.eventId); const l = `https://${d!.series.key}${e.folder}`; changeLink(l); void check(l, e.eventId); setPlace(e.place); setCountry(e.country); window.scrollTo({ top: 0, behavior: 'smooth' }) }

  const same = d && country ? [...d.editions.filter(e => !e.archived), ...d.pending].filter(e => e.eventId !== eventId && e.country === country) : []
  const values = (v: Vals) => `${d!.series.key}${v.folder} · ${v.place} · ${v.country}`

  const steps = [...(editing ? [] : [!!eventId]), !!found, !!found && place.trim().length > 1, !!found && !!country], done = steps.filter(Boolean).length, first = editing ? 0 : 1
  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      <PageHeader eyebrow="Websites" title="Set up a website" description="Add an edition once its website is published. EventPilot does the rest after someone approves it." />
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {err && <Card padded>{err}</Card>}
        {!d && !err && <Card padded>Loading…</Card>}
        {d && !d.ready && <Card padded color="amber"><b>The {d.series.name} series page is not in EventPilot yet.</b><div style={{ ...dim, marginTop: 4 }}>An administrator adds it once. After that, editions can be added here without an administrator.</div></Card>}

        {d?.ready && d.pending.length > 0 && <Card padded>
          <CardHead title="Waiting for approval" />
          {d.pending.map((p, n) => <div key={p.id} style={row(n)}>
            <Badge color="amber">{p.isNew ? 'New' : 'Correction'}</Badge>
            <div style={{ flex: 1, minWidth: 240 }}><div style={{ fontWeight: 700 }}>{p.eventName ?? p.place}</div>
              {p.before && <div style={dim}>Now: {values(p.before)}</div>}<div style={dim}>{p.before ? 'After approval: ' : ''}{values(p)}</div><div style={dim}>Sent by {p.by ?? 'an administrator'}{p.own && '. Someone else has to approve your own request.'}</div></div>
            {!p.own && d.canApprove && <Button variant="teal" disabled={busy} onClick={() => send({ action: 'approve', version_id: p.id })}>Approve</Button>}
            {(p.own || d.canApprove) && <Button variant="ghost" disabled={busy} onClick={() => send({ action: 'reject', version_id: p.id })}>{p.own ? 'Withdraw' : 'Reject'}</Button>}
          </div>)}
        </Card>}

        {d?.ready && <>
          <Card padded>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Badge color={done === steps.length ? 'teal' : 'amber'}>{done}/{steps.length} done</Badge><span style={{ fontWeight: 700, flex: 1 }}>{editing ? `Correct ${d.series.name} ${editing.place}` : `New ${d.series.name} website`}</span>
              {eventId && <Button variant="ghost" disabled={busy} onClick={clear}>Cancel</Button>}<Button variant="teal" disabled={busy || done < steps.length} onClick={() => send({ action: 'submit', event_id: eventId, link: found!.folder, place, country }, clear)}>{busy && found ? 'Sending…' : 'Send for approval'}</Button></div>
            <div style={{ height: 6, borderRadius: 3, background: 'var(--border)', marginTop: 10 }}><div style={{ height: 6, borderRadius: 3, width: `${(100 * done) / steps.length}%`, background: 'var(--teal)' }} /></div>
          </Card>
          {!editing && <Step n={1} title="Event" help="From the Staff Portal. Is an event missing? Add it there first." done={!!eventId}><SearchableSelect options={d.events.map(e => ({ id: e.id, label: e.name, sublabel: niceDate(e.date) }))} value={eventId} onChange={chooseEvent} placeholder="Search events…" /></Step>}
          <Step n={first + 1} title="Website link" help="Paste the link of the published website. Any page of it will do." done={!!found} waiting={!eventId}>
            <form style={{ display: 'flex', gap: 8 }} onSubmit={e => { e.preventDefault(); void check(link) }}><Input aria-label="Website link" placeholder={`https://${d.series.key}/…`} value={link} onChange={e => changeLink(e.target.value)} /><Button type="submit" variant="teal" disabled={busy || !link.trim()}>{busy && !found ? 'Checking…' : 'Check'}</Button></form>
            {linkError && <div role="alert" style={{ ...dim, marginTop: 8 }}><Badge color="red">not ready</Badge> {linkError}</div>}
            {found && <div role="status" style={{ ...dim, marginTop: 8 }}><Badge color="teal">published</Badge> <a href={`https://${d.series.key}${found.folder}`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)' }}>{d.series.key}{found.folder} ↗</a>{found.title && <div>Page title: {found.title}</div>}</div>}
          </Step>
          <Step n={first + 2} title="Name of the edition" help={`Shown after "${d.series.name}" in EventPilot and in the daily email.`} done={!!found && place.trim().length > 1} waiting={!found}><Input aria-label="Name of the edition" value={place} onChange={e => setPlace(e.target.value)} /></Step>
          <Step n={first + 3} title="Country" help="Contacts are counted by this country, as written on the website's forms." done={!!found && !!country} waiting={!found}>
            <SearchableSelect options={d.countries.map(c => ({ id: c, label: c }))} value={country} onChange={setCountry} placeholder="Choose the country…" />
            {same.length > 0 && <div style={{ ...dim, marginTop: 8 }}><Badge color="amber">same country</Badge> {d.series.name} {same.map(e => e.place).join(', ')} is also in {country}. Both show the same contacts until the forms of each website have been checked (Forms, after approval). You can still continue.</div>}
          </Step>
        </>}

        {d?.ready && d.editions.length > 0 && <Card padded>
          <CardHead title={`${d.series.name} websites`} /><div style={dim}>Every active website has its own section in the {d.series.name} daily email.</div>
          {d.editions.map((e, n) => <div key={e.eventId} style={row(n)}>
            <div style={{ flex: 1, minWidth: 240 }}><b>{d.series.name} {e.place}</b><div style={dim}>{values(e)}</div></div><Badge color={e.archived ? 'grey' : 'teal'}>{e.archived ? 'retired' : 'active'}</Badge>
            <Button variant="ghost" href={`/admin/websites/${e.eventId}`}>Manage</Button>
            {!e.archived && <Button variant="ghost" disabled={busy} onClick={() => edit(e)}>Correct</Button>}
            {d.canApprove && (e.archived ? <Button variant="ghost" disabled={busy} onClick={() => send({ action: 'reopen', event_id: e.eventId })}>Make active again</Button>
              : archiving === e.eventId ? <div style={{ flexBasis: '100%', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><span style={dim}>For a website that gets no next edition. It leaves the daily email, its checks stop, and the shared cookie banner and tracking are switched off. The website itself stays online.</span>
                <Button variant="red" disabled={busy} onClick={() => send({ action: 'archive', event_id: e.eventId }, () => setArchiving(''))}>Retire it</Button><Button variant="ghost" onClick={() => setArchiving('')}>Keep it active</Button></div>
              : <Button variant="ghost" disabled={busy} onClick={() => setArchiving(e.eventId)}>Retire</Button>)}
          </div>)}
        </Card>}
      </div>
    </div>
  )
}
