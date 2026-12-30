// Dropdown values, kept in EventPilot and followed by HubSpot (PRD phase 2A, section 3). Server only. The rules live in value-list.ts and value-sync.ts.
import { createHash, randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/app/lib/supabase'
import { hubspotCall, type HubSpotCall } from '@/app/lib/hubspot/crm-client'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { indiaDay } from '@/app/lib/credits/forecast'
import { allRows, ok, parts } from './db'
import { audit, leadId } from './requests'
import { tellAbout } from './request-tell'
import { forgetCategories } from './tools'
import { applyChanges, Refused, unsafe, wordKey, writeList, type Change, type Option } from './value-list'
import { at, badName, changesOf, reconcile, waitingChanges, type Flag, type Side, type ValueRow } from './value-sync'
import { readName } from './event-match'

export interface FieldRow { id: string; label: string; kind: 'target' | 'l1' | 'l2' | 'industry' | 'read'; contact_property: string | null; company_property: string | null; sort: number; imported_at: string | null; checked_at: string | null; check_error: string | null; nightly_on: string | null; first_write_at: string | null }
const fields = () => supabaseAdmin.from('ld_fields'), values = () => supabaseAdmin.from('ld_field_values')
const FIELD = 'id, label, kind, contact_property, company_property, sort, imported_at, checked_at, check_error, nightly_on, first_write_at'
export const VALUE = 'id, field, label, parent_id, active, variant, sort, contact_value, contact_label, contact_hidden, contact_state, company_value, company_label, company_hidden, company_state, flag, flag_side, flagged_at, error'
export const allFields = async () => (ok(await fields().select(FIELD).order('sort')) ?? []) as FieldRow[]
export const getField = async (id: unknown) => (typeof id === 'string' ? ok(await fields().select(FIELD).eq('id', id).maybeSingle()) as FieldRow | null : null)
export const valuesOf = (field: string) => allRows<ValueRow>((a, b) => values().select(VALUE).eq('field', field).order('sort').order('id').range(a, b))
const valueById = async (id: unknown) => (typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? ok(await values().select(VALUE).eq('id', id).maybeSingle()) as ValueRow | null : null)
export const sides = (f: FieldRow): { side: Side; property: string }[] => [...(f.contact_property ? [{ side: 'contact' as const, property: f.contact_property }] : []), ...(f.company_property ? [{ side: 'company' as const, property: f.company_property }] : [])]
const pathOf = (s: Side, property: string) => `/crm/v3/properties/${s === 'contact' ? 'contacts' : 'companies'}/${property}`

async function readLive(call: HubSpotCall, side: Side, property: string): Promise<Option[]> {
  for (let t = 0; ; t++) {
    const r = await call('GET', pathOf(side, property)).catch(() => ({ status: 0, body: {} as { options?: Option[] } }))
    if (r.status === 200 && Array.isArray(r.body.options)) return (r.body.options as Option[]).map(o => ({ value: o.value, label: o.label, displayOrder: o.displayOrder, hidden: !!o.hidden, description: o.description ?? '' }))
    if (t >= 3 || (r.status >= 400 && r.status < 500 && r.status !== 429)) throw new Error(`HubSpot's list could not be read (${r.status || 'no answer'}).`)
    await new Promise(x => setTimeout(x, 700 * (t + 1)))
  }
}

/** One change to a field at a time, on all servers. A lock left by a crash ends by itself. */
export class Busy extends Error {}
async function locked<T>(field: string, work: () => Promise<T>): Promise<T> {
  const token = randomUUID(), now = new Date()
  const claim = () => fields().update({ lock_token: token, locked_until: new Date(now.getTime() + 5 * 60_000).toISOString() }).eq('id', field)
  if (!ok(await claim().is('locked_until', null).select('id'))?.length && !ok(await claim().lt('locked_until', now.toISOString()).select('id'))?.length) throw new Busy('Someone else is changing this field right now. Try again in a minute.')
  try { return await work() } finally { await fields().update({ lock_token: null, locked_until: null }).eq('id', field).eq('lock_token', token) }
}

/** Brings our copy in line with the list HubSpot just gave. */
async function take(f: FieldRow, side: Side, live: Option[], first: boolean): Promise<{ label: string; flag: Flag }[]> {
  const r = reconcile(await valuesOf(f.id), live, side, first, new Date().toISOString())
  for (const p of parts(r.insert, 200)) ok(await values().insert(p.map(x => ({ field: f.id, ...x }))))
  for (const p of parts(r.update, 20)) await Promise.all(p.map(async u => ok(await values().update({ ...u.patch, updated_at: new Date().toISOString() }).eq('id', u.id))))
  return r.flagged
}

/** The first import also takes over the categories that were kept by hand: their L1, their names and whether they are in use. */
async function adoptCategories() {
  const cats = (ok(await supabaseAdmin.from('ld_categories').select('l1, l2, hubspot_l2, active').order('l2')) ?? []) as { l1: string; l2: string; hubspot_l2: string | null; active: boolean }[]
  const [l1, l2] = await Promise.all([valuesOf('l1'), valuesOf('l2')]), parent = new Map(l1.map(r => [wordKey(r.label), r.id])), sort = l2.length
  for (const p of parts(cats, 20)) await Promise.all(p.map(async (c, i) => {
    const had = l2.find(r => (c.hubspot_l2 !== null && r.contact_value === c.hubspot_l2) || wordKey(r.label) === wordKey(c.l2)), parent_id = parent.get(wordKey(c.l1)) ?? null
    if (had) return ok(await values().update({ label: c.l2, parent_id, active: had.active && c.active }).eq('id', had.id))
    // Ours, and not in HubSpot yet: it waits for the first write.
    ok(await values().insert({ field: 'l2', label: c.l2, parent_id, active: c.active, sort: sort + i, contact_value: c.l2, contact_state: 'waiting', company_value: c.l2, company_state: 'waiting' }))
  }))
  forgetCategories()
}

/** Reads HubSpot and compares. Writes nothing there. */
export async function syncField(id: string, call: HubSpotCall = hubspotCall): Promise<{ label: string; flag: Flag }[]> {
  return locked(id, async () => {
    const f = (await getField(id))!, first = !f.imported_at, found: { label: string; flag: Flag }[] = []
    try { for (const s of sides(f)) found.push(...await take(f, s.side, await readLive(call, s.side, s.property), first)) }
    catch (e) { ok(await fields().update({ check_error: e instanceof Error ? e.message.slice(0, 300) : 'failed' }).eq('id', id)); throw e }
    if (first && id === 'l2') await adoptCategories()
    const now = new Date().toISOString()
    ok(await fields().update({ checked_at: now, check_error: null, ...(first ? { imported_at: now } : {}) }).eq('id', id))
    forgetCategories(); countries = null
    return found
  })
}

export interface Preview { mark: string; lists: { side: Side; property: string; before: number; after: number; changes: (Change & { was: string | null })[]; unknown: string[]; refused: string | null }[] }
/** What a write would do, against HubSpot's list as it is now. */
export async function preview(f: FieldRow, call: HubSpotCall = hubspotCall): Promise<Preview> {
  const rows = await valuesOf(f.id), lists: Preview['lists'] = [], hash = createHash('sha256')
  for (const s of sides(f)) {
    const live = await readLive(call, s.side, s.property), changes = waitingChanges(rows, s.side), known = new Set(rows.map(r => at(r, s.side).value))
    let after = live.length, refused: string | null = null
    try { const next = applyChanges(live, changes); refused = unsafe(live, next, changes); after = next.length } catch (e) { if (!(e instanceof Refused)) throw e; refused = e.message }
    hash.update(JSON.stringify([s, live, changes]))
    lists.push({ ...s, before: live.length, after, changes: changes.map(c => ({ ...c, was: live.find(o => o.value === c.value)?.label ?? null })), unknown: live.filter(o => !known.has(o.value)).map(o => o.label.trim()), refused })
  }
  return { mark: hash.digest('hex'), lists }
}

export async function adminIds(): Promise<string[]> {
  const [roles, sup] = await Promise.all([supabaseAdmin.from('ld_roles').select('staff_id').eq('role', 'admin'), supabaseAdmin.from('staff_members').select('id').eq('email', SUPER_ADMIN_EMAIL)])
  return [...new Set([...(ok(roles) ?? []).map(r => r.staff_id), ...(ok(sup) ?? []).map(r => r.id)])]
}

export type Sent = { state: 'sent' | 'nothing' } | { state: 'needs_yes' | 'failed'; why: string }
/** Sends what is waiting for one field. The first write to a field needs the Super Admin's yes to exactly what the preview showed (`mark`). */
export async function sendField(id: string, who: { staffId: string; superAdmin: boolean }, mark: string | null, call: HubSpotCall = hubspotCall): Promise<Sent> {
  return locked(id, async (): Promise<Sent> => {
    const f = (await getField(id))!
    if (f.kind === 'read' || !f.imported_at) return { state: 'failed', why: 'This field is not edited from here.' }
    const start = await valuesOf(id)
    if (!sides(f).some(s => waitingChanges(start, s.side).length)) return { state: 'nothing' }
    if (!f.first_write_at) {
      if (!who.superAdmin || !mark) return { state: 'needs_yes', why: 'Saved here. The first change to this field in HubSpot waits for the Super Admin, who sees the list before and after.' }
      if ((await preview(f, call)).mark !== mark) return { state: 'needs_yes', why: 'The list changed since you looked. Look at before and after once more.' }
    }
    const seen: string[] = [], told = async () => { if (seen.length) await tellAbout([await leadId()], { title: `HubSpot field “${f.label}” was changed in HubSpot`, body: `${seen.slice(0, 20).join('. ')}. Please decide what to keep.`, link: '/smart-data/fields' }) }
    for (const s of sides(f)) {
      const changes = waitingChanges(await valuesOf(id), s.side)
      if (!changes.length) continue
      try {
        await writeList({
          read: () => readLive(call, s.side, s.property),
          send: async options => { const r = await call('PATCH', pathOf(s.side, s.property), { options }); return { status: r.status, message: r.body?.message } },
          backup: async options => { ok(await supabaseAdmin.from('ld_field_backups').insert({ field: id, side: s.side, property: s.property, options, changes, staff_id: who.staffId })) },
          learn: async options => { seen.push(...(await take(f, s.side, options, false)).map(x => `“${x.label.trim()}” ${FLAG_TEXT[x.flag]}`)) },
          alert: async text => tellAbout(await adminIds(), { title: `HubSpot field “${f.label}”: values were lost`, body: text, link: '/smart-data/fields' }),
        }, changes)
      } catch (e) {
        const why = e instanceof Error ? e.message.slice(0, 400) : 'It failed.', bad = new Set(changes.map(c => c.value))
        await Promise.all((await valuesOf(id)).filter(r => bad.has(at(r, s.side).value ?? '') && changesOf(r, s.side).length).map(async r => ok(await values().update({ [`${s.side}_state`]: 'failed', error: why }).eq('id', r.id))))
        await told()
        return { state: 'failed', why }
      }
    }
    await told()
    if (!f.first_write_at) ok(await fields().update({ first_write_by: who.staffId, first_write_at: new Date().toISOString() }).eq('id', id))
    await audit(null, who.staffId, 'field_sent', { field: id })
    return { state: 'sent' }
  }).finally(forgetCategories)
}

/* ── What people change. Each returns a sentence when it is not possible. ── */
const both = (r: ValueRow, state: 'waiting') => Object.fromEntries((['contact', 'company'] as const).filter(s => at(r, s).state !== 'absent').map(s => [`${s}_state`, state]))
async function settle(id: string) {   // a side that already agrees with HubSpot has nothing to wait for
  const r = (await valueById(id))!, patch = Object.fromEntries((['contact', 'company'] as const).filter(s => ['waiting', 'failed'].includes(at(r, s).state) && at(r, s).label !== null && !changesOf(r, s).length).map(s => [`${s}_state`, 'in_sync']))
  if (Object.keys(patch).length) ok(await values().update({ ...patch, error: null }).eq('id', id))
}
const editable = (f: FieldRow | null): f is FieldRow => !!f && f.kind !== 'read' && !!f.imported_at

export async function addValue(field: unknown, label: unknown, parentId: unknown, staffId: string): Promise<{ id: string } | { error: string }> {
  const f = await getField(field), name = String(label ?? '').trim()
  if (!editable(f)) return { error: 'This field cannot be changed here.' }
  const rows = await valuesOf(f.id), wrong = badName(name, rows, f.kind)
  if (wrong) return { error: wrong }
  const parent = f.kind === 'l2' ? await valueById(parentId) : null
  if (f.kind === 'l2' && !(parent?.field === 'l1' && parent.active)) return { error: 'Choose the L1 this belongs to.' }
  const r = await values().insert({ field: f.id, label: name, parent_id: parent?.id ?? null, variant: f.kind === 'target' ? readName(name).variant : null, sort: Math.max(0, ...rows.map(x => x.sort)) + 1, contact_value: name, contact_state: 'waiting', ...(f.company_property ? { company_value: name, company_state: 'waiting' } : {}), created_by: staffId, updated_by: staffId }).select('id').single()
  if (r.error?.code === '23505') return { error: 'Someone just added this value.' }
  return { id: ok(r)!.id }
}

const setLabel = async (r: ValueRow, label: string, staffId: string) => ok(await supabaseAdmin.rpc('ld_rename_value', { p_id: r.id, p_label: label, p_staff: staffId })) as number
export async function renameValue(id: unknown, label: unknown, staffId: string): Promise<{ companies: number; field: string } | { error: string }> {
  const r = await valueById(id), f = r && await getField(r.field), name = String(label ?? '').trim()
  if (!r || !editable(f)) return { error: 'This value cannot be changed here.' }
  // An old value that carries a year may keep it; a new year is never written in.
  const wrong = badName(name, (await valuesOf(f.id)).filter(x => x.id !== r.id), f.kind === 'target' && !badName(r.label, [], 'target') ? 'target' : '')
  if (wrong) return { error: wrong }
  const companies = await setLabel(r, name, staffId)
  await settle(r.id)
  return { companies, field: f.id }
}
export async function moveValue(id: unknown, parentId: unknown, staffId: string): Promise<{ field: string } | { error: string }> {
  const r = await valueById(id), p = await valueById(parentId)
  if (r?.field !== 'l2' || p?.field !== 'l1' || !p.active) return { error: 'Choose an L2 and the L1 it belongs to.' }
  ok(await values().update({ parent_id: p.id, updated_by: staffId, updated_at: new Date().toISOString() }).eq('id', r.id))
  return { field: 'l2' }
}
/** Retired: hidden from new choices, here and in HubSpot. It stays on every contact that has it. */
export async function setActive(id: unknown, active: boolean, staffId: string): Promise<{ field: string } | { error: string }> {
  const r = await valueById(id), f = r && await getField(r.field)
  if (!r || !editable(f)) return { error: 'This value cannot be changed here.' }
  if (!active) {
    if (f.kind === 'l1' && ok(await values().select('id').eq('parent_id', r.id).eq('active', true).limit(1))?.length) return { error: 'Some L2 values in use belong to it. Move or retire those first.' }
    const linked = ok(await supabaseAdmin.from('ld_event_targets').select('id').eq('value_id', r.id).eq('status', 'confirmed').limit(1))
    if (linked?.length) return { error: 'An event uses this value. Choose another one for the event first.' }
  }
  ok(await values().update({ active, ...both(r, 'waiting'), updated_by: staffId, updated_at: new Date().toISOString() }).eq('id', r.id))
  await settle(r.id)
  return { field: f.id }
}
/** L1 and L2 only: a value that one of the two HubSpot lists does not have. */
export async function addToSide(id: unknown, side: unknown, staffId: string): Promise<{ field: string } | { error: string }> {
  const r = await valueById(id), f = r && await getField(r.field), s = side === 'contact' || side === 'company' ? side : null
  if (!r || !editable(f) || !s || !f.company_property || at(r, s).state !== 'absent') return { error: 'There is nothing to add.' }
  ok(await values().update({ [`${s}_value`]: at(r, s === 'contact' ? 'company' : 'contact').value, [`${s}_label`]: null, [`${s}_hidden`]: null, [`${s}_state`]: 'waiting', updated_by: staffId, updated_at: new Date().toISOString() }).eq('id', r.id))
  return { field: f.id }
}
/** Something changed in HubSpot: keep it as it is there, or go back to ours. */
export async function resolveFlag(id: unknown, keep: unknown, staffId: string): Promise<{ field: string } | { error: string }> {
  const r = await valueById(id)
  if (!r?.flag || !r.flag_side || (keep !== 'ours' && keep !== 'theirs')) return { error: 'There is nothing to decide here any more.' }
  const s = r.flag_side, f = (await getField(r.field))!, clear = { flag: null, flag_side: null, flagged_at: null, updated_by: staffId, updated_at: new Date().toISOString() }
  const go = async (patch: object) => { ok(await values().update({ ...patch, ...clear }).eq('id', r.id)); await settle(r.id) }
  if (r.flag === 'new' || f.kind === 'read') await go({})
  else if (keep === 'ours') await go(r.flag === 'missing' ? { [`${s}_label`]: null, [`${s}_hidden`]: null, [`${s}_state`]: 'waiting' } : { [`${s}_state`]: 'waiting' })
  else if (r.flag === 'label') { await setLabel(r, at(r, s).label!.trim(), staffId); await go({}) }
  else if (r.flag === 'missing') await go({ [`${s}_label`]: null, [`${s}_state`]: 'absent' })
  else {
    if (r.flag === 'hidden') { const no = await setActive(r.id, false, staffId); if ('error' in no) return no } else ok(await values().update({ active: true, ...both(r, 'waiting') }).eq('id', r.id))
    await go({})
  }
  return { field: f.id }
}

/* ── Once a night ── */
const FLAG_TEXT: Record<Flag, string> = { new: 'added in HubSpot', label: 'has another name in HubSpot', missing: 'is gone from HubSpot', hidden: 'was hidden in HubSpot', shown: 'was shown again in HubSpot' }
/** Compares every field with HubSpot once a day, after 2 in the morning in India. Mails the DRT lead only when a person has to decide something. */
export async function nightlyFields(call: HubSpotCall = hubspotCall, now = new Date()): Promise<number> {
  const today = indiaDay(now.getTime()), hour = new Date(now.getTime() + 330 * 60_000).getUTCHours(), found: string[] = []
  for (const f of await allFields()) {
    if (f.nightly_on === today || (f.imported_at && hour < 2)) continue
    const claim = fields().update({ nightly_on: today }).eq('id', f.id), mine = ok(await (f.nightly_on === null ? claim.is('nightly_on', null) : claim.eq('nightly_on', f.nightly_on)).select('id'))   // one server only
    if (!mine?.length) continue
    try { const seen = await syncField(f.id, call); if (f.imported_at) found.push(...seen.map(x => `${f.label}: “${x.label.trim()}” ${FLAG_TEXT[x.flag]}`)) }   // the first import is silent; the page shows it
    catch (e) { console.error(`[fields] ${f.id}:`, e instanceof Error ? e.message : e); await fields().update({ nightly_on: f.nightly_on }).eq('id', f.id) }   // again in an hour
  }
  if (found.length) await tellAbout([await leadId()], { title: `${found.length} HubSpot dropdown value${found.length === 1 ? '' : 's'} need a decision`, body: `${found.slice(0, 20).join('. ')}${found.length > 20 ? `. And ${found.length - 20} more` : ''}.`, link: '/smart-data/fields' })
  return found.length
}

/* ── Countries (3.6) ── */
let countries: { at: number; options: string[]; chosen: Record<string, string> } | null = null
export async function countryTable(): Promise<{ options: string[]; chosen: Record<string, string> }> {
  if (!countries || Date.now() - countries.at > 60_000) {
    const [rows, set] = await Promise.all([valuesOf('country'), supabaseAdmin.from('ld_settings').select('value').eq('key', 'countryNames').maybeSingle()])
    countries = { at: Date.now(), options: rows.filter(r => r.active && r.contact_value !== null).map(r => r.contact_value!), chosen: (ok(set)?.value ?? {}) as Record<string, string> }
  }
  return countries
}
export async function chooseCountry(name: unknown, option: unknown, staffId: string): Promise<string | null> {
  const k = wordKey(String(name ?? '')), t = await countryTable()
  if (!k) return 'Give the country.'
  if (option !== null && !t.options.includes(String(option))) return 'Choose one of HubSpot\'s countries.'
  const rest = Object.fromEntries(Object.entries(t.chosen).filter(([x]) => x !== k))
  ok(await supabaseAdmin.from('ld_settings').upsert({ key: 'countryNames', value: option === null ? rest : { ...rest, [k]: option }, updated_by: staffId, updated_at: new Date().toISOString() }))
  countries = null
  return null
}
