'use client'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button, Card, SearchableSelect } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, field, Label, ListInput, Many, small } from '@/app/components/smart-data/kit'
import { HAS, PURPOSE_LABEL, SENIORITIES, SIZES, summary, USE_LABEL } from '@/app/lib/smart-data/summary'

type Ev = { kind: 'event' | 'umbrella'; id: string; name: string; start: string | null; past: boolean }
type Options = { events: Ev[]; categories: { l1: string; l2: string }[]; error?: string }
type CompanyList = { use: string; rows: Record<string, string>[] }

export default function NewRequestPage() { return <Suspense><Form /></Suspense> }

function Form() {
  const router = useRouter(), wantedEvent = useSearchParams().get('event')
  const [o, setO] = useState<Options | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [review, setReview] = useState(false), [past, setPast] = useState(false)
  const [name, setName] = useState(''), [event, setEvent] = useState(''), [noEvent, setNoEvent] = useState(false), [reason, setReason] = useState(''), [purpose, setPurpose] = useState('')
  const [has, setHas] = useState<string[]>([]), [directory, setDirectory] = useState(''), [description, setDescription] = useState('')
  const [l1, setL1] = useState<string[]>([]), [l2, setL2] = useState<string[]>([]), [titles, setTitles] = useState<string[]>([]), [seniorities, setSeniorities] = useState<string[]>([]), [countries, setCountries] = useState<string[]>([]), [sizes, setSizes] = useState<string[]>([])
  const [people, setPeople] = useState<Record<string, string>[]>([]), [companies, setCompanies] = useState<CompanyList[]>([]), [use, setUse] = useState(''), [files, setFiles] = useState<File[]>([])
  const [wanted, setWanted] = useState(''), [neededBy, setNeededBy] = useState(''), [phones, setPhones] = useState(false), [notes, setNotes] = useState('')

  useEffect(() => { void api<Options>('/api/smart-data/options').then(r => {
    if (r.error) return setErr(r.error)
    setO(r)
    const e = r.events.find(x => x.id === wantedEvent)
    if (e) { setEvent(`${e.kind}:${e.id}`); setPast(e.past) }
  }) }, [wantedEvent])
  const events = useMemo(() => (o?.events ?? []).filter(e => past || !e.past).map(e => ({ id: `${e.kind}:${e.id}`, label: e.name, sublabel: `${e.kind === 'umbrella' ? 'Umbrella event, ' : ''}${e.start ? e.start.split('-').reverse().join('/') : 'no dates yet'}` })), [o, past])
  const allL1 = [...new Set((o?.categories ?? []).map(c => c.l1))], allL2 = (o?.categories ?? []).filter(c => !l1.length || l1.includes(c.l1)).map(c => c.l2)
  const brief = { has, directory: has.includes('directory') ? directory.trim() : '', description: description.trim(), l1, l2, titles, seniorities, countries, sizes }
  const total = (u: string) => companies.filter(c => c.use === u).reduce((a, c) => a + c.rows.length, 0)
  const lines = summary({ event: noEvent ? 'no particular event' : o?.events.find(e => event === `${e.kind}:${e.id}`)?.name ?? '', purpose, brief, wanted: Number(wanted) || null, neededBy: neededBy || null, wantsPhone: phones, people: people.length, companies: { at: total('at'), exclude: total('exclude'), similar: total('similar') } })
  const problem = !name.trim() ? 'Give the request a name.' : noEvent ? (reason.trim() ? '' : 'Say why there is no event.') : !event ? 'Choose the event.' : ''
  const nothing = !people.length && !companies.length && !files.length && !brief.directory && !brief.description && !titles.length && !l1.length && !l2.length
  const stop = problem || (!purpose ? 'Choose what the data is for.' : !has.length ? 'Say what you have.' : nothing ? 'Add a list, a link or a description, so we know who to look for.' : '')

  async function submit() {
    setBusy(true); setErr('')
    const [kind, id] = event.split(':')
    const r = await api<{ id: string }>('/api/smart-data/requests', { name, purpose, eventId: !noEvent && kind === 'event' ? id : null, umbrellaId: !noEvent && kind === 'umbrella' ? id : null, noEventReason: noEvent ? reason : null, brief, wanted: wanted || null, neededBy: neededBy || null, wantsPhone: phones, notes, people, companies })
    if (r.error) { setErr(r.error); setBusy(false); return }
    const failed: string[] = []
    for (const f of files) {
      const form = new FormData(); form.set('file', f)
      const x = await fetch(`/api/smart-data/requests/${r.id}/files`, { method: 'POST', body: form }).then(y => y.json()).catch(() => ({ error: 'No connection' }))
      if (x.error) failed.push(f.name)
    }
    router.push(`/smart-data/requests/${r.id}${failed.length ? `?files=${encodeURIComponent(failed.join(', '))}` : ''}`)
  }

  if (!o) return <div><PageHeader eyebrow="Smart Data" title="New data request" /><div style={{ padding: 24 }}><Err>{err}</Err>{!err && <Card padded>Loading…</Card>}</div></div>
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="New data request" description="Tell the Data Research Team who you need. You approve the list before any money is spent, and the contacts before they go to HubSpot." />
      <div style={{ padding: 24, maxWidth: 860, display: 'grid', gap: 14 }}>
        {!review ? <>
          <Card padded><div style={{ display: 'grid', gap: 16 }}>
            <Label text="Name" hint="Something you will recognise later, such as Banking CIOs, India."><input style={field} value={name} maxLength={120} onChange={e => setName(e.target.value)} /></Label>
            <Label text="Event" hint="Only events already in EventPilot. To add one, use Staff Portal.">
              {!noEvent && <SearchableSelect options={events} value={event} onChange={setEvent} placeholder="Search events…" />}
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', ...small }}>
                {!noEvent && <label><input type="checkbox" checked={past} onChange={e => setPast(e.target.checked)} /> Show past events</label>}
                <label><input type="checkbox" checked={noEvent} onChange={e => setNoEvent(e.target.checked)} /> No event, this is general data</label>
              </div>
              {noEvent && <input style={field} value={reason} placeholder="Why is there no event?" onChange={e => setReason(e.target.value)} />}
            </Label>
            <Label text="What is it for?"><select style={field} value={purpose} onChange={e => setPurpose(e.target.value)}><option value="">Choose…</option>{Object.entries(PURPOSE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label>
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 16 }}>
            <Label text="What do you have?" hint="Choose all that apply."><div style={{ display: 'grid', gap: 6, fontSize: 13 }}>{Object.entries(HAS).map(([k, v]) => <label key={k}><input type="checkbox" checked={has.includes(k)} onChange={e => setHas(e.target.checked ? [...has, k] : has.filter(x => x !== k))} /> {v}</label>)}</div></Label>
            {has.includes('directory') && <Label text="Directory link"><input style={field} type="url" value={directory} placeholder="https://" onChange={e => setDirectory(e.target.value)} /></Label>}
            {(has.includes('linkedin') || has.includes('file')) && <Label text="People" hint="LinkedIn links, or a sheet with names and companies.">
              {people.length > 0 && <div style={{ fontSize: 13 }}>{people.length.toLocaleString('en-GB')} people added. <button type="button" style={{ ...field, padding: '2px 8px' }} onClick={() => setPeople([])}>Remove</button></div>}
              <ListInput kind="people" useLabel="Add people" onUse={r => setPeople(p => [...p, ...r])} />
            </Label>}
            {(has.includes('companies') || has.includes('file')) && <Label text="Companies" hint="Each list needs a use. You can add more than one.">
              {companies.map((c, i) => <div key={i} style={{ fontSize: 13 }}>{USE_LABEL[c.use]}: {c.rows.length.toLocaleString('en-GB')} <button type="button" style={{ ...field, padding: '2px 8px' }} onClick={() => setCompanies(companies.filter((_, j) => j !== i))}>Remove</button></div>)}
              <select aria-label="What this company list is for" style={field} value={use} onChange={e => setUse(e.target.value)}><option value="">What is this list for?</option>{Object.entries(USE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              {use && <ListInput key={use} kind="companies" useLabel="Add companies" onUse={r => { setCompanies(c => [...c, { use, rows: r }]); setUse('') }} />}
            </Label>}
            {has.includes('file') && <Label text="Other files" hint="PDF, Word or a picture. The Data Research Team reads these by hand. Up to 25 MB each.">
              <input type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.png,.jpg,.jpeg" onChange={e => { setFiles([...files, ...(e.target.files ?? [])].slice(0, 20)); e.target.value = '' }} />
              {files.map((f, i) => <div key={i} style={{ fontSize: 13 }}>{f.name} <button type="button" style={{ ...field, padding: '2px 8px' }} onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button></div>)}
            </Label>}
            <Label text="Describe who you need" hint="In your own words."><textarea style={{ ...field, minHeight: 80 }} value={description} maxLength={3000} onChange={e => setDescription(e.target.value)} /></Label>
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 16 }}>
            <Label text="Sector (L1)"><Many value={l1} onChange={v => { setL1(v); if (v.length) setL2(l2.filter(x => o.categories.some(c => c.l2 === x && v.includes(c.l1)))) }} options={allL1} placeholder="Add a sector…" /></Label>
            <Label text="Industry (L2)"><Many value={l2} onChange={setL2} options={allL2} placeholder="Add an industry…" /></Label>
            <Label text="Job titles"><Many value={titles} onChange={setTitles} placeholder="Type a title and press Enter" /></Label>
            <Label text="Seniority"><Many value={seniorities} onChange={setSeniorities} options={SENIORITIES} placeholder="Add a level…" /></Label>
            <Label text="Countries"><Many value={countries} onChange={setCountries} placeholder="Type a country and press Enter" /></Label>
            <Label text="Company size (employees)"><Many value={sizes} onChange={setSizes} options={SIZES} placeholder="Add a size…" /></Label>
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 16 }}>
            <Label text="How many contacts?"><input style={{ ...field, width: 140 }} type="number" min={1} value={wanted} onChange={e => setWanted(e.target.value)} /></Label>
            <Label text="Needed by"><input style={{ ...field, width: 180 }} type="date" value={neededBy} onChange={e => setNeededBy(e.target.value)} /></Label>
            <label style={{ fontSize: 13 }}><input type="checkbox" checked={phones} onChange={e => setPhones(e.target.checked)} /> Phone numbers too. <span style={small}>Each one costs about 6 times as much as an email, so ask only if you will call.</span></label>
            <Label text="Notes"><textarea style={{ ...field, minHeight: 60 }} value={notes} maxLength={3000} onChange={e => setNotes(e.target.value)} /></Label>
          </div></Card>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Button disabled={!!stop} onClick={() => { setReview(true); window.scrollTo(0, 0) }}>Check and send</Button><span style={small}>{stop}</span></div>
        </> : <>
          <Card padded><div style={{ display: 'grid', gap: 8, fontSize: 14 }}><b>{name}</b>{lines.map(l => <div key={l}>{l}</div>)}{files.length > 0 && <div>Files: {files.map(f => f.name).join(', ')}</div>}{notes.trim() && <div>Notes: {notes}</div>}</div></Card>
          <Err>{err}</Err>
          <div style={{ display: 'flex', gap: 8 }}><Button disabled={busy} onClick={() => void submit()}>{busy ? 'Sending…' : 'This is right, send it'}</Button><Button variant="ghost" disabled={busy} onClick={() => setReview(false)}>Change something</Button></div>
        </>}
      </div>
    </div>
  )
}
