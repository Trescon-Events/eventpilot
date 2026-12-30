'use client'
import { Fragment, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Badge, Button, Card, SearchableSelect, Toast } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, field, small, td, th } from '@/app/components/smart-data/kit'
import { Confirm, type Ask } from '@/app/components/smart-data/Confirm'
import { FieldForm, type Form } from '@/app/components/smart-data/FieldForm'
import { HUB_KINDS } from '@/app/lib/smart-data/hubspot-fields'
import type { Destination, MapPage, MapRow } from '@/app/lib/smart-data/mapping'

type Page = MapPage & { rules: Record<string, string>; admin: boolean }
type Choice = { name: string; label: string; type: string; native: boolean }
type Match = { options: { label: string; value: string }[]; open: { value: string; records: number }[]; done: { value: string; records: number; option: string }[] }
const GROUPS: [MapRow['group'], string, string][] = [
  ['person', 'People', 'What Apollo and Lusha tell us about a person.'],
  ['company', 'Companies', 'What they tell us about the company.'],
  ['ours', 'Added by Smart Data', 'These do not come from Apollo or Lusha.'],
]
const NEEDS_YES = 'After this, the mapping has to be approved again before anything can be sent to HubSpot.'
const MATCH_TITLE: Record<string, string> = { 'contact.industry': 'industry', 'contact.seniority': 'seniority' }
const n = (x: number) => Number(x).toLocaleString('en-GB')
const link = { background: 'none', border: 'none', padding: 0, color: 'var(--teal)', cursor: 'pointer', fontSize: 12.5, textDecoration: 'underline' } as const
/** The dropdown lists must be able to hang over the edge of a card. */
const FREE = { overflow: 'visible' } as const
const box = { ...field, padding: 0, width: '100%', maxWidth: 320 } as const

export default function FieldMappingPage() {
  const [d, setD] = useState<Page | null>(null), [choices, setChoices] = useState<Record<'contact' | 'company', Choice[]> | null>(null), [err, setErr] = useState(''), [open, setOpen] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null), [form, setForm] = useState<Form | null>(null), [done, setDone] = useState<string | null>(null)
  const load = useCallback(() => api<Page>('/api/smart-data/mapping').then(r => { if (r.error) setErr(r.error); else { setErr(''); setD(r) } }), [])
  const admin = !!d?.admin, loadChoices = useCallback(() => api<Record<'contact' | 'company', Choice[]>>('/api/smart-data/mapping?choices=1').then(r => r.error ? setErr(r.error) : setChoices(r)), [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (admin) void loadChoices() }, [admin, loadChoices])
  /** Sends one confirmed change. The mark says which mapping the person was looking at. */
  const change = (b: Record<string, unknown>, told: string, hub = false) => async (typed: string) => {
    const r = await api('/api/smart-data/mapping', { ...b, mark: d?.mark, ...(hub ? { typed } : {}) })
    await Promise.all([load(), ...(hub ? [loadChoices()] : [])])
    if (r.error) return r.error
    setDone(told); return null
  }
  const from = (r: MapRow) => r.apollo?.[0] ?? r.lusha?.[0] ?? r.smart.label

  /* ── Smart Data column ── */
  const putInto = (r: MapRow, to: string) => {
    if (to === (r.smart.key ?? '')) return
    const label = r.smart.choices.find(c => c.key === to)?.label ?? 'Not kept'
    setAsk({ title: 'Change where this is kept', lines: [{ what: `"${from(r)}" from Apollo and Lusha goes into this Smart Data field`, before: r.smart.label, after: label }], note: `It applies to the next lookups. Details already kept stay as they are. ${NEEDS_YES}`, action: 'Yes, change it', run: change({ action: 'source', key: r.key, to: to || null }, 'Smart Data field changed.') })
  }
  const newSmart = (r: MapRow, typed: string) => setForm({ title: 'New Smart Data field', about: `For "${from(r)}". The field is made in Smart Data only. You can send it to HubSpot afterwards.`, label: 'Name of the field', start: typed, next: v => { setForm(null); setAsk({ title: 'Make a new Smart Data field', lines: [{ what: 'New field in Smart Data', after: v.label }, { what: `"${from(r)}" goes into`, before: r.smart.label, after: v.label }], note: NEEDS_YES, action: 'Yes, make it', run: change({ action: 'smart_new', key: r.key, label: v.label }, `"${v.label}" was made in Smart Data.`) }) } })
  const renameSmart = (r: MapRow) => setForm({ title: 'Rename this Smart Data field', about: 'Only the name changes. What the field holds stays.', label: 'New name', start: r.smart.label, rename: true, next: v => { setForm(null); setAsk({ title: 'Rename a Smart Data field', lines: [{ what: 'Name in Smart Data', before: r.smart.label, after: v.label }], note: 'HubSpot is not changed.', action: 'Yes, rename it', run: change({ action: 'smart_rename', of: r.of, key: r.smart.key, label: v.label }, 'Smart Data field renamed.') }) } })
  const smart = (r: MapRow) => <>
    {(r.smart.choices.length > 0 || (r.group === 'unused' && !r.smart.fixed)) && admin
      ? <div style={box}><SearchableSelect compact ariaLabel={`Smart Data field for ${from(r)}`} options={r.smart.choices.map(c => ({ id: c.key, label: c.label }))} value={r.smart.key ?? ''} emptyOptionLabel="Not kept" onChange={v => putInto(r, v)} onCreate={t => newSmart(r, t)} createLabel="New Smart Data field" /></div>
      : r.smart.label}
    {r.smart.fixed && r.group !== 'ours' && <div style={small}>{r.smart.fixed}</div>}
    {r.smart.own && <div style={small}>Made on this page. {admin && <button type="button" style={link} onClick={() => renameSmart(r)}>Rename</button>}</div>}
  </>

  /* ── HubSpot column ── */
  const pointAt = (r: MapRow, t: Destination, to: string) => {
    if (!to || to === t.property) return
    const c = choices?.[t.object].find(x => x.name === to)
    setAsk({ title: 'Use another HubSpot field', lines: [{ what: `"${r.smart.label}" is written to this HubSpot ${t.object} field`, before: t.label ?? 'No field chosen', after: `${c?.label ?? to} (${to})` }], note: `HubSpot itself is not changed: no field is renamed, and what is in the old field stays there. ${NEEDS_YES}`, action: 'Yes, use this field', run: change({ action: 'set', key: t.key, property: to }, 'HubSpot field chosen.') })
  }
  const newHub = (r: MapRow, t: Destination, typed: string) => setForm({ title: `New HubSpot ${t.object} field`, about: `For "${r.smart.label}". HubSpot makes the internal name from it once, and that never changes afterwards.`, label: 'Name of the field in HubSpot', start: typed || r.smart.label, kinds: t.create, next: v => { setForm(null); setAsk({
    title: 'Create a field in HubSpot', lines: [{ what: `New ${t.object} field in HubSpot`, after: v.label }, { what: 'Kind', after: HUB_KINDS[v.kind][2] + (v.options.length ? `: ${v.options.join(', ')}` : '') }, { what: `"${r.smart.label}" is then written to`, before: t.label ?? 'No field chosen', after: v.label }], note: NEEDS_YES, action: 'Create it in HubSpot',
    hubspot: { type: v.label, warning: `A new ${t.object} field is added to our live HubSpot account. It cannot be removed from this page, only in HubSpot.` }, run: change({ action: 'hub_new', key: t.key, label: v.label, kind: v.kind, options: v.options }, `"${v.label}" was created in HubSpot.`, true) }) } })
  const renameHub = (t: Destination) => setForm({ title: 'Rename a field in HubSpot', about: `This changes the display name of the ${t.object} field "${t.label}" in HubSpot. Its internal name (${t.property}) and its data stay the same, so workflows and lists keep working.`, label: 'New display name', start: t.label ?? '', rename: true, next: v => { setForm(null); setAsk({
    title: 'Rename a field in HubSpot', lines: [{ what: `Display name in HubSpot (${t.property})`, before: t.label ?? '', after: v.label }], action: 'Rename it in HubSpot',
    hubspot: { type: v.label, warning: 'The new name appears for everyone, in contact and company records, lists, reports and workflows. Colleagues who know the old name should be told.' }, run: change({ action: 'hub_rename', object: t.object, property: t.property, label: v.label, was: t.label }, 'Field renamed in HubSpot.', true) }) } })
  const hubspot = (r: MapRow, t: Destination) => {
    const taken = new Set((d?.rows ?? []).flatMap(x => x.to).filter(x => x.object === t.object).map(x => x.property)), options = (choices?.[t.object] ?? []).filter(c => c.name === t.property || (t.kinds.includes(c.type) && !taken.has(c.name))).map(c => ({ id: c.name, label: c.label, sublabel: c.name }))
    if (t.property && !options.some(o => o.id === t.property)) options.push({ id: t.property, label: t.label ?? t.property, sublabel: t.property })
    return <>
      {t.native || !admin || !choices ? <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 8px', alignItems: 'center' }}>{t.label ?? 'No field chosen'}{t.native && <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink3)', border: '1px solid var(--border)', borderRadius: 6, padding: '1px 6px', whiteSpace: 'nowrap' }}>HubSpot default</span>}</span>
        : <div style={box}><SearchableSelect compact ariaLabel={`HubSpot ${t.object} field for ${r.smart.label}`} options={options} value={t.property ?? ''} placeholder="Choose a HubSpot field…" onChange={v => pointAt(r, t, v)} onCreate={t.create.length ? x => newHub(r, t, x) : undefined} createLabel="New HubSpot field" /></div>}
      {t.missing && <> <Badge color="red">No longer in HubSpot</Badge></>}
      <div style={small}>{t.object === 'contact' ? 'Contact' : 'Company'}{t.property ? `, ${t.property}` : ''}{!t.native && admin && t.property && !t.missing && <>. <button type="button" style={link} onClick={() => renameHub(t)}>Rename in HubSpot</button></>}</div>
      {t.note && <div style={small}>{t.note}</div>}
      {t.key in MATCH_TITLE && <div style={{ marginTop: 6 }}><Button variant="ghost" onClick={() => setOpen(open === t.key ? null : t.key)}>{open === t.key ? 'Close the values' : t.unmatched ? `${t.unmatched.values} value${t.unmatched.values === 1 ? '' : 's'} need${t.unmatched.values === 1 ? 's' : ''} a match` : 'See the matched values'}</Button></div>}
      {t.key === 'contact.countryList' && <div style={small}>Country names are matched in <Link href="/smart-data/fields">Fields and values</Link>.</div>}
    </>
  }
  const flip = (r: MapRow, t: Destination) => setAsk({ title: t.on ? 'Stop sending this to HubSpot' : 'Send this to HubSpot', lines: [{ what: `"${r.smart.label}" to the HubSpot ${t.object} field "${t.label}"`, before: t.on ? 'Sent' : 'Not sent', after: t.on ? 'Not sent' : 'Sent' }], note: `${t.on ? 'What is already in HubSpot stays there. ' : ''}${NEEDS_YES}`, action: t.on ? 'Yes, stop sending it' : 'Yes, send it', run: change({ action: 'send', key: t.key, on: !t.on }, t.on ? 'It is no longer sent.' : 'It is sent from now on.') })
  const sending = (r: MapRow, t: Destination) => t.always ? <span style={{ color: 'var(--ink3)' }}>Always</span>
    : <label style={{ display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}><input type="checkbox" aria-label={`Send ${r.smart.label} to the HubSpot ${t.object} field`} checked={t.on} disabled={!admin || !t.property} onChange={() => flip(r, t)} />{t.on ? 'Yes' : 'No'}</label>

  const provider = (x: [string, string] | null) => x ? <>{x[0]}<div style={{ ...small, overflowWrap: 'anywhere' }}>{x[1]}</div></> : <span style={{ color: 'var(--ink3)' }}>Not offered</span>
  const table = (rows: MapRow[]) => (
    <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8, tableLayout: 'fixed' }}>
      <colgroup><col style={{ width: '15%' }} /><col style={{ width: '14%' }} /><col style={{ width: '20%' }} /><col style={{ width: '28%' }} /><col style={{ width: 76 }} /><col style={{ width: '15%' }} /></colgroup>
      <thead><tr>{['Apollo', 'Lusha', 'Smart Data', 'HubSpot', 'Send', 'When it is written'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(r => {
        const to: (Destination | null)[] = r.to.length ? r.to : [null], span = to.length + (to.some(x => x && x.key === open) ? 1 : 0), ours = r.group === 'ours'
        return to.map((t, i) => <Fragment key={`${r.key}.${t?.key}`}>
          <tr>
            {i === 0 && <><td rowSpan={span} style={td}>{ours ? '' : provider(r.apollo)}</td><td rowSpan={span} style={td}>{ours ? '' : provider(r.lusha)}</td><td rowSpan={span} style={td}>{smart(r)}</td></>}
            <td style={td}>{t ? hubspot(r, t) : <span style={{ color: 'var(--ink3)' }}>Not sent</span>}</td><td style={td}>{t && sending(r, t)}</td><td style={{ ...td, color: 'var(--ink3)' }}>{t && (t.on ? d!.rules[t.rule] : 'Not sent')}</td>
          </tr>
          {t && open === t.key && <tr><td colSpan={3} style={td}><Values at={t.key} onAsk={setAsk} onSaved={async () => { await load(); setDone('Matches saved.') }} /></td></tr>}
        </Fragment>)
      })}</tbody>
    </table>
  )
  const unused = d?.rows.filter(r => r.group === 'unused') ?? []
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Field mapping" description="Where each piece of data comes from and where it goes: Apollo and Lusha, then Smart Data, then HubSpot." />
      <div style={{ padding: 24, maxWidth: 1400, display: 'grid', gap: 14 }}>
        <Err>{err}</Err>{!d && !err && <Card padded>Loading…</Card>}
        {d && <>
          <Card padded color={d.approved ? 'teal' : 'amber'}><div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}><span style={{ flex: 1 }}>{d.approved ? `Approved on ${d.approved.at.slice(0, 10).split('-').reverse().join('/')}. Any change to a field or a switch needs a new approval.` : 'Not approved. Nothing can be sent to HubSpot until a module admin approves this mapping.'}</span>{!d.approved && admin && <Button onClick={() => setAsk({ title: 'Approve this mapping', lines: [{ what: 'Smart Data may write to HubSpot', before: 'Not approved', after: `Approved: ${d.rows.flatMap(r => r.to).filter(t => t.on).length} HubSpot fields, as shown on this page` }], note: 'This approves which data goes to which field. The people in each request still need their own approval.', action: 'Yes, approve it', run: change({ action: 'approve' }, 'Mapping approved.') })}>Approve this mapping</Button>}</div></Card>
          <Providers d={d} onAsk={setAsk} change={change} />
          <Card padded><div style={{ fontSize: 13, display: 'grid', gap: 4 }}>
            <span>Our own records are used first, then HubSpot, then Apollo. Lusha is asked when there is still no usable email or phone number, and only fills what is missing.</span>
            <span>&quot;HubSpot default&quot; fields are matched automatically and cannot be changed. For the others, type in the box to find a field, or to make a new one.</span>
          </div></Card>
          {GROUPS.map(([g, title, about]) => <Card key={g} padded style={FREE}><b style={{ fontSize: 14 }}>{title}</b><div style={small}>{about}</div>{table(d.rows.filter(r => r.group === g))}</Card>)}
          {(unused.length > 0 || d.idle.length > 0) && <Card padded style={FREE}><b style={{ fontSize: 14 }}>Not used</b><div style={small}>Apollo and Lusha also send these. They are not kept. To keep one, choose or make a Smart Data field; it then moves up, where you can also send it to HubSpot.</div>
            {unused.length > 0 && table(unused)}
            {d.idle.map(f => <div key={`${f.of}.${f.key}`} style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, fontSize: 13 }}><span style={{ flex: 1 }}>Smart Data field <b>{f.label}</b>, made on this page. Nothing goes into it now.</span>{admin && <Button variant="ghost" onClick={() => setAsk({ title: 'Remove a Smart Data field', lines: [{ what: 'Smart Data field', before: f.label, after: 'Removed from this page' }], note: 'What it already holds stays in the records. HubSpot is not changed.', action: 'Yes, remove it', run: change({ action: 'smart_remove', of: f.of, key: f.key }, 'Smart Data field removed.') })}>Remove</Button>}</div>)}
          </Card>}
        </>}
      </div>
      {form && <FieldForm key={form.title} form={form} onClose={() => setForm(null)} />}
      {ask && <Confirm key={ask.title + ask.lines[0].what} ask={ask} onClose={() => setAsk(null)} />}
      <Toast message={done} onClose={() => setDone(null)} />
    </div>
  )
}

/** Have Apollo or Lusha renamed, dropped or added a field? */
function Providers({ d, onAsk, change }: { d: Page; onAsk: (a: Ask) => void; change: (b: Record<string, unknown>, told: string) => Ask['run'] }) {
  const p = d.providers, name = { apollo: 'Apollo', lusha: 'Lusha' }, seen = p.answers.map(a => `${n(a.now)} from ${a.provider}`).join(', ')
  const readFrom = (f: (typeof p.findings)[number], path: string) => { if (path) onAsk({ title: `Read this from another ${name[f.provider]} field`, lines: [{ what: `"${f.label}" is read from this ${name[f.provider]} field`, before: f.path, after: path }], note: 'Use this when the provider has renamed the field. It applies to the next lookups.', action: 'Yes, read it from there', run: change({ action: 'read_from', provider: f.provider, key: f.incoming, path }, 'Changed. The next lookups use it.') }) }
  const decide = (f: (typeof p.findings)[number], use: boolean) => onAsk({ title: use ? 'Add this field to the page' : 'Leave this field out', lines: [{ what: `New ${name[f.provider]} field`, after: use ? `${f.path}: listed under "Not used", where you can choose what to do with it` : `${f.path}: not shown again` }], action: use ? 'Yes, add it' : 'Yes, leave it out', run: change({ action: 'provider_field', provider: f.provider, path: f.path, use }, use ? 'Added under "Not used".' : 'Left out.') })
  return (
    <Card padded style={FREE} color={p.findings.some(f => f.used) ? 'red' : p.findings.length ? 'amber' : undefined}><div style={{ fontSize: 13, display: 'grid', gap: 8 }}>
      <b style={{ fontSize: 14 }}>Weekly check of Apollo and Lusha</b>
      <span>{p.findings.length ? `${p.findings.length} change${p.findings.length === 1 ? '' : 's'} to look at.` : 'No changes found in their fields.'} <span style={{ color: 'var(--ink3)' }}>{p.checkedAt ? `Last checked on ${p.checkedAt.slice(0, 10).split('-').reverse().join('/')}. ` : 'The first check has not run yet. '}Answers seen since: {seen}. It compares the answers we already pay for, so it uses no credits. Module admins and the DRT lead are told when something changes.</span></span>
      {p.findings.map(f => <div key={`${f.kind}${f.provider}${f.path}`} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--border-light)', paddingTop: 8 }}>
        <span style={{ flex: 1, minWidth: 260 }}>{f.text}</span>
        {d.admin && (f.kind === 'new' ? <><Button variant="ghost" onClick={() => decide(f, true)}>Add it</Button><Button variant="ghost" onClick={() => decide(f, false)}>Leave it out</Button></>
          : p.spare[f.provider].length > 0 && <div style={{ ...box, width: 260 }}><SearchableSelect compact ariaLabel={`Where ${f.label} comes from now`} options={p.spare[f.provider].map(x => ({ id: x, label: x }))} value="" placeholder="Renamed? Choose the new field…" onChange={v => readFrom(f, v)} /></div>)}
      </div>)}
    </div></Card>
  )
}

/** Our words that HubSpot's dropdown does not have. Several can be chosen, then saved together. */
function Values({ at, onAsk, onSaved }: { at: string; onAsk: (a: Ask) => void; onSaved: () => Promise<void> }) {
  const [m, setM] = useState<Match | null>(null), [err, setErr] = useState(''), [picked, setPicked] = useState<Record<string, string | null>>({}), EMPTY = '__empty', SHOW = 40
  const load = useCallback(() => api<Match>(`/api/smart-data/mapping?match=${at}`).then(r => r.error ? setErr(r.error) : setM(r)), [at])
  useEffect(() => { void load() }, [load])
  if (err) return <Err>{err}</Err>
  if (!m) return <span style={small}>Loading…</span>
  const label = (v: string | null | undefined) => v === null || v === undefined ? 'No match' : v === '' ? 'Left empty in HubSpot' : m.options.find(o => o.value === v)?.label ?? v
  const options = [{ id: EMPTY, label: 'Leave empty in HubSpot' }, ...m.options.map(o => ({ id: o.value, label: o.label }))], pairs = Object.entries(picked)
  const set = (value: string, option: string | null, was: string | null) => setPicked(p => { const rest = Object.fromEntries(Object.entries(p).filter(([k]) => k !== value)); return option === was ? rest : { ...rest, [value]: option } })
  const line = (value: string, records: number, was: string | null) => { const now = value in picked ? picked[value] : was; return (
    <div key={value} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}><span style={{ flex: 1, minWidth: 160 }}>{value} <span style={small}>{n(records)} record{Number(records) === 1 ? '' : 's'}{value in picked ? ', not saved yet' : ''}</span></span>
      <div style={{ ...box, width: 280 }}><SearchableSelect compact ariaLabel={`HubSpot value for ${value}`} options={options} value={now === '' ? EMPTY : now ?? ''} emptyOptionLabel="No match" onChange={v => set(value, v === EMPTY ? '' : v || null, was)} /></div></div>) }
  const save = () => onAsk({ title: `Save ${pairs.length} match${pairs.length === 1 ? '' : 'es'}`, lines: pairs.slice(0, 12).map(([v, o]) => ({ what: v, before: label(m.done.find(x => x.value === v)?.option), after: label(o) })), note: `${pairs.length > 12 ? `And ${pairs.length - 12} more. ` : ''}It applies to the next sends. HubSpot's own list is not changed, and no new approval is needed.`, action: 'Yes, save', run: async () => { const r = await api('/api/smart-data/mapping', { action: 'match', key: at, pairs: pairs.map(([value, option]) => ({ value, option })) }); if (r.error) return r.error; setPicked({}); await Promise.all([load(), onSaved()]); return null } })
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <b style={{ fontSize: 13 }}>Values HubSpot does not have ({MATCH_TITLE[at]})</b>
      <span style={small}>{m.open.length ? 'Until one is chosen, the HubSpot field is left empty for these records.' : 'Every value has a match.'}</span>
      {m.open.slice(0, SHOW).map(r => line(r.value, r.records, null))}
      {m.open.length > SHOW && <span style={small}>And {m.open.length - SHOW} more. The most used are shown first.</span>}
      {m.done.length > 0 && <b style={{ fontSize: 13, marginTop: 6 }}>Chosen by a person</b>}
      {m.done.map(r => line(r.value, r.records, r.option))}
      {pairs.length > 0 && <div><Button onClick={save}>Save {pairs.length} match{pairs.length === 1 ? '' : 'es'}</Button></div>}
    </div>
  )
}
