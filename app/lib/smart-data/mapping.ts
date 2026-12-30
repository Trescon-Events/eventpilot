import { createHash } from 'node:crypto'
import { supabaseAdmin } from '@/app/lib/supabase'
import { hubspotCall } from '@/app/lib/hubspot/crm-client'
import { ok } from './db'
import { TARGETS } from './target-rules'
import { chosenProperty, fieldsOf, HUB_KINDS, isOn, NEVER, optionFor, optionKey, propertyFor, type FieldDef, type HubKind, type Mapping, type PropertyDef } from './hubspot-fields'
import { allIncoming, allSmart, effectiveSources, goesTo, newKey, ownFields, pathOf, sourceProblem, type Of, type Sources } from './source-fields'
import { providerStatus, type ProviderStatus } from './provider-check'

/* The whole path of the data: Apollo and Lusha → Smart Data → HubSpot, and a module admin's approval of exactly that. Any change takes the approval away. */
type Obj = 'contact' | 'company'
export const effective = (m: Mapping): Mapping => Object.fromEntries((['contact', 'company'] as const).flatMap(o => fieldsOf(o, m).map(f => [`${o}.${f.key}`, propertyFor(o, f, m)])))
export function fieldAt(key: string, m: Mapping): { object: Obj; field: FieldDef } | null {
  const [object, name] = key.split('.'), field = object === 'contact' || object === 'company' ? fieldsOf(object, m).find(f => f.key === name) : undefined
  return field ? { object: object as Obj, field } : null
}

export async function getMapping(): Promise<{ /** with the fields people made */ mapping: Mapping; /** as it is saved */ raw: Mapping; sources: Sources; approved: { by: string; at: string } | null }> {
  const rows = ok(await supabaseAdmin.from('ld_settings').select('key, value').in('key', ['hubspotMapping', 'hubspotMappingApproved', 'sourceMapping'])) ?? []
  const value = (k: string) => rows.find(r => r.key === k)?.value, raw = (value('hubspotMapping') ?? {}) as Mapping, sources = (value('sourceMapping') ?? {}) as Sources
  const mapping: Mapping = { ...raw, ...Object.fromEntries(ownFields(sources).map(f => [`own.${f.of === 'person' ? 'contact' : 'company'}.${f.key}`, f.label])) }
  const a = value('hubspotMappingApproved') as { by: string; at: string; list: Mapping } | undefined
  const now = { ...effective(mapping), ...effectiveSources(sources) }, same = !!a && Object.keys(now).every(k => k in a.list ? a.list[k] === now[k] : now[k] === null)
  return { mapping, raw, sources, approved: same ? { by: a!.by, at: a!.at } : null }
}
const save = async (key: string, value: unknown, staffId: string) => { ok(await supabaseAdmin.from('ld_settings').upsert({ key, value, updated_by: staffId, updated_at: new Date().toISOString() })) }

/** Stands for the mapping as someone saw it, so a change is never made on top of one they have not seen. */
export const markOf = (x: { raw: Mapping; sources: Sources }) => createHash('sha256').update(JSON.stringify([x.raw, x.sources].map(o => Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1)))).digest('hex').slice(0, 16)

/** For the lookups: the same choices, read at most once a minute. */
let held: { at: number; sources: Sources } | null = null
export async function sourcesNow(): Promise<Sources> {
  if (!held || Date.now() - held.at > 60_000) held = { at: Date.now(), sources: (ok(await supabaseAdmin.from('ld_settings').select('value').eq('key', 'sourceMapping').maybeSingle())?.value ?? {}) as Sources }
  return held.sources
}

// HubSpot's own list of fields, for the names people know and for choosing.
export interface Prop { name: string; label: string; type: string; fieldType: string; native: boolean; writable: boolean; options: { label: string; value: string }[] }
const lists: Partial<Record<Obj, { at: number; props: Prop[] }>> = {}
export async function properties(object: Obj, fresh = false): Promise<Prop[]> {
  const have = lists[object]
  if (!fresh && have && Date.now() - have.at < 10 * 60_000) return have.props
  const r = await hubspotCall('GET', `/crm/v3/properties/${object === 'contact' ? 'contacts' : 'companies'}`)
  if (r.status >= 300) throw new Error(`HubSpot's field list could not be read (${r.status}).`)
  type Raw = { name: string; label: string; type: string; fieldType: string; hubspotDefined?: boolean; calculated?: boolean; hidden?: boolean; modificationMetadata?: { readOnlyValue?: boolean }; options?: { label: string; value: string }[] }
  const props = (r.body.results as Raw[]).map(p => ({ name: p.name, label: p.label, type: p.type, fieldType: p.fieldType, native: !!p.hubspotDefined, writable: !p.calculated && !p.hidden && !p.modificationMetadata?.readOnlyValue && !NEVER.test(p.name), options: p.options ?? [] }))
  lists[object] = { at: Date.now(), props }
  return props
}
/** Which kinds of HubSpot field can hold this. The wrong kind would refuse the value or lose it. */
const LISTS = ['l1', 'l2', 'countryList', 'source', ...TARGETS.map(f => `target_${f}`)]
export const kindsFor = (f: FieldDef): string[] => ['emailCheckedOn', 'enrichedOn'].includes(f.key) ? ['date'] : f.key === 'doNotCall' ? ['bool'] : LISTS.includes(f.key) ? ['enumeration'] : f.key === 'tags' ? ['string'] : ['string', 'enumeration', 'number']

/** Points one field at another HubSpot field, after checking that HubSpot has it and that it can hold the data. Nothing is renamed in HubSpot. */
export async function setMapping(key: string, property: string | null, staffId: string): Promise<string | null> {
  const { mapping, raw } = await getMapping(), x = fieldAt(key, mapping)
  if (!x) return 'Unknown field.'
  const { object, field } = x
  if (field.native) return 'This is a HubSpot default field. It cannot be changed here.'
  if (property) {
    if (NEVER.test(property)) return 'Smart Data never writes to that HubSpot field.'
    const p = (await properties(object)).find(q => q.name === property)
    if (!p) return `HubSpot has no field called "${property}".`
    if (!p.writable) return 'HubSpot does not allow that field to be changed.'
    if (!kindsFor(field).includes(p.type)) return `"${p.label}" is a different kind of field, so it cannot hold "${field.label}".`
    const other = fieldsOf(object, mapping).find(f => f.key !== field.key && chosenProperty(object, f, mapping) === property)
    if (other) return `"${p.label}" is already used for "${other.label}".`
  }
  // Choosing a field for something that had none means it should be sent.
  await save('hubspotMapping', { ...raw, [key]: property, ...(property && !chosenProperty(object, field, mapping) ? { [`on.${key}`]: 'yes' } : {}) }, staffId)
  return null
}
export async function setSending(key: string, on: boolean, staffId: string): Promise<string | null> {
  const { mapping, raw } = await getMapping(), x = fieldAt(key, mapping)
  if (!x) return 'Unknown field.'
  if (x.field.always) return 'This is always sent: HubSpot needs it to find or list people, or to leave them alone.'
  if (on && !chosenProperty(x.object, x.field, mapping)) return 'Choose the HubSpot field first.'
  await save('hubspotMapping', { ...raw, [`on.${key}`]: on ? 'yes' : 'no' }, staffId)
  return null
}
export async function setSource(key: string, to: string | null, staffId: string): Promise<string | null> {
  const { sources } = await getMapping(), no = sourceProblem(key, to, sources)
  if (no) return no
  await save('sourceMapping', { ...sources, [key]: to }, staffId)
  held = null
  return null
}
/* Without these, contacts would arrive unlabelled or in no marketing list, or a do-not-call number would arrive looking like any other. */
export async function approveMapping(staffId: string): Promise<string | null> {
  const { mapping, sources } = await getMapping(), now = effective(mapping), none = fieldsOf('contact', mapping).filter(f => f.always && !now[`contact.${f.key}`]).map(f => f.label)
  if (none.length) return `Choose a HubSpot field first for: ${none.join(', ')}.`
  for (const o of ['contact', 'company'] as const) {
    const live = await properties(o, true), lost = fieldsOf(o, mapping).filter(f => { const p = propertyFor(o, f, mapping); return p && !live.some(q => q.name === p) }).map(f => f.label)
    if (lost.length) return `HubSpot no longer has the field chosen for: ${lost.join(', ')}. Choose another, or switch it off.`
  }
  const empty = ['jobTitle', 'country'].filter(k => !allIncoming(sources).some(i => goesTo(i, sources) === k)).map(k => allSmart(sources).find(f => f.key === k)!.label)
  if (empty.length) return `Every contact needs these, so choose what fills them: ${empty.join(', ')}.`
  await save('hubspotMappingApproved', { by: staffId, at: new Date().toISOString(), list: { ...now, ...effectiveSources(sources) } }, staffId)
  return null
}

// Our words that HubSpot's dropdown does not have. A person chooses once; it is kept for everyone.
export const MATCHED: Record<string, string> = { 'contact.industry': 'industry', 'contact.seniority': 'seniority' }
export type Chosen = Record<string, Record<string, string>>
export const chosenValues = async (): Promise<Chosen> => (ok(await supabaseAdmin.from('ld_settings').select('value').eq('key', 'hubspotValues').maybeSingle())?.value ?? {}) as Chosen
/** The definitions with those choices added, for the send. */
export async function withChosen<T extends Record<Obj, Record<string, PropertyDef>>>(defs: T, mapping: Mapping): Promise<T> {
  const chosen = await chosenValues()
  for (const key of Object.keys(MATCHED)) {
    const { object, field } = fieldAt(key, mapping)!, p = propertyFor(object, field, mapping)
    if (p && defs[object][p] && chosen[key]) defs[object][p] = { ...defs[object][p], chosen: chosen[key] }
  }
  return defs
}
export async function matches(key: string): Promise<{ options: { label: string; value: string }[]; open: { value: string; records: number }[]; done: { value: string; records: number; option: string }[] } | null> {
  const { mapping } = await getMapping(), x = MATCHED[key] ? fieldAt(key, mapping) : null
  if (!x) return null
  const name = chosenProperty(x.object, x.field, mapping), p = name ? (await properties(x.object)).find(q => q.name === name) : undefined
  if (!p || p.type !== 'enumeration') return { options: [], open: [], done: [] }
  const [counts, all] = await Promise.all([supabaseAdmin.rpc('ld_value_counts', { p_field: MATCHED[key] }), chosenValues()]), mine = all[key] ?? {}, def = { type: p.type, fieldType: p.fieldType, options: p.options, chosen: mine }
  const rows = (ok(counts) ?? []) as { value: string; records: number }[], picked = (v: string) => mine[optionKey(v)]
  return { options: p.options, open: rows.filter(r => picked(r.value) !== '' && !optionFor(def, r.value)), done: rows.filter(r => picked(r.value) !== undefined).map(r => ({ ...r, option: picked(r.value) })) }
}
/** For each of our words: HubSpot's value, "" to leave it empty on purpose, or null to undo the choice. */
export async function setMatches(key: string, pairs: { value: string; option: string | null }[], staffId: string): Promise<string | null> {
  const m = await matches(key)
  if (!m || !pairs.length || pairs.length > 200 || pairs.some(p => !optionKey(p.value))) return 'Unknown value.'
  if (pairs.some(p => p.option && !m.options.some(o => o.value === p.option))) return 'Choose one of HubSpot\'s values.'
  const all = await chosenValues(), mine = { ...all[key] }
  for (const p of pairs) { if (p.option === null) delete mine[optionKey(p.value)]; else mine[optionKey(p.value)] = p.option }
  await save('hubspotValues', { ...all, [key]: mine }, staffId)
  return null
}

/* ── Fields people make in Smart Data ── */
const tidy = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim()
const slug = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60).replace(/_+$/, '')
const sameName = (a: string, b: string) => optionKey(a) === optionKey(b)
function nameProblem(label: string): string | null {
  if (label.length < 2 || label.length > 80) return 'Give a name of 2 to 80 characters.'
  return /[a-z]/i.test(slug(label)) ? null : 'Use at least one English letter in the name.'
}
/** Makes a Smart Data field and puts the row's data into it. */
export async function newSmartField(row: string, name: unknown, staffId: string): Promise<string | null> {
  const label = tidy(name), { sources } = await getMapping(), i = allIncoming(sources).find(x => x.key === row), key = `my_${slug(label)}`, no = nameProblem(label)
  if (no) return no
  if (!i || i.fixed) return 'Unknown field.'
  const has = allSmart(sources).find(f => f.of === i.of && (f.key === key || sameName(f.label, label)))
  if (has) return `Smart Data already has a field called "${has.label}".`
  await save('sourceMapping', { ...sources, [`own.${i.of}.${key}`]: label, [i.key]: key }, staffId)
  held = null
  return null
}
export async function renameSmartField(of: Of, key: string, name: unknown, staffId: string): Promise<string | null> {
  const label = tidy(name), { sources } = await getMapping(), no = nameProblem(label)
  if (no) return no
  if (!ownFields(sources).some(f => f.of === of && f.key === key)) return 'Only a field made on this page can be renamed.'
  if (allSmart(sources).some(f => f.of === of && f.key !== key && sameName(f.label, label))) return `Smart Data already has a field called "${label}".`
  await save('sourceMapping', { ...sources, [`own.${of}.${key}`]: label }, staffId)
  held = null
  return null
}
/** Takes the field off the page. What it holds stays in the records, and comes back when a field with the same name is made again. */
export async function removeSmartField(of: Of, key: string, staffId: string): Promise<string | null> {
  const { sources, raw } = await getMapping(), id = `own.${of}.${key}`, object = of === 'person' ? 'contact' : 'company'
  if (!(id in sources)) return 'Only a field made on this page can be removed.'
  if (allIncoming(sources).some(i => i.of === of && goesTo(i, sources) === key)) return 'Set it to "Not kept" first.'
  await save('hubspotMapping', Object.fromEntries(Object.entries(raw).filter(([k]) => k !== `${object}.${key}` && k !== `on.${object}.${key}`)), staffId)
  await save('sourceMapping', Object.fromEntries(Object.entries(sources).filter(([k]) => k !== id)), staffId)
  held = null
  return null
}

/* ── Writing to HubSpot itself: only a new field, or the display name of one of our own fields. The person has typed the name to confirm it. ── */
export const canCreate = (f: FieldDef): HubKind[] => { const k = kindsFor(f); return f.native || LISTS.includes(f.key) ? [] : k.includes('date') ? ['date'] : f.key === 'tags' ? ['long'] : k.length === 3 ? ['text', 'long', 'number', 'select'] : [] }
const place = (o: Obj) => o === 'contact' ? 'contacts' : 'companies'
const refused = (status: number, message: unknown) => status === 403 ? 'HubSpot did not allow it: the key may not edit field definitions.' : `HubSpot refused it (${status}): ${String(message ?? '').slice(0, 200)}`
export async function newHubField(key: string, b: { label?: unknown; kind?: unknown; options?: unknown; typed?: unknown }, staffId: string): Promise<{ error: string } | { name: string }> {
  const { mapping } = await getMapping(), x = fieldAt(key, mapping), label = tidy(b.label), kind = String(b.kind) as HubKind, bad = (error: string) => ({ error })
  if (!x || !canCreate(x.field).includes(kind)) return bad('A HubSpot field of this kind cannot be made for this row.')
  const no = nameProblem(label)
  if (no) return bad(no)
  if (b.typed !== label) return bad('Type the name exactly as shown to confirm.')
  const options = kind === 'select' ? [...new Map((Array.isArray(b.options) ? b.options : []).map(tidy).filter(Boolean).map(o => [optionKey(o), o])).values()] : []
  if (kind === 'select' && (!options.length || options.length > 500 || options.some(o => o.length > 200 || o.includes(';')))) return bad('Give the choices of the dropdown, one per line, without semicolons.')
  const live = await properties(x.object, true), s = slug(label), name = /^[a-z]/.test(s) ? s : `f_${s}`, has = live.find(p => sameName(p.label, label)) ?? live.find(p => p.name === name)
  if (has) return bad(`HubSpot already has "${has.label}" (${has.name}). Choose it from the list instead.`)
  if (NEVER.test(name)) return bad('Smart Data may not write to a field with that name. Choose another name.')
  const [type, fieldType] = HUB_KINDS[kind]
  const r = await hubspotCall('POST', `/crm/v3/properties/${place(x.object)}`, { groupName: x.object === 'contact' ? 'contactinformation' : 'companyinformation', name, label, type, fieldType, description: 'Made on the Field mapping page of Smart Data (EventPilot).', ...(options.length ? { options: options.map((o, i) => ({ label: o, value: o, displayOrder: i, hidden: false })) } : {}) })
  if (r.status >= 300) return bad(refused(r.status, r.body?.message))
  // Read it back: only what HubSpot really has counts.
  const now = (await properties(x.object, true)).find(p => p.name === name)
  if (!now || now.label !== label) return bad(`HubSpot accepted "${label}" but does not show it yet. Reload this page in a minute and choose it from the list.`)
  const e = await setMapping(key, name, staffId)
  return e ? bad(`The field was made in HubSpot, but it could not be chosen here: ${e}`) : { name }
}
export async function renameHubField(object: Obj, property: string, b: { label?: unknown; was?: unknown; typed?: unknown }): Promise<string | null> {
  const { mapping } = await getMapping(), label = tidy(b.label), no = nameProblem(label)
  if (no) return no
  if (b.typed !== label) return 'Type the name exactly as shown to confirm.'
  if (!fieldsOf(object, mapping).some(f => chosenProperty(object, f, mapping) === property)) return 'Only a field used on this page can be renamed.'
  const live = await properties(object, true), p = live.find(q => q.name === property)
  if (!p) return 'HubSpot no longer has this field.'
  if (p.native) return 'This is a HubSpot default field. It cannot be changed here.'
  if (p.label !== b.was) return `The name in HubSpot is now "${p.label}". Look at it again before changing it.`
  if (p.label === label) return 'That is already its name.'
  const has = live.find(q => q.name !== property && sameName(q.label, label))
  if (has) return `HubSpot already has another field called "${has.label}" (${has.name}).`
  const r = await hubspotCall('PATCH', `/crm/v3/properties/${place(object)}/${property}`, { label })
  if (r.status >= 300) return refused(r.status, r.body?.message)
  const now = (await properties(object, true)).find(q => q.name === property)
  return now?.label === label && now.type === p.type && now.options.length === p.options.length ? null : 'HubSpot accepted the change, but shows something else. Please check this field in HubSpot.'
}

/* ── After Apollo or Lusha changed something ── */
type Provider = 'apollo' | 'lusha'
export async function readFrom(provider: Provider, row: string, path: string, staffId: string): Promise<string | null> {
  const { sources } = await getMapping(), i = allIncoming(sources).find(x => x.key === row), usual = i?.[provider]?.[1]
  if (!i || !usual) return 'Unknown field.'
  if (path !== usual && !(await providerStatus()).spare[provider].includes(path)) return 'That field was not seen in recent answers.'
  await save('sourceMapping', Object.fromEntries([...Object.entries(sources).filter(([k]) => k !== `path.${provider}.${row}`), ...(path === usual ? [] : [[`path.${provider}.${row}`, path]])]), staffId)
  held = null
  return null
}
/** A provider field that appeared later: add it to the page, or leave it. */
export async function newProviderField(provider: Provider, path: string, use: boolean, staffId: string): Promise<string | null> {
  if (!(await providerStatus()).findings.some(f => f.kind === 'new' && f.provider === provider && f.path === path)) return 'That field is not new any more.'
  const { sources } = await getMapping()
  await save('sourceMapping', { ...sources, ...(use ? { [`new.${newKey(provider, path)}`]: `${provider}|${path}` } : { [`ignore.${provider}.${path}`]: 'yes' }) }, staffId)
  held = null
  return null
}

/* ── What the page shows ── */
export interface Destination { key: string; object: Obj; property: string | null; label: string | null; native: boolean; missing: boolean; on: boolean; always: boolean; rule: FieldDef['rule']; note?: string; kinds: string[]; create: HubKind[]; unmatched?: { values: number; records: number } }
export interface MapRow { key: string; of: Of; group: 'person' | 'company' | 'ours' | 'unused'; apollo: [string, string] | null; lusha: [string, string] | null; smart: { key: string | null; label: string; own: boolean; fixed: string | null; choices: { key: string; label: string }[] }; to: Destination[] }
export interface MapPage { mark: string; rows: MapRow[]; approved: { by: string; at: string } | null; providers: ProviderStatus; /** made by people, with nothing going into them */ idle: { of: Of; key: string; label: string }[] }
/** Which HubSpot fields the fixed details go to. */
const FIXED_TO: Record<string, string[]> = { firstName: ['contact.firstName'], lastName: ['contact.lastName'], linkedin: ['contact.linkedin', 'contact.linkedinNative'], phones: ['contact.mobile', 'contact.phone', 'contact.doNotCall'], companyName: ['contact.company', 'company.name'], companyWebsite: ['contact.website', 'company.domain'] }

export async function mapPage(): Promise<MapPage> {
  const m = await getMapping(), { mapping, sources, approved } = m, [contact, company, providers, ...unmatched] = await Promise.all([properties('contact'), properties('company'), providerStatus(), ...Object.keys(MATCHED).map(k => matches(k))]), names = { contact, company }
  const open = Object.fromEntries(Object.keys(MATCHED).map((k, i) => [k, { values: unmatched[i]!.open.length, records: unmatched[i]!.open.reduce((a, r) => a + Number(r.records), 0) }]))
  const all = (['contact', 'company'] as const).flatMap(o => fieldsOf(o, mapping).map(f => ({ key: `${o}.${f.key}`, from: f.from ?? f.key, own: f.own ? o : null }))), smart = allSmart(sources), incoming = allIncoming(sources)
  const toOf = (from: string, of: Of) => all.filter(f => f.from === from && (!f.own || f.own === (of === 'person' ? 'contact' : 'company'))).map(f => f.key)
  const dest = (key: string): Destination => {
    const { object, field: f } = fieldAt(key, mapping)!, property = chosenProperty(object, f, mapping), p = names[object].find(q => q.name === property)
    return { key, object, property, label: p?.label ?? property, native: !!f.native, missing: !!property && !p, on: isOn(object, f, mapping) && !!property, always: !!f.always, rule: f.rule, note: f.note?.startsWith('Needs a new') && property ? undefined : f.note, kinds: kindsFor(f), create: canCreate(f), unmatched: open[key]?.values ? open[key] : undefined }
  }
  const taken = new Set(incoming.map(i => `${i.of}.${goesTo(i, sources)}`)), used = new Set<string>(), rows: MapRow[] = []
  for (const i of incoming) {
    const to = goesTo(i, sources), keys = i.fixed ? FIXED_TO[i.key] ?? [] : to ? toOf(to, i.of) : [], s = smart.find(f => f.key === to && f.of === i.of)
    keys.forEach(k => used.add(k))
    const destinations = keys.map(dest), at = (p: Provider): [string, string] | null => i[p] ? [i[p]![0], pathOf(i, p, sources)!] : null
    // The email is how a contact is found, so it is not one of the fields that can be chosen or switched off.
    if (i.key === 'email') destinations.push({ key: 'contact.email', object: 'contact', property: 'email', label: names.contact.find(p => p.name === 'email')?.label ?? 'Email', native: true, missing: false, on: true, always: true, rule: 'fill', note: 'Contacts are found by it. An address already in HubSpot is never changed.', kinds: [], create: [] })
    rows.push({ key: i.key, of: i.of, group: i.fixed || to ? i.of : 'unused', apollo: at('apollo'), lusha: at('lusha'), smart: { key: to, label: i.fixed ?? s?.label ?? 'Not kept', own: !!s?.own, fixed: i.fixed ? 'Used to recognise people and companies' : null, choices: i.fixed ? [] : smart.filter(f => f.of === i.of && (f.key === to || !taken.has(`${f.of}.${f.key}`))).map(f => ({ key: f.key, label: f.label })) }, to: destinations })
  }
  // Kept already, but nothing fills it any more: what we hold is still sent.
  const rest = all.filter(f => !used.has(f.key) && !f.own)
  for (const from of [...new Set(rest.map(f => f.from))]) {
    const keys = rest.filter(f => f.from === from).map(f => f.key), s = smart.find(f => f.key === from && !f.own)
    if (s && !keys.some(k => { const x = fieldAt(k, mapping)!; return isOn(x.object, x.field, mapping) })) continue
    rows.push({ key: `ours.${from}`, of: s?.of ?? 'person', group: s ? s.of : 'ours', apollo: null, lusha: null, smart: { key: from, label: s?.label ?? fieldAt(keys[0], mapping)!.field.label, own: false, fixed: s ? 'Nothing fills this now. What we hold is still sent.' : 'Added by Smart Data', choices: [] }, to: keys.map(dest) })
  }
  return { mark: markOf(m), rows, approved, providers, idle: ownFields(sources).filter(f => !taken.has(`${f.of}.${f.key}`)).map(f => ({ of: f.of, key: f.key, label: f.label })) }
}
