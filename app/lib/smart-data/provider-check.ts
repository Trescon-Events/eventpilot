import { supabaseAdmin } from '@/app/lib/supabase'
import { allRows, ok } from './db'
import { adminIds } from './fields'
import { leadId } from './requests'
import { tellAbout } from './request-tell'
import { fieldsOf, propertyFor } from './hubspot-fields'
import { getMapping, properties } from './mapping'
import { allIncoming, type Sources } from './source-fields'
import { compare, ENOUGH, findingKey, providerName, say, type Finding, type SeenRow } from './provider-shape'

/** Notes which fields an answer had. A lookup never fails because of it. */
export async function sawFields(provider: string, shape: { keys: string[]; filled: string[] }): Promise<void> {
  try { ok(await supabaseAdmin.rpc('ld_saw_fields', { p_provider: provider, p_keys: shape.keys, p_filled: shape.filled })) }
  catch (e) { console.error('[smart-data] provider fields not noted:', e instanceof Error ? e.message : e) }
}
const seenRows = () => allRows<SeenRow>((a, b) => supabaseAdmin.from('ld_provider_fields').select('provider, path, keys_before, filled_before, keys_now, filled_now, first_seen').order('provider').order('path').range(a, b))
interface State { week: string; at: string; known: Record<string, string>; told: string[]; findings: Finding[] }
const state = async (): Promise<State | null> => (ok(await supabaseAdmin.from('ld_settings').select('value').eq('key', 'providerCheck').maybeSingle())?.value ?? null) as State | null
/** Monday of this week in India. */
const monday = (now: Date) => { const d = new Date(now.getTime() + 330 * 60_000); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10) }
export const labelOf = (f: Finding, s: Sources) => allIncoming(s).find(i => i.key === f.incoming)?.[f.provider]?.[0] ?? f.path

/** What stands now: the last check's findings that were not solved since, and anything that shows already. */
async function standing(rows: SeenRow[], s: Sources, last: State | null): Promise<Finding[]> {
  const now = compare(rows, s, last?.known ?? {}), all = allIncoming(s), back = (f: Finding) => { const r = rows.find(x => x.path === f.path && x.provider === (f.provider === 'lusha' && f.path === 'phones' ? 'lusha phones' : f.provider)); return !!r && (f.kind === 'gone' ? r.keys_now : r.filled_now) > 0 }
  const still = (last?.findings ?? []).filter(f => f.kind !== 'new' && !back(f) && all.some(i => i.key === f.incoming && (s[`path.${f.provider}.${i.key}`] ?? i[f.provider]?.[1]) === f.path))
  return [...new Map([...still, ...now].map(f => [findingKey(f), f])).values()]
}

/** Every hour in the worker; does its work once a week, from Monday 2 in the morning in India. Tells the module admins and the DRT lead what is new. */
export async function weeklyProviderCheck(now = new Date()): Promise<string[]> {
  const week = monday(now), last = await state(), local = new Date(now.getTime() + 330 * 60_000)
  if (last?.week === week || (local.getUTCDay() === 1 && local.getUTCHours() < 2)) return []
  const claim: State = { ...(last ?? { known: {}, told: [], findings: [] }), week, at: now.toISOString() }, row = { key: 'providerCheck', value: claim, updated_at: now.toISOString() }
  // One server only.
  if (last) { if (!ok(await supabaseAdmin.from('ld_settings').update(row).eq('key', 'providerCheck').eq('value->>week', last.week).select('key'))?.length) return [] }
  else { const r = await supabaseAdmin.from('ld_settings').insert(row); if (r.error?.code === '23505') return []; ok(r) }
  try {
    const [rows, { mapping, sources }] = await Promise.all([seenRows(), getMapping()]), findings = await standing(rows, sources, last), known = { ...claim.known }
    for (const p of ['apollo', 'lusha', 'lusha phones']) if ((rows.find(r => r.provider === p && r.path === '')?.keys_now ?? 0) >= ENOUGH) { ok(await supabaseAdmin.rpc('ld_close_provider_week', { p_provider: p })); known[p] ??= now.toISOString() }
    // HubSpot fields of the mapping that are no longer there.
    const lost: string[] = []
    for (const o of ['contact', 'company'] as const) { const live = new Set((await properties(o, true)).map(p => p.name)); for (const f of fieldsOf(o, mapping)) { const p = propertyFor(o, f, mapping); if (p && !live.has(p)) lost.push(`hubspot|${o}|${p}`) } }
    const all = [...findings.filter(f => f.used || f.kind === 'new').map(f => ({ key: findingKey(f), text: say(f, labelOf(f, sources)) })), ...lost.map(key => ({ key, text: `HubSpot no longer has the ${key.split('|')[1]} field "${key.split('|')[2]}", so nothing is written to it.` }))]
    const fresh = all.filter(x => !claim.told.includes(x.key))
    ok(await supabaseAdmin.from('ld_settings').update({ value: { ...claim, known, findings, told: all.map(x => x.key) } }).eq('key', 'providerCheck'))
    if (fresh.length) await tellAbout([...await adminIds(), await leadId()], { title: `${fresh.length} change${fresh.length === 1 ? '' : 's'} in the fields of Apollo, Lusha or HubSpot`, body: `${fresh.slice(0, 15).map(x => x.text).join(' ')}${fresh.length > 15 ? ` And ${fresh.length - 15} more.` : ''} Please look at the Field mapping page.`, link: '/smart-data/hubspot-fields' })
    return fresh.map(x => x.text)
  } catch (e) {   // again in an hour
    ok(await (last ? supabaseAdmin.from('ld_settings').update({ value: last }) : supabaseAdmin.from('ld_settings').delete()).eq('key', 'providerCheck'))
    throw e
  }
}

export interface ProviderStatus { checkedAt: string | null; answers: { provider: string; now: number; enough: number }[]; findings: (Finding & { text: string; label: string })[]; /** seen, and not used by any row: where a renamed field may be now */ spare: Record<'apollo' | 'lusha', string[]> }
export async function providerStatus(): Promise<ProviderStatus> {
  const [rows, last, { sources }] = await Promise.all([seenRows(), state(), getMapping()]), findings = await standing(rows, sources, last), all = allIncoming(sources)
  const spare = (p: 'apollo' | 'lusha') => { const used = new Set(all.map(i => sources[`path.${p}.${i.key}`] ?? i[p]?.[1])); return rows.filter(r => r.provider === p && r.path && (r.keys_now > 0 || !last?.known[p]) && !used.has(r.path)).map(r => r.path) }
  return { checkedAt: last?.at ?? null, answers: ['apollo', 'lusha'].map(p => ({ provider: providerName(p), now: Number(rows.find(r => r.provider === p && r.path === '')?.keys_now ?? 0), enough: ENOUGH })), findings: findings.map(f => { const label = labelOf(f, sources); return { ...f, label, text: say(f, label) } }), spare: { apollo: spare('apollo'), lusha: spare('lusha') } }
}
