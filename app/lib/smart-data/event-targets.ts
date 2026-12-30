// Which HubSpot target value belongs to which event (PRD phase 2A, 2.1). Suggestions are made here; only a person confirms. Server only.
import { supabaseAdmin } from '@/app/lib/supabase'
import { eventDays } from '@/app/lib/events/event-days'
import { allRows, ok, parts } from './db'
import { readName, suggest } from './event-match'
import { VALUE } from './fields'
import type { ValueRow } from './value-sync'

export type Kind = 'event' | 'umbrella'
export interface Link { id: string; event_id: string | null; umbrella_id: string | null; field: string; value_id: string | null; variant: 'free' | 'paid' | null; status: 'suggested' | 'confirmed' | 'rejected' | 'none'; why: string | null; decided_at: string | null; decided_by: string | null }
export const TARGETS = ['delegate', 'bespoke_delegate', 'vendor', 'speaker', 'media', 'partner', 'investor', 'startup'] as const
/** A bespoke event uses the bespoke delegate field in place of the normal one. */
export const targetsFor = (type: string | null) => TARGETS.filter(f => f !== (type === 'bespoke' ? 'delegate' : 'bespoke_delegate'))
const links = () => supabaseAdmin.from('ld_event_targets')
const LINK = 'id, event_id, umbrella_id, field, value_id, variant, status, why, decided_at, decided_by'

// event-dates: project-dates-ok — only handed to eventDays(), which prefers the real event days
type Raw = { id: string; name: string; type: string | null; status: string | null; city?: string | null; staff_portal_series_id?: string | null; event_date: string | null; end_date: string | null; actual_start_date: string | null; actual_end_date: string | null }
export interface Place { kind: Kind; id: string; name: string; type: string | null; start: string | null; real: boolean; over: boolean; cancelled: boolean; series: string | null; city: string | null }
export async function places(): Promise<Place[]> {
  const cols = 'id, name, type, status, event_date, end_date, actual_start_date, actual_end_date', today = new Date().toISOString().slice(0, 10)
  const [events, umbrellas] = await Promise.all([
    allRows<Raw>((a, b) => supabaseAdmin.from('events').select(`${cols}, city, staff_portal_series_id`).order('id').range(a, b)), allRows<Raw>((a, b) => supabaseAdmin.from('event_umbrellas').select(cols).order('id').range(a, b)),
  ])
  const one = (kind: Kind) => (e: Raw): Place => { const d = eventDays(e); return { kind, id: e.id, name: e.name, type: e.type, start: d.start, real: d.source === 'event_days', over: !d.end || d.end < today, cancelled: e.status === 'cancelled', series: e.staff_portal_series_id ?? null, city: e.city ?? null } }
  return [...events.map(one('event')), ...umbrellas.map(one('umbrella'))].sort((a, b) => Number(a.over || a.cancelled) - Number(b.over || b.cancelled) || (a.over ? String(b.start).localeCompare(String(a.start)) : String(a.start).localeCompare(String(b.start))) || a.name.localeCompare(b.name))
}
export const allLinks = () => allRows<Link>((a, b) => links().select(LINK).order('id').range(a, b))
export const targetValues = () => allRows<ValueRow>((a, b) => supabaseAdmin.from('ld_field_values').select(VALUE).in('field', [...TARGETS]).order('field').order('sort').order('id').range(a, b))

/** Events Madhu asked to leave alone until it is clear which one is right: event id → the question. Kept in ld_settings. Nothing is suggested or linked for them. */
export async function heldEvents(): Promise<Record<string, string>> { return (ok(await supabaseAdmin.from('ld_settings').select('value').eq('key', 'targetHolds').maybeSingle())?.value ?? {}) as Record<string, string> }
export async function releaseHold(id: string, staffId: string): Promise<string | null> {
  const held = await heldEvents()
  if (!held[id]) return 'This event is not on hold.'
  ok(await supabaseAdmin.from('ld_settings').update({ value: Object.fromEntries(Object.entries(held).filter(([k]) => k !== id)), updated_by: staffId, updated_at: new Date().toISOString() }).eq('key', 'targetHolds'))
  return null
}

const cityOf = (p: Place) => p.city?.trim().toLowerCase() || JSON.stringify(readName(p.name).places)
/** Prepares suggestions for upcoming events that have none yet. What a person confirmed, refused or marked as not needed is left alone. */
export async function suggestLinks(): Promise<number> {
  const [all, have, vals, held] = await Promise.all([places(), allLinks(), targetValues(), heldEvents()]), byEvent = new Map<string, Link[]>(), usable = vals.filter(v => v.active && v.contact_value !== null), rows: object[] = []
  if (!usable.length) return 0
  for (const l of have) byEvent.set(l.event_id ?? l.umbrella_id!, [...byEvent.get(l.event_id ?? l.umbrella_id!) ?? [], l])
  for (const p of all) {
    if (p.over || p.cancelled || held[p.id] || /^zz test/i.test(p.name)) continue
    for (const field of targetsFor(p.type)) {
      if (byEvent.get(p.id)?.some(l => l.field === field)) continue
      // Another edition of the same series in the same city comes first, then the name.
      const before = p.series ? all.find(o => o.id !== p.id && o.series === p.series && cityOf(o) === cityOf(p) && byEvent.get(o.id)?.some(l => l.field === field && l.status === 'confirmed')) : undefined
      const found = before ? byEvent.get(before.id)!.filter(l => l.field === field && l.status === 'confirmed').map(l => ({ id: l.value_id!, variant: l.variant, score: 1, why: `Used for ${before.name}` }))
        : suggest({ name: p.name, year: p.start ? Number(p.start.slice(0, 4)) : null }, usable.filter(v => v.field === field))
      rows.push(...found.map(m => ({ [`${p.kind}_id`]: p.id, field, value_id: m.id, variant: m.variant, status: 'suggested', score: m.score, why: m.why })))
    }
  }
  for (const p of parts(rows, 200)) { const r = await links().insert(p.map(x => ({ event_id: null, umbrella_id: null, ...x }))); if (r.error && r.error.code !== '23505') throw new Error(r.error.message) }
  return rows.length
}

type Target = { kind: Kind; id: string }
const of = (t: Target) => ({ col: `${t.kind}_id`, id: t.id })
export async function findPlace(kind: unknown, id: unknown): Promise<(Target & { name: string; type: string | null }) | null> {
  if ((kind !== 'event' && kind !== 'umbrella') || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null
  const r = ok(await supabaseAdmin.from(kind === 'event' ? 'events' : 'event_umbrellas').select('id, name, type').eq('id', id).maybeSingle())
  return r ? { kind, ...r } : null
}
/** Links a value to an event. One value per kind: Free, Paid, or neither. Whoever uses the event later chooses between Free and Paid; nothing is chosen for them. */
export async function confirmLink(t: Target & { type: string | null }, valueId: unknown, staffId: string): Promise<string | null> {
  const v = typeof valueId === 'string' && /^[0-9a-f-]{36}$/i.test(valueId) ? ok(await supabaseAdmin.from('ld_field_values').select('id, field, active, variant').eq('id', valueId).maybeSingle()) : null
  if (!v || !(TARGETS as readonly string[]).includes(v.field)) return 'Choose a target value.'
  if (!v.active) return 'That value is retired. Bring it back first, or choose another.'
  if (!(targetsFor(t.type) as string[]).includes(v.field)) return t.type === 'bespoke' ? 'A bespoke event uses the Bespoke Delegate Target.' : 'Only bespoke events use the Bespoke Delegate Target.'
  const { col, id } = of(t), decided = { decided_by: staffId, decided_at: new Date().toISOString() }
  ok(await links().delete().eq(col, id).eq('field', v.field).eq('status', 'none'))
  const others = links().update({ status: 'rejected', ...decided }).eq(col, id).eq('field', v.field).in('status', ['confirmed', 'suggested']).neq('value_id', v.id)
  ok(await (v.variant ? others.eq('variant', v.variant) : others.is('variant', null)))
  const had = ok(await links().update({ status: 'confirmed', variant: v.variant, ...decided }).eq(col, id).eq('field', v.field).eq('value_id', v.id).select('id'))
  if (!had?.length) ok(await links().insert({ [col]: id, field: v.field, value_id: v.id, variant: v.variant, status: 'confirmed', why: 'Chosen by hand', ...decided }))
  return null
}
/** Takes one value off an event. It will not be suggested again. */
export async function dropLink(t: Target, linkId: unknown, staffId: string): Promise<string | null> {
  const { col, id } = of(t), r = ok(await links().update({ status: 'rejected', decided_by: staffId, decided_at: new Date().toISOString() }).eq('id', String(linkId)).eq(col, id).neq('status', 'none').select('id'))
  return r?.length ? null : 'This was already changed.'
}
/** "This event needs no such target", or back to undecided. */
export async function setNone(t: Target, field: unknown, none: boolean, staffId: string): Promise<string | null> {
  if (!(TARGETS as readonly unknown[]).includes(field)) return 'Unknown target.'
  const { col, id } = of(t), decided = { decided_by: staffId, decided_at: new Date().toISOString() }
  ok(await links().delete().eq(col, id).eq('field', field).eq('status', 'none'))
  if (!none) return null
  ok(await links().update({ status: 'rejected', ...decided }).eq(col, id).eq('field', field).in('status', ['confirmed', 'suggested']))
  ok(await links().insert({ [col]: id, field, value_id: null, status: 'none', ...decided }))
  return null
}
