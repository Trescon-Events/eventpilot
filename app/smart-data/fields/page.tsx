'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, type BadgeColor } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, field, small, td, th } from '@/app/components/smart-data/kit'
import type { ValueRow } from '@/app/lib/smart-data/value-sync'
import type { FieldRow, Preview, Sent } from '@/app/lib/smart-data/fields'

type F = FieldRow & { decide: number; waiting: number; failed: number }
type D = { field: FieldRow; values: ValueRow[]; l1: { id: string; label: string; active: boolean }[]; suggested: Record<string, { id: string; label: string; note: string | null; workflow: string | null }> }
type C = { options: string[]; chosen: Record<string, string>; open: { country: string; people: number }[] }
type T = { tags: { tag: string; people: number }[]; done: number }
const FLAG = { new: 'New in HubSpot', label: 'Other name in HubSpot', missing: 'Gone from HubSpot', hidden: 'Hidden in HubSpot', shown: 'Shown again in HubSpot' }
const day = (s: string) => new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const SIDE = { contact: 'Contacts', company: 'Companies' } as const

function State({ r, f }: { r: ValueRow; f: FieldRow }) {
  const has = [['contact', r.contact_state, f.contact_property], ['company', r.company_state, f.company_property]] as const, on = has.filter(x => x[2])
  const one = (s: string): { t: string; c: BadgeColor } => s === 'in_sync' ? { t: 'In sync', c: 'teal' } : s === 'waiting' ? { t: 'Waiting', c: 'amber' } : s === 'failed' ? { t: 'Failed', c: 'red' } : { t: 'Not there', c: 'grey' }
  const same = new Set(on.map(x => x[1])).size === 1
  return <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>{r.flag ? <Badge color="amber">{FLAG[r.flag]}{on.length > 1 && r.flag_side ? ` (${SIDE[r.flag_side].toLowerCase()})` : ''}</Badge> : same ? <Badge color={one(on[0]?.[1] ?? 'absent').c}>{one(on[0]?.[1] ?? 'absent').t}</Badge> : on.map(x => <Badge key={x[0]} color={one(x[1]).c}>{SIDE[x[0]]}: {one(x[1]).t}</Badge>)}</div>
}

function BeforeAfter({ p, superAdmin, first, busy, onSend, onClose }: { p: Preview; superAdmin: boolean; first: boolean; busy: boolean; onSend: () => void; onClose: () => void }) {
  const any = p.lists.some(l => l.changes.length), stop = p.lists.some(l => l.refused)
  return <Card padded color={stop ? 'red' : 'amber'}><div style={{ display: 'grid', gap: 12, fontSize: 13 }}>
    <b>Before and after in HubSpot</b>
    {p.lists.map(l => <div key={l.side} style={{ display: 'grid', gap: 4 }}>
      <div><b>{SIDE[l.side]}</b> <span style={small}>({l.property})</span>: {l.before} values now, {l.after} after. {l.changes.length ? `${l.before} stay as they are apart from what is listed here.` : 'No change.'}</div>
      {l.changes.map(c => <div key={c.value + c.kind}>{c.kind === 'add' ? <>Add “{c.label}”</> : c.kind === 'hidden' ? (c.hidden ? <>Hide “{c.was?.trim()}”. It stays on every contact that has it</> : <>Show “{c.was?.trim()}” again</>) : <>Rename “{c.was?.trim()}” to “{c.label}”. The internal value stays “{c.value}”</>}</div>)}
      {l.unknown.length > 0 && <div style={small}>Added in HubSpot since the last check, and kept: {l.unknown.join(', ')}</div>}
      {l.refused && <div style={{ color: 'var(--red)' }}>This cannot be sent. {l.refused}</div>}
    </div>)}
    {first && !superAdmin && any && <span style={small}>The first change to a field is sent by the Super Admin.</span>}
    <div style={{ display: 'flex', gap: 8 }}>{any && !stop && (superAdmin || !first) && <Button disabled={busy} onClick={onSend}>{busy ? 'Sending…' : 'Send this to HubSpot'}</Button>}<Button variant="ghost" onClick={onClose}>Close</Button></div>
  </div></Card>
}

export default function FieldsPage() {
  const [list, setList] = useState<{ fields: F[]; superAdmin: boolean } | null>(null), [open, setOpen] = useState('delegate'), [d, setD] = useState<D | null>(null), [countries, setCountries] = useState<C | null>(null), [tags, setTags] = useState<T | null>(null)
  const [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [q, setQ] = useState(''), [show, setShow] = useState('all'), [name, setName] = useState(''), [parent, setParent] = useState(''), [edit, setEdit] = useState<{ id: string; label: string; parent: string } | null>(null), [seen, setSeen] = useState<Preview | null>(null)
  const load = useCallback((id: string) => Promise.all([
    api<{ fields: F[]; superAdmin: boolean }>('/api/smart-data/fields').then(r => r.error ? setErr(r.error) : setList(r)),
    id === 'countries' ? api<C>('/api/smart-data/fields?countries=1').then(r => r.error ? setErr(r.error) : setCountries(r)) : id === 'tags' ? api<T>('/api/smart-data/fields?tags=1').then(r => r.error ? setErr(r.error) : setTags(r)) : api<D>(`/api/smart-data/fields?field=${id}`).then(r => r.error ? setErr(r.error) : setD(r)),
  ]), [])
  useEffect(() => { void load(open) }, [load, open])
  const pick = (id: string) => { setOpen(id); setD(null); setErr(''); setMsg(''); setQ(''); setEdit(null); setSeen(null); setShow('all') }
  async function send(b: Record<string, unknown>, said = 'Saved.') {
    setErr(''); setMsg(''); setBusy(true)
    const r = await api<{ companies?: number; hubspot?: Sent; n?: number }>('/api/smart-data/fields', b)
    setBusy(false)
    if (r.error) { setErr(r.error); return false }
    const h = r.hubspot
    if (h?.state === 'failed') setErr(`Saved here, but not in HubSpot. ${h.why}`)
    else setMsg([r.n !== undefined ? `${r.n.toLocaleString('en-GB')} tags were linked.` : b.action === 'send' ? '' : said, r.companies ? `${r.companies.toLocaleString('en-GB')} companies here were updated.` : '', h?.state === 'sent' ? 'HubSpot has it.' : h?.state === 'needs_yes' ? h.why : ''].filter(Boolean).join(' '))
    setEdit(null); setSeen(null)
    await load(open)
    return true
  }
  async function look() { setErr(''); setBusy(true); const r = await api<Preview>('/api/smart-data/fields', { action: 'preview', field: open }); setBusy(false); if (r.error) setErr(r.error); else setSeen(r) }
  const f = d?.field, can = !!f && f.kind !== 'read' && !!f.imported_at, mine = list?.fields.find(x => x.id === open), l1name = useMemo(() => new Map(d?.l1.map(x => [x.id, x.label.trim()])), [d])
  const rows = (d?.values ?? []).filter(r => (!q || `${r.label} ${r.contact_value ?? ''} ${l1name.get(r.parent_id ?? '') ?? ''}`.toLowerCase().includes(q.toLowerCase())) && (show === 'all' || (show === 'decide' ? !!r.flag : show === 'waiting' ? [r.contact_state, r.company_state].some(s => s === 'waiting' || s === 'failed') : show === 'retired' ? !r.active : show === 'place' ? !r.parent_id : f?.company_property ? r.contact_state === 'absent' || r.company_state === 'absent' : false)))
  const FILTERS: [string, string][] = [['all', 'All'], ['decide', 'To decide'], ['waiting', 'Waiting or failed'], ['retired', 'Retired'], ...(f?.kind === 'l2' ? [['place', 'No L1 yet'] as [string, string]] : []), ...(f?.company_property ? [['differ', 'Contacts and companies differ'] as [string, string]] : [])]
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Fields and values" description="The dropdown values used in HubSpot. Change them here and HubSpot follows. Nothing is ever deleted: a retired value stays on everyone who has it." />
      <div style={{ padding: 24, maxWidth: 1080, display: 'grid', gap: 14 }}>
        <Err>{err}</Err>{msg && <Card padded color="teal">{msg}</Card>}
        <div role="tablist" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{[...(list?.fields ?? []).map(x => ({ id: x.id, label: x.label, n: x.decide + x.failed })), { id: 'countries', label: 'Countries without a match', n: 0 }, { id: 'tags', label: 'Imported tags', n: 0 }].map(x => <button key={x.id} type="button" role="tab" aria-selected={open === x.id} onClick={() => pick(x.id)} style={{ ...field, cursor: 'pointer', borderColor: open === x.id ? 'var(--teal)' : 'var(--border-light)', fontWeight: open === x.id ? 700 : 400 }}>{x.label}{x.n > 0 ? ` (${x.n})` : ''}</button>)}</div>
        {open === 'countries' && (!countries ? <Card padded>Loading…</Card> : <Card padded><p style={{ ...small, marginTop: 0 }}>These countries are not in HubSpot&apos;s “Country-list”, so that dropdown stays empty for these people. The country itself is still sent as text. Choose one only when it is right.</p>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Country here</th><th style={th}>People</th><th style={th}>Use in HubSpot</th></tr></thead><tbody>{countries.open.map(c => <tr key={c.country}><td style={td}>{c.country}</td><td style={td}>{c.people.toLocaleString('en-GB')}</td><td style={td}><select aria-label={`HubSpot country for ${c.country}`} style={field} disabled={busy} value="" onChange={e => void send({ action: 'country', name: c.country, option: e.target.value })}><option value="">Leave empty</option>{countries.options.map(o => <option key={o}>{o}</option>)}</select></td></tr>)}
            {Object.entries(countries.chosen).map(([k, v]) => <tr key={k}><td style={td}>{k}</td><td style={td}>Chosen</td><td style={td}>{v} <Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'country', name: k, option: null })}>Undo</Button></td></tr>)}</tbody></table>{!countries.open.length && <span style={small}>Every country has a match.</span>}</Card>)}
        {open === 'tags' && (!tags ? <Card padded>Loading…</Card> : <Card padded><div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}><span style={{ flex: 1 }}>{tags.done.toLocaleString('en-GB')} imported tags are linked to a HubSpot value with exactly the same name. The ones below have no exact match, and stay as text.</span><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'tags' })}>Link exact matches</Button></div>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}><thead><tr><th style={th}>Tag</th><th style={th}>People</th></tr></thead><tbody>{tags.tags.map(t => <tr key={t.tag}><td style={td}>{t.tag}</td><td style={td}>{t.people.toLocaleString('en-GB')}</td></tr>)}</tbody></table></Card>)}
        {open !== 'countries' && open !== 'tags' && !d && !err && <Card padded>Loading…</Card>}
        {f && d && open === f.id && <>
          <Card padded><div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            <span style={{ flex: 1, minWidth: 280 }}>{f.kind === 'read' ? 'Read from HubSpot and matched. Not edited here.' : `${d.values.filter(r => r.active).length} in use, ${d.values.filter(r => !r.active).length} retired.`} {f.checked_at ? `Compared with HubSpot on ${day(f.checked_at)}.` : 'Not read from HubSpot yet.'}{f.check_error && <span style={{ color: 'var(--red)' }}> The last check failed: {f.check_error}</span>}</span>
            {can && !!mine && mine.waiting + mine.failed > 0 && <Button disabled={busy} onClick={() => void look()}>See before and after</Button>}
            <Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'check', field: f.id }, 'Compared with HubSpot.')}>Compare with HubSpot now</Button>
          </div></Card>
          {seen && <BeforeAfter p={seen} superAdmin={!!list?.superAdmin} first={!f.first_write_at} busy={busy} onClose={() => setSeen(null)} onSend={() => void send({ action: 'send', field: f.id, mark: seen.mark })} />}
          {can && <Card padded><form style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }} onSubmit={e => { e.preventDefault(); void send({ action: 'add', field: f.id, label: name, parent: parent || null }).then(done => { if (done) setName('') }) }}>
            <b style={{ fontSize: 13 }}>Add</b>{f.kind === 'l2' && <select aria-label="L1" style={field} value={parent} onChange={e => setParent(e.target.value)}><option value="">Choose the L1</option>{d.l1.filter(x => x.active).map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>}
            <input aria-label="New value" style={{ ...field, minWidth: 280 }} placeholder={f.kind === 'target' ? 'New value, without a year' : 'New value'} value={name} onChange={e => setName(e.target.value)} /><Button type="submit" disabled={busy || !name.trim() || (f.kind === 'l2' && !parent)}>Add</Button></form></Card>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><input aria-label="Search" style={{ ...field, minWidth: 260 }} placeholder="Search" value={q} onChange={e => setQ(e.target.value)} /><select aria-label="Show" style={field} value={show} onChange={e => setShow(e.target.value)}>{FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><span style={{ ...small, alignSelf: 'center' }}>{rows.length} shown</span></div>
          <Card padded><div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr>{f.kind === 'l2' && <th style={th}>L1</th>}<th style={th}>Value</th><th style={th}>HubSpot</th><th style={th} /></tr></thead><tbody>{rows.map(r => {
            const now = edit?.id === r.id ? edit : null, theirs = r.flag_side ? r[`${r.flag_side}_label`]?.trim() : null, gap = f.company_property ? (r.contact_state === 'absent' ? 'contact' : r.company_state === 'absent' ? 'company' : null) : null
            return <tr key={r.id} style={{ opacity: r.active ? 1 : 0.6 }}>
              {f.kind === 'l2' && <td style={td}>{now ? <select aria-label="L1" style={field} value={now.parent} onChange={e => setEdit({ ...now, parent: e.target.value })}><option value="">Choose the L1</option>{d.l1.filter(x => x.active).map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select> : l1name.get(r.parent_id ?? '') ?? <><span style={{ color: 'var(--amber)' }}>No L1 yet, so not offered</span>{d.suggested[r.id] && <div style={{ marginTop: 4 }}>Suggested: {d.suggested[r.id].label}{d.suggested[r.id].note && <div style={small}>{d.suggested[r.id].note}</div>}{d.suggested[r.id].workflow && d.suggested[r.id].workflow !== d.suggested[r.id].label && <div style={small}>HubSpot&apos;s own workflow sets: {d.suggested[r.id].workflow}</div>}</div>}</>}</td>}
              <td style={td}>{now ? <input aria-label="Name" style={{ ...field, width: '100%', minWidth: 240 }} value={now.label} onChange={e => setEdit({ ...now, label: e.target.value })} /> : <>{r.label.trim()}{!r.active && <span style={small}> (retired)</span>}</>}
                {(r.contact_value ?? r.company_value) && wordy(r.label) !== wordy(r.contact_value ?? r.company_value ?? '') && <div style={small}>Internal value: {(r.contact_value ?? r.company_value)!.trim()}</div>}
                {r.flag === 'label' && <div style={small}>In HubSpot: “{theirs}”</div>}{r.error && <div style={{ ...small, color: 'var(--red)' }}>{r.error}</div>}</td>
              <td style={td}><State r={r} f={f} /></td>
              <td style={td}><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {r.flag && f.kind === 'read' && <Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'resolve', id: r.id, keep: 'theirs' })}>Seen</Button>}
                {r.flag && can && (r.flag === 'new' ? <><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'resolve', id: r.id, keep: 'theirs' })}>Keep it</Button></> : <><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'resolve', id: r.id, keep: 'ours' })}>{{ label: 'Keep our name', missing: 'Put it back', hidden: 'Show it again', shown: 'Hide it again' }[r.flag]}</Button><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'resolve', id: r.id, keep: 'theirs' })}>{{ label: 'Use HubSpot’s name', missing: 'Leave it out', hidden: 'Retire it here too', shown: 'Use it here again' }[r.flag]}</Button></>)}
                {can && !now && !r.parent_id && d.suggested?.[r.id] && <Button disabled={busy} onClick={() => void send({ action: 'move', id: r.id, parent: d.suggested[r.id].id })}>Confirm L1</Button>}
                {can && gap && <Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'side', id: r.id, side: gap })}>Add to {SIDE[gap].toLowerCase()}</Button>}
                {can && (now ? <><Button disabled={busy || (now.label.trim() === r.label.trim() && now.parent === (r.parent_id ?? ''))} onClick={() => void (async () => { if (now.parent && now.parent !== (r.parent_id ?? '') && !(await send({ action: 'move', id: r.id, parent: now.parent }))) return; if (now.label.trim() !== r.label.trim()) await send({ action: 'rename', id: r.id, label: now.label }) })()}>Save</Button><Button variant="ghost" onClick={() => setEdit(null)}>Close</Button></>
                  : <><Button variant="ghost" disabled={busy} onClick={() => setEdit({ id: r.id, label: r.label.trim(), parent: r.parent_id ?? '' })}>Change</Button><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'active', id: r.id, active: !r.active })}>{r.active ? 'Retire' : 'Bring back'}</Button></>)}
              </div></td></tr>
          })}</tbody></table></div>{!rows.length && <span style={small}>Nothing to show.</span>}</Card>
        </>}
      </div>
    </div>
  )
}
const wordy = (s: string) => s.replace(/\s+/g, ' ').trim()
