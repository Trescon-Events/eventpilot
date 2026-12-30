'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Badge, SearchableSelect } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api } from '@/app/components/smart-data/kit'
import TargetChoice, { chip, eventKey, eventOption, NO_PICK, pickProblem, type Pick } from '@/app/components/smart-data/TargetChoice'
import { TARGET_LABEL } from '@/app/lib/smart-data/target-rules'
import type { LookupResult } from '@/app/lib/smart-data/lookup'
import type { EventChoice } from '@/app/lib/smart-data/targets'

/* Lookup (PRD 7; phase 2A, 2.3): the event and target first, then the email. The phone is a separate button that says what it costs. */
type Tag = { kind: string; id: string; field: string; values: string[]; ask: boolean }
const REMEMBER = 'smart-data-lookup'
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
type Left = { lookups: number; phones: number }
type Past = { id: string; input: { linkedinUrl?: string; firstName?: string; lastName?: string; company?: string; imported?: boolean }; result: string | null; wants_phone: boolean; created_at: string; event: { name: string } | null; umbrella: { name: string } | null }
const LABEL: Record<string, string> = { found: 'Found', partly_found: 'Partly found', not_found: 'Not found', error: 'Failed' }
const TONE = { found: 'teal', partly_found: 'amber', not_found: 'grey' } as const
const input = { padding: '9px 11px', borderRadius: 8, border: '1px solid var(--border-light)', background: 'var(--card)', color: 'var(--ink)', fontSize: 13.5, width: '100%' } as const
const button = (primary: boolean, off: boolean) => ({ padding: '9px 16px', borderRadius: 8, border: '1px solid var(--border-light)', background: primary ? 'var(--teal)' : 'var(--card)', color: primary ? 'white' : 'var(--ink)', fontWeight: 700, fontSize: 13, cursor: off ? 'default' : 'pointer', opacity: off ? 0.55 : 1 }) as const

export default function LookupPage() {
  const [form, setForm] = useState({ linkedinUrl: '', firstName: '', lastName: '', company: '' })
  const [left, setLeft] = useState<Left | null>(null)
  const [history, setHistory] = useState<Past[]>([])
  const [result, setResult] = useState<LookupResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [events, setEvents] = useState<EventChoice[] | null>(null), [past, setPast] = useState(false)
  const [main, setMain] = useState(''), [fields, setFields] = useState<string[]>([]), [extras, setExtras] = useState<string[]>([]), [picks, setPicks] = useState<Record<string, Pick>>({})
  const [used, setUsed] = useState<Tag[]>([]), [tagged, setTagged] = useState<string[]>([])   // what the shown result was looked up for

  const load = useCallback(() => fetch('/api/smart-data/lookup').then(r => r.json()).then(j => { if (j.error) setErr(j.error); else { setLeft(j.left); setHistory(j.history) } }).catch(() => setErr('Could not load.')), [])
  useEffect(() => { void load() }, [load])
  // The event is remembered on this computer. Free or Paid is not: that is chosen each time the page is opened.
  useEffect(() => { void api<{ events: EventChoice[] }>('/api/smart-data/choices').then(r => {
    if (r.error) return setErr(r.error)
    setEvents(r.events)
    try {
      const last = JSON.parse(localStorage.getItem(REMEMBER) ?? 'null') as { event: string; fields: string[] } | null, e = last && r.events.find(x => eventKey(x) === last.event && !x.past)
      if (e) { setMain(last.event); setFields((last.fields ?? []).filter(f => e.fields.includes(f))) }
    } catch { /* nothing remembered */ }
  }) }, [])
  const byKey = useMemo(() => new Map((events ?? []).map(e => [eventKey(e), e])), [events])
  const options = useMemo(() => (events ?? []).filter(e => past || !e.past || eventKey(e) === main).map(eventOption), [events, past, main])
  // A bespoke event has its own delegate field, so "delegate" means that one there.
  const fieldsAt = useCallback((e: EventChoice): string[] => e.fields.length === 1 ? e.fields : [...new Set(fields.map(f => /delegate$/.test(f) ? e.fields.find(x => /delegate$/.test(x)) ?? f : f))].filter(f => e.fields.includes(f)), [fields])
  const chosen = useMemo(() => [main, ...extras].map(k => byKey.get(k)).filter((e): e is EventChoice => !!e).flatMap(e => fieldsAt(e).map(f => ({ e, f, key: `${eventKey(e)} ${f}` }))), [main, extras, byKey, fieldsAt])
  const event = byKey.get(main), problem = !event ? 'Choose the event first.' : !fieldsAt(event).length ? 'Choose what this person is for.' : chosen.map(c => { const x = pickProblem(c.e.targets[c.f], picks[c.key] ?? NO_PICK); return x && `${c.e.name}: ${x}` }).find(Boolean) ?? ''
  const tags = (list = chosen): Tag[] => list.map(c => ({ kind: c.e.kind, id: c.e.id, field: c.f, ...(picks[c.key] ?? NO_PICK) }))
  const remember = (e: string, f: string[]) => { try { localStorage.setItem(REMEMBER, JSON.stringify({ event: e, fields: f })) } catch { /* private window */ } }
  const series = event?.series ? (events ?? []).filter(e => e.series === event.series && !e.past && !e.hold && eventKey(e) !== main && !extras.includes(eventKey(e))) : []

  const waitingFor = result?.phonePending ? result.lookupId : undefined
  useEffect(() => {
    if (!waitingFor) return
    const t = setInterval(() => {
      fetch(`/api/smart-data/lookup?id=${waitingFor}`).then(r => r.json()).then(j => {
        if (j.error || j.waiting) return
        setResult(r => r && r.lookupId === waitingFor ? { ...r, phonePending: false, outcome: j.outcome ?? r.outcome, person: { ...r.person, phones: j.phones }, notes: j.phones.length ? [] : ['Apollo did not find a phone number.'] } : r)
        void load()
      }).catch(() => undefined)
    }, 10_000)
    return () => clearInterval(t)
  }, [waitingFor, load])

  async function go(wantsPhone: boolean) {
    const wanted = wantsPhone ? used : tags()
    setBusy(true); setErr(''); if (!wantsPhone) { setResult(null); setUsed(wanted); setTagged([]) }
    try {
      const r = await fetch('/api/smart-data/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, wantsPhone, targets: wanted }) })
      const j = await r.json()
      if (j.error) setErr(j.error)
      // Other events are chosen for each person anew. A phone lookup keeps what was said about the person before it.
      else { setResult(r => wantsPhone && r ? { ...j, about: r.about, colleagues: r.colleagues } : j); if (!wantsPhone) setExtras([]) }
    } catch { setErr('The lookup did not finish. Try again: nothing already paid for is bought again.') }
    setBusy(false); void load()
  }

  async function also(e: EventChoice) {
    const list = fieldsAt(e).map(f => ({ e, f, key: `${eventKey(e)} ${f}` }))
    setBusy(true); setErr('')
    const r = await api<{ waiting: boolean }>('/api/smart-data/lookup', { action: 'tag', lookupId: result!.lookupId, targets: tags(list) })
    setBusy(false)
    if (r.error) setErr(r.error); else setTagged(t => [...t, eventKey(e)])
  }

  const ready = !problem && !!(form.linkedinUrl.trim() || (form.firstName.trim() && form.lastName.trim() && form.company.trim()))
  const field = (key: keyof typeof form, label: string, placeholder = '') => (
    <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--ink3)' }}>{label}
      <input style={input} value={form[key]} placeholder={placeholder} onChange={e => { setForm({ ...form, [key]: e.target.value }); setResult(null) }} />
    </label>
  )
  const p = result?.person
  const row = (label: string, value: React.ReactNode) => <div style={{ display: 'flex', gap: 12, fontSize: 13.5 }}><span style={{ width: 90, color: 'var(--ink3)' }}>{label}</span><span>{value || '—'}</span></div>

  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Lookup" description="Paste a LinkedIn link, or give a name and company. An email is only shown as Good when it has been confirmed." />
      <div style={{ padding: 24, maxWidth: 760, display: 'grid', gap: 14 }}>
        {left && <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Left today: {left.lookups} lookups, {left.phones} phone lookups.</div>}
        <Card padded><div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--ink3)' }}>Event this person is for
            {events ? <SearchableSelect options={options} value={main} onChange={v => { setMain(v); setExtras(x => x.filter(k => k !== v)); setResult(null); remember(v, fields) }} placeholder="Search events…" /> : <span>Loading…</span>}
            <label style={{ fontWeight: 400 }}><input type="checkbox" checked={past} onChange={e => setPast(e.target.checked)} /> Show past events</label>
          </div>
          {event && event.fields.length > 1 && <div role="group" aria-label="What this person is for" style={{ display: 'flex', gap: '6px 14px', flexWrap: 'wrap', fontSize: 13 }}>{event.fields.map(f => <label key={f}><input type="checkbox" checked={fieldsAt(event).includes(f)} onChange={e => { const n = e.target.checked ? [...fieldsAt(event), f] : fieldsAt(event).filter(x => x !== f); setFields(n); setResult(null); remember(main, n) }} /> {TARGET_LABEL[f].replace(' Target', '')}</label>)}</div>}
          {chosen.map(c => <div key={c.key} style={{ borderTop: '1px solid var(--border-light)', paddingTop: 8 }}>
            {eventKey(c.e) !== main && <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 4 }}><span>Also for {c.e.name}</span><button type="button" style={chip} onClick={() => setExtras(extras.filter(k => k !== eventKey(c.e)))}>Remove</button></div>}
            <TargetChoice event={c.e} field={c.f} value={picks[c.key] ?? NO_PICK} onChange={p => setPicks({ ...picks, [c.key]: p })} />
          </div>)}
          {event && fieldsAt(event).length > 0 && <details style={{ fontSize: 13 }}><summary style={{ cursor: 'pointer' }}>This person is for other events too</summary><div style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
            {series.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}><span>Same series:</span>{series.slice(0, 12).map(e => <button key={eventKey(e)} type="button" style={chip} onClick={() => setExtras([...extras, eventKey(e)])}>+ {e.name}</button>)}{series.length > 1 && <button type="button" style={chip} onClick={() => setExtras([...extras, ...series.slice(0, 12).map(eventKey)])}>Add all {Math.min(series.length, 12)}</button>}</div>}
            <SearchableSelect options={options.filter(o => o.id !== main && !extras.includes(o.id))} value="" onChange={v => { if (v) setExtras([...extras, v]) }} placeholder="Add another event…" />
          </div></details>}
        </div></Card>
        <Card padded>
          <form style={{ display: 'grid', gap: 10 }} onSubmit={e => { e.preventDefault(); if (ready && !busy) void go(false) }}>
            {field('linkedinUrl', 'LinkedIn link', 'https://www.linkedin.com/in/…')}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
              {field('firstName', 'or first name')}{field('lastName', 'Last name')}{field('company', 'Company')}
            </div>
            <div><button type="submit" style={button(true, !ready || busy)} disabled={!ready || busy}>{busy ? 'Looking…' : 'Look up email'}</button>{events && problem && <span style={{ marginLeft: 10, fontSize: 12.5, color: 'var(--ink3)' }}>{problem}</span>}</div>
          </form>
        </Card>
        {err && <Card padded color="red">{err}</Card>}
        {result && p && (
          <Card padded>
            <div style={{ display: 'grid', gap: 7 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Badge color={TONE[result.outcome]}>{LABEL[result.outcome]}</Badge>
                <b>{`${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()}</b>
                <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{result.fromRecords ? 'From our records. No credits used.' : `${result.credits} credits used.`}</span>
              </div>
              {result.blocked ? <div style={{ fontSize: 13.5 }}>{result.blocked} This person was not enriched.</div> : <>
                {row('Job title', p.jobTitle)}
                {row('Company', p.company?.name)}
                {row('Country', p.country)}
                {row('Email', p.email && <>{p.email.address} <Badge color={p.email.status === 'good' ? 'teal' : 'amber'}>{p.email.status === 'good' ? 'Good' : p.email.status === 'risky' ? 'Risky' : 'Not confirmed'}</Badge> <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{p.email.source}{p.email.checkedAt ? `, checked ${new Date(p.email.checkedAt).toLocaleDateString()}` : ''}</span></>)}
                {p.phones.map(ph => <div key={ph.phone}>{row('Phone', <>{ph.phone} {ph.doNotCall && <Badge color="red">Do not call</Badge>} <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{ph.kind}, {ph.source}</span></>)}</div>)}
                {!p.phones.length && !result.phonePending && <div><button style={button(false, busy || !left?.phones)} disabled={busy || !left?.phones} onClick={() => void go(true)}>Get phone number</button> <span style={{ fontSize: 12, color: 'var(--ink3)' }}>Costs more: about 6 Lusha credits, or 6 Apollo credits. Uses one of today&apos;s phone lookups.</span></div>}
              </>}
              {result.about && (result.about.tags.length > 0 || result.about.lookups.length > 0) && <div style={{ display: 'grid', gap: 3, fontSize: 12.5, borderTop: '1px solid var(--border-light)', paddingTop: 7 }}><b>Already known</b>
                {result.about.tags.map((t, i) => <span key={`t${i}`}>Tagged {t.label}{t.event ? ` for ${t.event}` : ''}{t.by ? ` by ${t.by}` : ''}, {day(t.at)}</span>)}
                {[...new Set(result.about.lookups.map(l => `Looked up${l.by ? ` by ${l.by}` : ''}${l.event ? ` for ${l.event}` : ''}, ${day(l.at)}`))].map(l => <span key={l}>{l}</span>)}
              </div>}
              {result.waiting && <div style={{ fontSize: 12.5 }}>The target of this event still has to be set. This person gets it as soon as it is.</div>}
              {(() => { const list = result.colleagues.map(c => byKey.get(eventKey(c))).filter((e): e is EventChoice => !!e && !e.past && fieldsAt(e).length > 0); return list.length > 0 && <div style={{ display: 'grid', gap: 6, fontSize: 12.5, borderTop: '1px solid var(--border-light)', paddingTop: 7 }}><b>Others at {p.company?.name} are for these events too</b>
                {list.map(e => { const k = eventKey(e), done = tagged.includes(k), open = fieldsAt(e).some(f => pickProblem(e.targets[f], picks[`${k} ${f}`] ?? NO_PICK)); return <div key={k} style={{ display: 'grid', gap: 4 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span>{e.name}</span>{done ? <Badge color="teal">Added</Badge> : <button type="button" style={chip} disabled={busy || open} onClick={() => void also(e)}>Add this person too</button>}</div>
                  {!done && open && fieldsAt(e).map(f => <TargetChoice key={f} event={e} field={f} value={picks[`${k} ${f}`] ?? NO_PICK} onChange={v => setPicks({ ...picks, [`${k} ${f}`]: v })} />)}
                </div> })}
              </div> })()}
              {result.notes.map(n => <div key={n} style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{n}</div>)}
            </div>
          </Card>
        )}
        {history.length > 0 && (
          <Card padded>
            <b style={{ fontSize: 13 }}>Your recent lookups</b>
            {history.map(h => (
              <div key={h.id} style={{ display: 'flex', gap: 10, fontSize: 12.5, padding: '6px 0', borderTop: '1px solid var(--border-light)', flexWrap: 'wrap' }}>
                <span style={{ flex: 1, minWidth: 200, overflowWrap: 'anywhere' }}>{h.input.linkedinUrl || `${h.input.firstName} ${h.input.lastName}, ${h.input.company}`}{h.wants_phone ? ' (phone)' : ''}</span>
                {(h.event ?? h.umbrella) && <span style={{ color: 'var(--ink3)' }}>{(h.event ?? h.umbrella)!.name}</span>}
                <span>{LABEL[h.result ?? ''] ?? (h.input.imported ? 'From the old app' : 'Did not finish')}</span>
                <span style={{ color: 'var(--ink3)' }}>{new Date(h.created_at).toLocaleString()}</span>
              </div>
            ))}
          </Card>
        )}
      </div>
    </div>
  )
}
