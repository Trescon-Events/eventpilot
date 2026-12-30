// The event and target of every lookup and request (PRD phase 2A, 2.1 to 2.4): what people may choose, checked again here, and the tags that follow. Server only.
import { supabaseAdmin } from '@/app/lib/supabase'
import type { Abilities } from './roles'
import { allRows, ok, parts } from './db'
import { getSettings } from './settings'
import { nameKey } from './normalize'
import { allLinks, findPlace, heldEvents, places, targetValues, type Kind, type Link, type Place } from './event-targets'
import { choiceProblem, fieldsFor, resolve, resolveWaiting, TARGET_LABEL, targetsFor, type EventTarget, type Resolved, type TargetValue } from './target-rules'
import type { ValueRow } from './value-sync'

export interface Tag { kind: Kind; id: string; field: string; values: string[]; ask: boolean }
const uuid = /^[0-9a-f-]{36}$/i
const show = (v: ValueRow): TargetValue => ({ id: v.id, label: v.label.trim(), variant: v.variant, sent: v.contact_label !== null })
const eventIds = (k: Kind, id: string) => (k === 'event' ? { event_id: id, umbrella_id: null } : { event_id: null, umbrella_id: id })

function group(links: Pick<Link, 'event_id' | 'umbrella_id' | 'field' | 'value_id' | 'status'>[], values: Map<string, ValueRow>): Map<string, Record<string, EventTarget>> {
  const out = new Map<string, Record<string, EventTarget>>()
  for (const l of links) {
    const v = l.value_id ? values.get(l.value_id) : undefined
    if (!v?.active || (l.status !== 'confirmed' && l.status !== 'suggested')) continue
    const key = (l.event_id ?? l.umbrella_id)!, at = out.get(key) ?? {}
    at[l.field] ??= { confirmed: [], suggested: [] }; at[l.field][l.status].push(show(v)); out.set(key, at)
  }
  return out
}

/** The fields this person may use, for a normal and for a bespoke event. */
export async function fieldsOf(who: { staffId: string; can: Abilities }) {
  const [s, settings] = await Promise.all([supabaseAdmin.from('staff_members').select('department').eq('id', who.staffId).maybeSingle(), getSettings()]), dept = ok(s)?.department ?? null
  return (type: string | null) => fieldsFor(dept, who.can.drt || who.can.admin, settings.departmentTargets, type)
}
export interface EventChoice extends Pick<Place, 'kind' | 'id' | 'name' | 'type' | 'start' | 'series'> { past: boolean; hold: string | null; fields: string[]; targets: Record<string, EventTarget> }
/** Every event someone can choose, with its targets. For requests every target is offered, because the purpose decides. */
export async function eventChoices(who: { staffId: string; can: Abilities }, all = false): Promise<EventChoice[]> {
  const [list, links, values, held, fields] = await Promise.all([places(), allLinks(), targetValues(), heldEvents(), fieldsOf(who)]), by = group(links, new Map(values.map(v => [v.id, v])))
  return list.filter(e => !e.cancelled && !/^zz test/i.test(e.name)).map(e => { const f = all ? targetsFor(e.type) : fields(e.type), t = by.get(e.id) ?? {}; return { kind: e.kind, id: e.id, name: e.name, type: e.type, start: e.start, series: e.series, past: e.over && !!e.start, hold: held[e.id] ?? null, fields: f, targets: Object.fromEntries(f.filter(x => t[x]).map(x => [x, t[x]])) } })
}
async function targetOf(kind: Kind, id: string, field: string): Promise<EventTarget> {
  const links = (ok(await supabaseAdmin.from('ld_event_targets').select('event_id, umbrella_id, field, value_id, status').eq(`${kind}_id`, id).eq('field', field)) ?? []) as Pick<Link, 'event_id' | 'umbrella_id' | 'field' | 'value_id' | 'status'>[]
  const ids = links.map(l => l.value_id).filter((x): x is string => !!x), values = ids.length ? ok(await supabaseAdmin.from('ld_field_values').select('id, label, variant, active, contact_label').in('id', ids)) as unknown as ValueRow[] : []
  return group(links, new Map(values.map(v => [v.id, v]))).get(id)?.[field] ?? { confirmed: [], suggested: [] }
}
export const confirmedFor = async (kind: Kind, id: string, field: string) => (await targetOf(kind, id, field)).confirmed

const list = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && uuid.test(x)))].slice(0, 10)
/** One choice of event and target, or why it is not allowed. The same rules as on the page. */
export async function checkChoice(place: { kind: Kind; id: string; name: string }, field: string, values: unknown, ask: unknown): Promise<Tag | { error: string }> {
  const t = await targetOf(place.kind, place.id, field), wanted = list(values), wrong = choiceProblem(t, wanted, ask === true)
  if (wrong) return { error: `${place.name}, ${TARGET_LABEL[field]}: ${wrong}` }
  const known = new Set([...t.confirmed, ...t.suggested].map(v => v.id))
  return { kind: place.kind, id: place.id, field, values: wanted.filter(v => known.has(v)), ask: ask === true && !t.confirmed.length }
}
/** The events of a lookup. The first one is the main event, and pays for it. */
export async function checkTags(who: { staffId: string; can: Abilities }, raw: unknown): Promise<Tag[] | { error: string }> {
  const rows = (Array.isArray(raw) ? raw : []) as Record<string, unknown>[], fields = await fieldsOf(who), out: Tag[] = [], seen = new Set<string>()
  if (!rows.length) return { error: 'Choose the event and target this person is for.' }
  if (rows.length > 40) return { error: 'That is too many events at once.' }
  for (const r of rows) {
    const place = await findPlace(r?.kind, r?.id), field = String(r?.field ?? '')
    if (!place) return { error: 'Choose the event this person is for.' }
    if (!fields(place.type).includes(field)) return { error: `Your team does not use this target for ${place.name}.` }
    if (seen.has(`${place.id} ${field}`)) continue
    seen.add(`${place.id} ${field}`)
    const t = await checkChoice(place, field, r.values, r.ask)
    if ('error' in t) return t
    out.push(t)
  }
  return out
}

/** Gives a person their tags. Tags are added, never replaced; the same tag twice is one tag. */
export async function giveTags(contactId: string, tags: { kind: Kind; id: string; valueIds: string[]; main: boolean }[], from: { source: 'lookup' | 'request'; staffId: string | null; requestId?: string }): Promise<void> {
  for (const t of tags) for (const value_id of t.valueIds) {
    const r = await supabaseAdmin.from('ld_contact_targets').insert({ contact_id: contactId, value_id, ...eventIds(t.kind, t.id), main: t.main, source: from.source, staff_id: from.staffId, request_id: from.requestId ?? null })
    if (r.error && r.error.code !== '23505') throw new Error(r.error.message)
  }
}

/* ── Lookups ── */
type Waiting = { id: string; lookup_id: string; event_id: string | null; umbrella_id: string | null; field: string; value_ids: string[]; main: boolean; lookup: { contact_id: string | null; staff_id: string | null; result: string | null } }
const WAITING = 'id, lookup_id, event_id, umbrella_id, field, value_ids, main, lookup:ld_lookups!inner(contact_id, staff_id, result)'
async function apply(rows: Waiting[], how: { choose?: string[]; late?: boolean } = {}): Promise<number> {
  const targets = new Map<string, EventTarget>(); let n = 0
  for (const w of rows) {
    const kind: Kind = w.event_id ? 'event' : 'umbrella', id = (w.event_id ?? w.umbrella_id)!, k = `${id} ${w.field}`
    if (!targets.has(k)) targets.set(k, await targetOf(kind, id, w.field))
    const t = targets.get(k)!, values = how.late ? resolveWaiting(t, how.choose ?? w.value_ids) : resolve(t.confirmed, w.value_ids).values
    if (!values.length || !w.lookup.contact_id) continue
    await giveTags(w.lookup.contact_id, [{ kind, id, valueIds: values.map(v => v.id), main: w.main }], { source: 'lookup', staffId: w.lookup.staff_id })
    ok(await supabaseAdmin.from('ld_lookup_targets').update({ applied_at: new Date().toISOString() }).eq('id', w.id))
    n++
  }
  return n
}
/** Remembers what a lookup is for, before anything is paid. */
export async function noteLookup(lookupId: string, tags: Tag[]): Promise<void> {
  ok(await supabaseAdmin.from('ld_lookups').update(eventIds(tags[0].kind, tags[0].id)).eq('id', lookupId))
  await noteTags(lookupId, tags, tags[0].id)
}
const noteTags = async (lookupId: string, tags: Tag[], mainId: string | null) => { ok(await supabaseAdmin.from('ld_lookup_targets').insert(tags.map(t => ({ lookup_id: lookupId, ...eventIds(t.kind, t.id), field: t.field, value_ids: t.values, main: t.id === mainId })))) }
/** Another event for someone just looked up. Costs nothing. Says whether its target is already there. */
export async function tagLookup(who: { staffId: string; can: Abilities }, lookupId: string, raw: unknown): Promise<{ waiting: boolean; tags: Tag[] } | { error: string }> {
  const l = uuid.test(lookupId) ? ok(await supabaseAdmin.from('ld_lookups').select('contact_id').eq('id', lookupId).eq('staff_id', who.staffId).in('result', ['found', 'partly_found']).maybeSingle()) : null
  if (!l?.contact_id) return { error: 'This lookup was not found.' }
  const tags = await checkTags(who, raw)
  if ('error' in tags) return tags
  await noteTags(lookupId, tags, null)
  return { waiting: (await applyLookup(lookupId)) < tags.length, tags }
}
export const applyLookup = async (lookupId: string) => apply(ok(await supabaseAdmin.from('ld_lookup_targets').select(WAITING).eq('lookup_id', lookupId).is('applied_at', null)) as unknown as Waiting[])
const waitingFor = (kind: Kind, id: string, field: string) => allRows<Waiting>((a, b) => supabaseAdmin.from('ld_lookup_targets').select(WAITING).eq(`${kind}_id`, id).eq('field', field).is('applied_at', null).not('lookup.contact_id', 'is', null).in('lookup.result', ['found', 'partly_found']).order('id').range(a, b))
/** After someone set an event's target: the people who were looked up before that get it too. `choose` answers Free or Paid for them. */
export const applyWaiting = async (kind: Kind, id: string, field: string, choose?: string[]) => apply(await waitingFor(kind, id, field), { choose, late: true })
/** "event id field" → how many people wait for that target. */
export async function waitingCounts(): Promise<Record<string, number>> {
  const rows = await allRows<Waiting>((a, b) => supabaseAdmin.from('ld_lookup_targets').select(WAITING).is('applied_at', null).not('lookup.contact_id', 'is', null).in('lookup.result', ['found', 'partly_found']).order('id').range(a, b)), out: Record<string, number> = {}
  for (const w of rows) { const k = `${w.event_id ?? w.umbrella_id} ${w.field}`; out[k] = (out[k] ?? 0) + 1 }
  return out
}
/** True when nobody asked for this target before, so DRT is told once and not for every lookup. */
export async function firstToAsk(t: Tag, except: { lookupId?: string; requestId?: string }): Promise<boolean> {
  let l = supabaseAdmin.from('ld_lookup_targets').select('id').eq(`${t.kind}_id`, t.id).eq('field', t.field).is('applied_at', null).limit(1), r = supabaseAdmin.from('ld_requests').select('id').eq(`${t.kind}_id`, t.id).eq('target_field', t.field).not('stage', 'in', '(delivered)').limit(1)
  if (except.lookupId) l = l.neq('lookup_id', except.lookupId)
  if (except.requestId) r = r.neq('id', except.requestId)
  const [a, b] = await Promise.all([l, r])
  return !ok(a)?.length && !ok(b)?.length
}

export interface About { tags: { label: string; event: string | null; by: string | null; at: string }[]; lookups: { by: string | null; event: string | null; at: string }[] }
/** What we already know about a person before this lookup: their tags, and who looked them up in the last 30 days. Information only. */
export async function aboutPerson(contactId: string, lookupId: string): Promise<About> {
  const [t, l] = await Promise.all([
    supabaseAdmin.from('ld_contact_targets').select('created_at, value:ld_field_values(label), event:events(name), umbrella:event_umbrellas(name), staff:staff_members(name)').eq('contact_id', contactId).order('created_at', { ascending: false }).limit(10),
    supabaseAdmin.from('ld_lookups').select('created_at, event:events(name), umbrella:event_umbrellas(name), staff:staff_members(name)').eq('contact_id', contactId).neq('id', lookupId).gte('created_at', new Date(Date.now() - 30 * 864e5).toISOString()).order('created_at', { ascending: false }).limit(10),
  ])
  type N = { name: string } | null; type R = { created_at: string; value?: { label: string } | null; event: N; umbrella: N; staff: N }
  const event = (r: R) => r.event?.name ?? r.umbrella?.name ?? null
  return { tags: (ok(t) as unknown as R[]).map(r => ({ label: r.value?.label.trim() ?? '', event: event(r), by: r.staff?.name ?? null, at: r.created_at })), lookups: (ok(l) as unknown as R[]).map(r => ({ by: r.staff?.name ?? null, event: event(r), at: r.created_at })) }
}
/** Events that others at this company are tagged for. A suggestion only. */
export async function companyEvents(company: string): Promise<{ kind: Kind; id: string }[]> {
  const key = nameKey(company), ids = key ? (ok(await supabaseAdmin.from('ld_companies').select('id').eq('name_key', key).limit(20)) ?? []).map(x => x.id as string) : []
  if (!ids.length) return []
  const rows = ok(await supabaseAdmin.from('ld_contact_targets').select('event_id, umbrella_id, contact:ld_contacts!inner(company_id)').in('contact.company_id', ids).or('event_id.not.is.null,umbrella_id.not.is.null').order('created_at', { ascending: false }).limit(300)) ?? []
  return [...new Map(rows.map(r => [r.event_id ?? r.umbrella_id, { kind: (r.event_id ? 'event' : 'umbrella') as Kind, id: (r.event_id ?? r.umbrella_id) as string }])).values()].slice(0, 8)
}

/* ── Requests ── */
/** What the contacts of a request will get in HubSpot, read now: the event's links may have changed since it was raised. */
export async function requestTarget(r: { event_id: string | null; umbrella_id: string | null; target_field: string | null; target_values: string[] }): Promise<Resolved & { field: string | null; target: EventTarget; hubspot: string[] }> {
  const id = r.event_id ?? r.umbrella_id, target = id && r.target_field ? await targetOf(r.event_id ? 'event' : 'umbrella', id, r.target_field) : { confirmed: [], suggested: [] }, got = resolve(target.confirmed, r.target_values ?? [])
  const values = got.values.length ? ok(await supabaseAdmin.from('ld_field_values').select('contact_value').in('id', got.values.map(v => v.id))) ?? [] : []
  return { ...got, field: r.target_field, target, hubspot: values.map(v => v.contact_value as string | null).filter((v): v is string => !!v) }
}
export async function dropRequestTags(requestId: string): Promise<void> { ok(await supabaseAdmin.from('ld_contact_targets').delete().eq('request_id', requestId)) }
export async function tagSent(r: { id: string; event_id: string | null; umbrella_id: string | null; requester_id: string }, contactIds: string[], valueIds: string[]): Promise<void> {
  const id = r.event_id ?? r.umbrella_id
  if (!id) return
  for (const p of parts(contactIds, 10)) await Promise.all(p.map(c => giveTags(c, [{ kind: r.event_id ? 'event' : 'umbrella', id, valueIds, main: true }], { source: 'request', staffId: r.requester_id, requestId: r.id })))
}
