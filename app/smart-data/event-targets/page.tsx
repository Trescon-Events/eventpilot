'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, field, small, td, th } from '@/app/components/smart-data/kit'
import type { Link, Place } from '@/app/lib/smart-data/event-targets'
import type { Sent } from '@/app/lib/smart-data/fields'

type E = Place & { fields: string[]; hold: string | null }
type D = { superAdmin: boolean; waiting: Record<string, number>; events: E[]; links: Link[]; values: V[] }
type V = { id: string; field: string; label: string; active: boolean; variant: string | null }
const NAME: Record<string, string> = { delegate: 'Delegate', bespoke_delegate: 'Bespoke delegate', vendor: 'Vendor (sponsor)', speaker: 'Speaker', media: 'Media', partner: 'Partnership', investor: 'Investor', startup: 'Startup' }
const date = (d: string | null) => d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'No date'

export default function EventTargetsPage() {
  const [d, setD] = useState<D | null>(null), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [q, setQ] = useState(''), [show, setShow] = useState('open'), [add, setAdd] = useState<{ event: string; field: string; text: string } | null>(null)
  const load = useCallback(() => api<D>('/api/smart-data/event-targets').then(r => r.error ? setErr(r.error) : setD(r)), [])
  useEffect(() => { void load() }, [load])
  async function send(e: E | null, b: Record<string, unknown>) {
    setErr(''); setMsg(''); setBusy(true)
    const r = await api<{ hubspot?: Sent; n?: number; given?: number }>('/api/smart-data/event-targets', { ...b, ...(e ? { kind: e.kind, id: e.id } : {}) })
    setBusy(false)
    if (r.error) return setErr(r.error)
    if (r.given) setMsg(`Saved. ${r.given} ${r.given === 1 ? 'person who was waiting has' : 'people who were waiting have'} this target now.`)
    if (r.hubspot && 'why' in r.hubspot) setMsg(`Saved. ${r.hubspot.why}`)
    if (r.n !== undefined) setMsg(r.n ? `${r.n} new suggestions.` : 'No new suggestions.')
    setAdd(null); await load()
  }
  const label = useMemo(() => new Map(d?.values.map(v => [v.id, v])), [d]), byEvent = useMemo(() => { const m = new Map<string, Link[]>(); for (const l of d?.links ?? []) { const k = l.event_id ?? l.umbrella_id!; m.set(k, [...m.get(k) ?? [], l]) } return m }, [d])
  const decided = (e: E, f: string) => (byEvent.get(e.id) ?? []).some(l => l.field === f && (l.status === 'confirmed' || l.status === 'none')), left = (e: E) => e.fields.filter(f => !decided(e, f)).length
  const upcoming = (d?.events ?? []).filter(e => !e.over && !e.cancelled), rows = (show === 'past' ? (d?.events ?? []).filter(e => e.over || e.cancelled) : show === 'done' ? upcoming.filter(e => !left(e)) : show === 'open' ? upcoming.filter(e => left(e)) : upcoming).filter(e => !q || e.name.toLowerCase().includes(q.toLowerCase()))
    // Events with something to confirm come first; each group stays in date order.
    .map((e, i) => ({ e, i, s: show === 'open' && (byEvent.get(e.id) ?? []).some(l => l.status === 'suggested') ? 0 : 1 })).sort((a, b) => a.s - b.s || a.i - b.i).map(x => x.e)
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Events and targets" description="Which HubSpot target value belongs to each event. Suggestions come from the names; please check each one before you confirm." actions={<Button variant="ghost" disabled={busy} onClick={() => void send(null, { action: 'suggest' })}>Look for new suggestions</Button>} />
      <div style={{ padding: 24, maxWidth: 1080, display: 'grid', gap: 14 }}>
        <Err>{err}</Err>{msg && <Card padded color="teal">{msg}</Card>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><input aria-label="Search events" style={{ ...field, minWidth: 260 }} placeholder="Search events" value={q} onChange={e => setQ(e.target.value)} /><select aria-label="Show" style={field} value={show} onChange={e => setShow(e.target.value)}><option value="open">Upcoming, still to decide</option><option value="done">Upcoming, finished</option><option value="upcoming">All upcoming</option><option value="past">Past or cancelled</option></select>{d && <span style={small}>{upcoming.filter(e => !left(e)).length} of {upcoming.length} upcoming events are finished.</span>}</div>
        <span style={small}>One value serves every edition. An event may have both a Free and a Paid delegate value: whoever uses it later chooses, and nothing is chosen for them.</span>
        {!d && !err && <Card padded>Loading…</Card>}
        {rows.map(e => { const mine = byEvent.get(e.id) ?? [], suggested = mine.filter(l => l.status === 'suggested'), empty = e.fields.filter(f => !mine.some(l => l.field === f)).length; return (
          <Card padded key={e.id}><div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><b>{e.name}</b><span style={small}>{date(e.start)}{e.start && !e.real ? ' (project date)' : ''}{e.type ? `, ${e.type}` : ''}{e.kind === 'umbrella' ? ', umbrella' : ''}</span>{e.cancelled && <Badge color="grey">Cancelled</Badge>}<span style={{ flex: 1 }} />
              {suggested.length > 0 && <Button disabled={busy} onClick={() => void send(e, { action: 'confirm', values: suggested.map(l => l.value_id) })}>Confirm all {suggested.length}</Button>}{e.hold && <Badge color="amber">On hold</Badge>}{e.hold && d?.superAdmin && <Button variant="ghost" disabled={busy} onClick={() => void send(e, { action: 'release' })}>This one is right, release it</Button>}{!e.hold && empty > 1 && <Button variant="ghost" disabled={busy} onClick={() => void send(e, { action: 'none_left' })}>{empty === e.fields.length ? 'No targets needed' : `The other ${empty} are not needed`}</Button>}</div>
            {e.hold ? <span style={small}>{e.hold} Nothing is linked until Madhu confirms.</span> : <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={{ ...th, width: 150 }}>Target</th><th style={th}>HubSpot value</th><th style={th} /></tr></thead><tbody>{e.fields.map(f => {
              const l = mine.filter(x => x.field === f), none = l.some(x => x.status === 'none'), adding = add?.event === e.id && add.field === f ? add : null, options = (d?.values ?? []).filter(v => v.field === f && v.active), exact = adding && options.find(v => v.label.toLowerCase() === adding.text.trim().toLowerCase())
              return <tr key={f}><td style={td}>{NAME[f]}</td><td style={td}><div style={{ display: 'grid', gap: 5 }}>
                {none && <span style={small}>Not needed</span>}{!l.length && <span style={small}>Nothing similar was found</span>}
                {l.filter(x => x.value_id).map(x => <div key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><span>{label.get(x.value_id!)?.label ?? 'Unknown'}</span>{x.status === 'confirmed' ? <Badge>Confirmed</Badge> : <><Badge color="amber">Suggested</Badge><span style={small}>{x.why}</span></>}
                  {x.status === 'suggested' && <Button variant="ghost" disabled={busy} onClick={() => void send(e, { action: 'confirm', values: [x.value_id] })}>Confirm</Button>}<Button variant="ghost" disabled={busy} onClick={() => void send(e, { action: 'drop', link: x.id })}>{x.status === 'confirmed' ? 'Remove' : 'Wrong'}</Button></div>)}
                {!!d?.waiting[`${e.id} ${f}`] && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}><Badge color="amber">{d.waiting[`${e.id} ${f}`]} waiting</Badge>{(() => { const c = l.filter(x => x.status === 'confirmed' && x.value_id); return c.length ? <>Give them: {c.map(x => <Button key={x.id} variant="ghost" disabled={busy} onClick={() => void send(e, { action: 'give', field: f, values: [x.value_id] })}>{label.get(x.value_id!)?.label}</Button>)}{c.length > 1 && <Button variant="ghost" disabled={busy} onClick={() => void send(e, { action: 'give', field: f, values: c.map(x => x.value_id) })}>Both</Button>}</> : <span style={small}>people were looked up for this target</span> })()}</div>}
                {adding && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}><input autoFocus aria-label={`${NAME[f]} value`} style={{ ...field, minWidth: 320 }} list={`v-${f}`} placeholder="Type to search HubSpot's values" value={adding.text} onChange={ev => setAdd({ ...adding, text: ev.target.value })} /><datalist id={`v-${f}`}>{options.map(v => <option key={v.id} value={v.label} />)}</datalist>
                  <Button disabled={busy || !adding.text.trim()} onClick={() => void send(e, exact ? { action: 'confirm', values: [exact.id] } : { action: 'create', field: f, label: adding.text.trim() })}>{exact || !adding.text.trim() ? 'Use this value' : 'Create this new value'}</Button><Button variant="ghost" onClick={() => setAdd(null)}>Close</Button></div>}
              </div></td><td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{!adding && !none && <Button variant="ghost" onClick={() => setAdd({ event: e.id, field: f, text: '' })}>Choose</Button>} <Button variant="ghost" disabled={busy} onClick={() => void send(e, { action: 'none', field: f, none: !none })}>{none ? 'Needed after all' : 'Not needed'}</Button></td></tr>
            })}</tbody></table>}
          </div></Card>) })}
        {d && !rows.length && <Card padded>No events here.</Card>}
      </div>
    </div>
  )
}
