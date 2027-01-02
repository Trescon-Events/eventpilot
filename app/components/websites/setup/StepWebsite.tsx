'use client'
import { useEffect, useState } from 'react'
import { Badge, Button, Card, Input, SearchableSelect } from '@/app/components/ui'
import { Dim, Head, Line, Link2, Row, Title, count, day, days } from './parts'
import type { Setup, WebsiteLook } from './useSetup'

/* Step 1: is this the right website? Everything is filled in from the Staff Portal and the live website; the person changes only what is wrong. */
export type WebsiteForm = { link: string; place: string; country: string; googlePlace: string }
export const ready = (f: WebsiteForm, look: WebsiteLook | null, venue: string) => (!look ? 'Paste the link of the website and press Check.' : f.place.trim().length < 2 ? 'Give the website a name.' : !f.country ? 'Choose the country.' : !venue && f.googlePlace.trim().length < 2 ? 'Write where the event takes place.' : '')

export default function StepWebsite({ setup, form, setForm, look, setLook, locked }: { setup: Setup; form: WebsiteForm; setForm: (f: WebsiteForm) => void; look: WebsiteLook | null; setLook: (l: WebsiteLook | null) => void; locked: boolean }) {
  const { view, send } = setup, v = view!, [busy, setBusy] = useState(!!form.link && !look), [err, setErr] = useState(''), [typedPlace, setTypedPlace] = useState(!!v.first.googlePlace)
  const { event: e, series, now } = v
  const check = (link: string, country: string) => send({ action: 'check', link, country }).then(r => {
    setBusy(false)
    if (!r.ok) { setErr(r.data.error ?? 'The link could not be checked. Try again.'); return null }
    return r.data as unknown as WebsiteLook
  })
  const found = (l: WebsiteLook | null, f: WebsiteForm) => { if (!l) return; setLook(l); if (!typedPlace && l.place.place && l.place.place !== f.googlePlace) setForm({ ...f, googlePlace: l.place.place }) }
  // The link is already known: look at it straight away, once.
  useEffect(() => {
    if (!form.link || look) return
    let alive = true
    const t = setTimeout(() => void check(form.link, form.country).then(l => { if (alive) found(l, form) }), 0)
    return () => { alive = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const site = look ? `${series.key}${look.folder}` : '', changedLive = v.registered && !now.inSetup && !!now.details && (site && site !== now.details.link || form.place.trim() !== now.details.place || form.country !== now.details.country || (!e.venue && form.googlePlace.trim() !== now.details.googlePlace))
  return <>
    <Title sub="EventPilot filled this in from the Staff Portal and the live website. Change only what is wrong.">Is this the right website?</Title>
    <Card padded>
      <Line first name="Event" state={<Badge color="teal">Found</Badge>}>{e.name}</Line>
      <Line name="Dates" state={!e.start ? <Badge color="amber">Not in the Staff Portal yet</Badge> : look && (look.dates === 'same' ? <Badge color="teal">Same on the website</Badge> : look.dates === 'different' ? <Badge color="amber">Different on the website</Badge> : look.dates === 'none' ? <Badge color="grey">Not on the home page</Badge> : null)}>
        {days(e.start, e.end) || 'You can go on. Google is told about the event as soon as the dates are there.'}
        {look?.dates === 'different' && <Dim>The home page says {look.siteDates.slice(0, 2).map(d => day(d)).join(' and ')}. Correct the one that is wrong: the website, or the Staff Portal.</Dim>}</Line>
      <form onSubmit={x => { x.preventDefault(); if (!form.link.trim() || busy) return; setBusy(true); setErr(''); setLook(null); void check(form.link, form.country).then(l => found(l, form)) }}>
        <Line name={<label htmlFor="setup-link">Website</label>} state={busy ? <Badge color="grey">Looking…</Badge> : look ? <Badge color="teal">{look.pages ? `Live, ${count(look.pages, 'page')}` : 'Live'}</Badge> : <Button type="submit" variant="teal" disabled={!form.link.trim() || locked}>Check</Button>}>
          <Input id="setup-link" value={form.link} disabled={locked} placeholder={`https://${series.key}/…`} onChange={x => { setForm({ ...form, link: x.target.value }); setLook(null); setErr('') }} style={{ width: '100%' }} />
          {look && <Dim><Link2 href={`https://${site}`}>{site}</Link2>{look.title ? ` “${look.title}”` : ''}</Dim>}{err && <Dim role="alert">{err}</Dim>}</Line>
      </form>
      <Line name="Website code" state={now.code ? <Badge color="teal">Found</Badge> : <Badge color="grey">Not connected</Badge>}>{now.code ?? 'EventPilot can’t open the code of this website yet. Nothing in this setup needs it.'}</Line>
    </Card>
    <Card padded style={{ overflow: 'visible' }}>
      <Line first name={<label htmlFor="setup-place">Name of this website</label>}><div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><span style={{ whiteSpace: 'nowrap' }}>{series.name}</span><Input id="setup-place" value={form.place} disabled={locked} maxLength={60} onChange={x => setForm({ ...form, place: x.target.value })} style={{ flex: 1, minWidth: 0 }} /></div><Dim>EventPilot uses this name in its lists, tasks and emails. Visitors don’t see it.</Dim></Line>
      <Line name="Country"><SearchableSelect ariaLabel="Country" options={v.countries.map(c => ({ id: c, label: c }))} value={form.country} onChange={country => { const f = { ...form, country }; setForm(f); if (look && !typedPlace) void check(form.link, country).then(l => found(l, f)) }} placeholder="Choose the country…" disabled={locked} /><Dim>Every form on the website carries a country. EventPilot counts the people who fill in a form with this country as contacts of this website.</Dim></Line>
      <Line name={e.venue ? 'Where it takes place' : <label htmlFor="setup-google">Where it takes place</label>} state={e.venue ? <Badge color="teal">From the event</Badge> : !typedPlace && form.googlePlace ? <Badge color="purple">Suggested</Badge> : null}>
        {e.venue ? <>{e.venue}<Dim>This is the venue of the event in EventPilot. Google is told the same.</Dim></>
          : <><Input id="setup-google" value={form.googlePlace} disabled={locked} maxLength={120} placeholder="Jakarta, Indonesia" onChange={x => { setTypedPlace(true); setForm({ ...form, googlePlace: x.target.value }) }} style={{ width: '100%' }} /><Dim>City and country are enough until the venue is confirmed. Google shows this to visitors.</Dim></>}</Line>
    </Card>
    {changedLive && <Card padded color="amber"><Head title="This website is already live in EventPilot" /><Dim>When you continue, your change here is used straight away.</Dim></Card>}
    {locked && !v.canEdit && <Row><Dim>An approver of {series.name} does this setup. You can look at every step.</Dim></Row>}
  </>
}
