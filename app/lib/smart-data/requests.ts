// Data requests: storage and side effects around the rules in request-flow.ts. Server only.
import { supabaseAdmin } from '@/app/lib/supabase'
import type { Abilities } from './roles'
import { getAbilities } from './abilities'
import { allRows, howMany, ok, parts } from './db'
import { apolloNearlyUsed } from '@/app/lib/credits/service'
import { getSettings } from './settings'
import { getMapping } from './mapping'
import { tell, tellAbout } from './request-tell'
import { findPlace, heldEvents } from './event-targets'
import { requestField, TARGET_LABEL, TARGET_WAITS } from './target-rules'
import { checkChoice, confirmedFor, firstToAsk, requestTarget, type Tag } from './targets'
import { categories } from './tools'
import { createTask, mirrorTask } from './request-task'
import { isEventProducer } from '@/app/lib/proposals/owners'
import { queryFrom, type EnrichInput } from './engine'
import { companyKey, companyTokens, domainOf, emailOf, linkedinKey, sameCompany } from './normalize'
import { capOf, decide, estimateCredits, type Action, type Actor, type Approvals, type Context, type RequestState, type Side, type Stage } from './request-flow'

export interface PersonInput extends EnrichInput { jobTitle?: string; country?: string; /** typed by DRT; wins over what was found */ fix?: Record<string, string>; /** the company's categories, chosen by DRT */ fixL2?: string[] }
export interface Brief { has: string[]; directory?: string; description?: string; l1: string[]; l2: string[]; titles: string[]; seniorities: string[]; countries: string[]; sizes: string[] }
export interface RequestRow {
  id: string; number: number; name: string; event_id: string | null; umbrella_id: string | null; no_event_reason: string | null; purpose: string; target_field: string | null; target_values: string[]; phone_reason: string | null; brief: Brief; wanted: number | null; needed_by: string | null; wants_phone: boolean; notes: string | null
  stage: Stage; side: Side | null; side_note: string | null; approvals: Approvals; estimate: number; requester_id: string; assignee_id: string | null; task_id: string | null; lists: Record<string, string>; /** the filters last used */ search?: Record<string, unknown>; delivered_at: string | null; created_at: string; updated_at: string
}
const requests = () => supabaseAdmin.from('ld_requests'), people = () => supabaseAdmin.from('ld_request_people')
export const LIVE_JOB = ['queued', 'running', 'paused']

export const loadRequest = async (id: string): Promise<RequestRow | null> => /^[0-9a-f-]{36}$/i.test(id) ? ok(await requests().select('*').eq('id', id).maybeSingle()) as RequestRow | null : null
export const canSee = (r: RequestRow, staffId: string, can: Abilities) => can.drt || r.requester_id === staffId
export const audit = async (requestId: string | null, staffId: string | null, action: string, detail: unknown = {}, eventId: string | null = null) => { ok(await supabaseAdmin.from('ld_audit').insert({ request_id: requestId, staff_id: staffId, event_id: eventId, action, detail })) }
export const actor = (staffId: string, can: Abilities): Actor => ({ staffId, drt: can.drt, lead: can.lead, admin: can.admin, cover: can.cover })
export const stateOf = (r: RequestRow): RequestState => ({ stage: r.stage, side: r.side, approvals: r.approvals, requesterId: r.requester_id, assigneeId: r.assignee_id, estimate: r.estimate, wantsPhone: r.wants_phone })
export const eventName = async (r: Pick<RequestRow, 'event_id' | 'umbrella_id'>) => (r.event_id ? ok(await supabaseAdmin.from('events').select('name').eq('id', r.event_id).maybeSingle()) : r.umbrella_id ? ok(await supabaseAdmin.from('event_umbrellas').select('name').eq('id', r.umbrella_id).maybeSingle()) : null)?.name as string | undefined ?? 'General'

export type Counts = Record<string, number> & { total: number; sent: number; failed: number }
export async function countsOf(ids: string[]): Promise<Map<string, Counts>> {
  const out = new Map<string, Counts>()
  for (const c of ids.length ? ok(await supabaseAdmin.rpc('ld_request_counts', { p_ids: ids })) as { request_id: string; status: string; n: number; sent: number; failed: number }[] : []) {
    const m = out.get(c.request_id) ?? { total: 0, sent: 0, failed: 0 }
    m[c.status] = Number(c.n); m.total += Number(c.n); m.sent += Number(c.sent); m.failed += Number(c.failed)
    out.set(c.request_id, m)
  }
  return out
}

/* Asked at most every 5 minutes: it is a call to Apollo. */
let phones: { at: number; low: boolean } | null = null
async function phonesNeedAdmin(): Promise<boolean> {
  if (!phones || Date.now() - phones.at > 300_000) {
    phones = { at: Date.now(), low: await apolloNearlyUsed() }
  }
  return phones.low
}

export async function contextOf(r: RequestRow): Promise<Context & { counts: Counts; jobs: { id: string; kind: string; status: string; paused_why: string | null }[] }> {
  const [counts, jobs, settings, map, others, used, logged, low, target] = await Promise.all([
    countsOf([r.id]),
    supabaseAdmin.from('ld_jobs').select('id, kind, status, paused_why').eq('request_id', r.id).in('status', LIVE_JOB).order('created_at'),
    getSettings(), getMapping(),
    howMany(people().select('id', { count: 'exact' }).eq('request_id', r.id).neq('added_by', r.requester_id).limit(1)),
    creditsUsed(r.id), howMany(supabaseAdmin.from('ld_hubspot_log').select('id', { count: 'exact' }).eq('request_id', r.id).is('undone_at', null).limit(1)),
    r.wants_phone ? phonesNeedAdmin() : false, requestTarget(r),
  ])
  const c = counts.get(r.id) ?? { total: 0, sent: 0, failed: 0 }, live = ok(jobs) ?? []
  return {
    counts: c, jobs: live, people: c.listed ?? 0, ready: c.ready ?? 0, unsent: (c.ready ?? 0) - c.sent, failed: c.failed, running: live.length > 0,
    creditLimit: settings.requestCreditLimit, used, written: logged > 0 || c.sent > 0, phonesNeedAdmin: low, exactList: c.total > 0 && others === 0, mappingApproved: !!map.approved, targetWaits: target.state === 'ready' ? null : TARGET_WAITS[target.state],
  }
}

/** Apollo and Lusha credits spent on this request so far. */
export async function creditsUsed(id: string): Promise<number> {
  const rows = ok(await supabaseAdmin.rpc('ld_request_credits', { p_ids: [id] })) as { provider: string; credits: number }[]
  return rows.filter(x => x.provider === 'apollo' || x.provider === 'lusha').reduce((a, x) => a + Number(x.credits), 0)
}
/** What it may still spend, read now. */
export const creditsLeft = async (r: RequestRow) => capOf(r.approvals, (await getSettings()).requestCreditLimit) - await creditsUsed(r.id)
/** True once the request has used what was approved. Asked at most every 10 seconds per request while a job runs. */
const spend = new Map<string, { at: number; over: boolean }>()
export async function overBudget(r: RequestRow): Promise<boolean> {
  const had = spend.get(r.id)
  if (had && Date.now() - had.at < 10_000 && !had.over) return false
  const over = await creditsLeft(r) <= 0
  spend.set(r.id, { at: Date.now(), over })
  return over
}

/** Who gets new requests: the backup manager when the lead is away, otherwise the DRT lead. */
export async function leadId(): Promise<string | null> {
  const [s, leads] = await Promise.all([getSettings(), supabaseAdmin.from('ld_roles').select('staff_id, staff:staff_members!ld_roles_staff_id_fkey(is_active)').eq('role', 'drt_lead').order('added_at')])
  const lead = (ok(leads) as unknown as { staff_id: string; staff: { is_active: boolean } | null }[] ?? []).find(l => l.staff?.is_active)?.staff_id ?? null
  return (s.leadAway && s.backupManagerId) || lead || s.backupManagerId
}

/** One key per person in a request, so the same person listed twice is one row. Null when there is too little to look for. */
export function personKey(p: PersonInput): string | null {
  const q = queryFrom(p)
  if (!('error' in q)) return q.key
  const link = p.linkedinUrl?.trim(), named = queryFrom({ ...p, linkedinUrl: undefined })
  return link && /linkedin\.com\/(in|sales)\//i.test(link) ? `raw:${link}` : 'error' in named ? null : named.key
}
const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max)
export const MAX_PEOPLE = 10_000

export async function addPeople(r: RequestRow, rows: PersonInput[], staffId: string): Promise<{ added: number; repeated: number; excluded: number; unusable: number }> {
  const out = { added: 0, repeated: 0, excluded: 0, unusable: 0 }, seen = new Map<string, Record<string, unknown>>()
  const skip = await exclusions(r.id)
  for (const row of rows) {
    const p: PersonInput = Object.fromEntries((['apolloId', 'linkedinUrl', 'firstName', 'lastName', 'company', 'domain', 'email', 'jobTitle', 'country'] as const).map(k => [k, text(row[k], 500)]).filter(([, v]) => v))
    if (p.email) { const e = emailOf(p.email); if (e) p.email = e; else delete p.email }
    const key = personKey(p)
    if (!key) { out.unusable++; continue }
    if (seen.has(key)) { out.repeated++; continue }
    const no = skip(p)
    if (no) out.excluded++
    seen.set(key, { key, input: p, status: no ? 'excluded' : 'listed' })
  }
  for (const part of parts([...seen.values()], 500)) out.added += ok(await supabaseAdmin.rpc('ld_add_people', { p_request: r.id, p_rows: part, p_staff: staffId })) as number
  out.repeated += seen.size - out.added
  out.added -= Math.min(out.added, out.excluded)
  await refreshEstimate(r)
  return out
}

export type Skip = (p: { company?: string | null; domain?: string | null; email?: string | null; linkedinUrl?: string | null }) => boolean
/** Who and what to leave out, across every request for the same event (PRD 6): companies by website or name, people by LinkedIn link. */
export async function exclusionLists(requestId: string): Promise<{ companies: { name: string; domain: string | null }[]; names: { name: string; domain: string | null }[]; people: string[]; elsewhere: number }> {
  const ids = (ok(await supabaseAdmin.rpc('ld_same_event', { p_request: requestId })) as unknown as string[] ?? [])
  const [companies, who] = await Promise.all([
    allRows<{ name: string; domain: string | null; request_id: string }>((a, b) => supabaseAdmin.from('ld_request_companies').select('name, domain, request_id').in('request_id', ids).eq('use', 'exclude').order('id').range(a, b)),
    allRows<{ linkedin_key: string; request_id: string }>((a, b) => supabaseAdmin.from('ld_exclusions').select('linkedin_key, request_id').in('request_id', ids).order('id').range(a, b)),
  ])
  // The same company or person may be left out in several requests of the event. Each counts once, as this request's own if it is there too.
  const own = <T extends { request_id: string }>(rows: T[], key: (x: T) => string) => { const m = new Map<string, T>(); for (const x of rows) if (!m.has(key(x)) || x.request_id === requestId) m.set(key(x), x); return [...m.values()] }
  // `companies` keeps every name: "Etisalat" and "e&" share a website, and people from Apollo come with a company name only.
  const c = own(companies, x => x.domain ?? companyKey(x.name)), p = own(who, x => x.linkedin_key)
  return { companies: c, names: companies, people: p.map(x => x.linkedin_key), elsewhere: [...c, ...p].filter(x => x.request_id !== requestId).length }
}
export async function exclusions(requestId: string): Promise<Skip> {
  const { names: list, people: keys } = await exclusionLists(requestId), links = new Set(keys)
  const domains = new Set(list.map(c => c.domain).filter(Boolean)), names = new Set(list.map(c => companyKey(c.name))), near = new Map<string, typeof list>(), known = new Map<string, boolean>()
  for (const c of list) for (const t of companyTokens(c)) near.set(t, [...near.get(t) ?? [], c])
  const byName = (name: string, d: string | null) => {
    const k = `${companyKey(name)}|${d ?? ''}`
    let hit = known.get(k)
    if (hit === undefined) { hit = names.has(companyKey(name)) || [...new Set(companyTokens({ name, domain: d }).flatMap(t => near.get(t) ?? []))].some(c => sameCompany(c, { name, domain: d })); known.set(k, hit) }
    return hit
  }
  return p => {
    const link = links.size ? linkedinKey(p.linkedinUrl) : null
    if (link && links.has(link)) return true
    if (!list.length) return false
    const d = domainOf(p.domain), mail = p.email?.split('@')[1]
    return (!!d && domains.has(d)) || (!!mail && domains.has(mail)) || (!!p.company && byName(p.company, d))
  }
}

/** "booking.com" in the name column is a website. "E.ON" and "B.Braun" are names. */
const looksLikeSite = (s: string | undefined) => !!s && /^(https?:\/\/|www\.)|\.(com|org|net|io|ai|co|gov|edu)(\.[a-z]{2})?\/?$/i.test(s.trim()) || !!s && s === s.toLowerCase() && !/\s/.test(s.trim())
export async function addCompanies(r: RequestRow, use: string, rows: { name?: string; domain?: string; country?: string }[], staffId: string): Promise<{ added: number; repeated: number; unusable: number }> {
  if (!['at', 'exclude', 'similar'].includes(use)) throw new Error('Say what this list is for.')
  const seen = new Map<string, Record<string, unknown>>(); let unusable = 0, repeated = 0
  for (const c of rows) {
    const domain = domainOf(c.domain) ?? (looksLikeSite(c.name) ? domainOf(c.name) : null), name = text(c.name) || domain
    if (!name) { unusable++; continue }
    const key = domain ?? companyKey(name)
    if (seen.has(key)) repeated++; else seen.set(key, { request_id: r.id, use, key, name, domain, country: text(c.country, 80) || null, added_by: staffId })
  }
  let added = 0
  for (const part of parts([...seen.values()], 500)) added += (ok(await supabaseAdmin.from('ld_request_companies').upsert(part, { onConflict: 'request_id,use,key', ignoreDuplicates: true }).select('id')) ?? []).length
  if (use === 'exclude') await applyExclusions(r)
  return { added, repeated: repeated + seen.size - added, unusable }
}
/** Adds people who must be left out, by LinkedIn link. */
export async function excludePeople(r: RequestRow, links: string[], staffId: string): Promise<{ added: number; repeated: number; unusable: number }> {
  const keys = links.map(l => linkedinKey(l)), good = [...new Set(keys.filter((k): k is string => !!k))]; let added = 0
  for (const part of parts(good, 500)) added += (ok(await supabaseAdmin.from('ld_exclusions').upsert(part.map(k => ({ request_id: r.id, linkedin_key: k, added_by: staffId })), { onConflict: 'request_id,linkedin_key', ignoreDuplicates: true }).select('id')) ?? []).length
  if (added) await applyExclusions(r)
  return { added, repeated: keys.filter(Boolean).length - added, unusable: keys.filter(k => !k).length }
}
/** Undoes that, for every request of the event. People come back onto lists that are still being built, also when only that half was left to do.
 *  A list waiting for approval is not changed behind the approver's back. */
export async function letBack(r: RequestRow, links: string[]): Promise<{ back: number; relisted: number }> {
  const keys = [...new Set(links.map(l => linkedinKey(l)).filter((k): k is string => !!k))], ids = ok(await supabaseAdmin.rpc('ld_same_event', { p_request: r.id })) as unknown as string[]; let back = 0, relisted = 0
  for (const part of parts(keys, 100)) back += (ok(await supabaseAdmin.from('ld_exclusions').delete().in('request_id', ids).in('linkedin_key', part).select('id')) ?? []).length
  for (const o of (ok(await requests().select('*').in('id', ids).in('stage', ['submitted', 'assigned', 'building']).or('side.is.null,side.neq.cancelled')) ?? []) as RequestRow[]) {
    let changed = false
    const skip = await exclusions(o.id)
    for (const part of parts(keys, 100)) {
      const rows = ok(await people().select('id, input').eq('request_id', o.id).eq('status', 'excluded').in('key', part.map(k => `li:${k}`))) as { id: string; input: PersonInput }[], free = rows.filter(p => !skip(p.input)).map(p => p.id)
      const n = free.length ? ok(await supabaseAdmin.rpc('ld_relist', { p_request: o.id, p_ids: free })) as number : 0   // 0 when the list was submitted a moment ago
      if (n) { relisted += n; changed = true }
    }
    if (changed) await refreshEstimate(o)
  }
  return { back, relisted }
}
/** Takes excluded people off this list, and off every other list for the same event that is still being built. */
async function applyExclusions(r: RequestRow) {
  const ids = ok(await supabaseAdmin.rpc('ld_same_event', { p_request: r.id })) as unknown as string[], open = (ok(await requests().select('*').in('id', ids).in('stage', ['submitted', 'assigned', 'building', 'list_approval'])) ?? []) as RequestRow[]
  for (const o of open) {
    const skip = await exclusions(o.id), rows = await allRows<{ id: string; input: PersonInput }>((a, b) => people().select('id, input').eq('request_id', o.id).eq('status', 'listed').order('seq').range(a, b)), out = rows.filter(p => skip(p.input)).map(p => p.id)
    for (const part of parts(out, 100)) ok(await people().update({ status: 'excluded' }).in('id', part))
    if (out.length || o.id === r.id) await refreshEstimate(o)
    if (o.id === r.id) r.estimate = o.estimate
  }
}

/** The most this may cost: people we already hold with a fresh, usable email cost nothing. */
export async function refreshEstimate(r: RequestRow): Promise<number> {
  let n = 0, held = 0
  for (let from = 0; ; from += 150) {
    const rows = ok(await people().select('key').eq('request_id', r.id).eq('status', 'listed').order('seq').range(from, from + 149)) as { key: string }[]
    n += rows.length
    const keys = rows.filter(p => p.key.startsWith('li:')).map(p => p.key.slice(3)), since = new Date(Date.now() - 90 * 864e5).toISOString()
    if (keys.length) {
      const c = ok(await supabaseAdmin.from('ld_contacts').select('id, emails:ld_emails!inner(id)').in('linkedin_key', keys).gte('enriched_at', since).in('emails.status', ['good', 'risky']).eq('emails.former', false).gte('emails.checked_at', since))
      held += c?.length ?? 0
    }
    if (rows.length < 150) break
  }
  const estimate = estimateCredits(n - held, false) + (r.wants_phone ? n * 6 : 0)
  ok(await requests().update({ estimate }).eq('id', r.id))
  r.estimate = estimate
  return estimate
}

/** `made` runs as soon as the request exists, before anybody is told. */
export async function createRequest(staffId: string, b: Record<string, unknown>, made?: (id: string) => Promise<void>): Promise<{ id: string } | { error: string }> {
  const name = text(b.name, 120), purpose = text(b.purpose), eventId = text(b.eventId) || null, umbrellaId = text(b.umbrellaId) || null, phoneReason = text(b.phoneReason, 300) || null
  if (!name) return { error: 'Give the request a name.' }
  if (!!eventId === !!umbrellaId) return { error: 'Choose one event or umbrella event.' }
  const place = await findPlace(eventId ? 'event' : 'umbrella', eventId ?? umbrellaId)
  if (!place) return { error: 'That event was not found.' }
  const p = requestField(purpose, text(b.targetField) || null, place.type)
  if ('error' in p) return p
  const target = await checkChoice(place, p.field, b.targetValues, b.askTarget)
  if ('error' in target) return target
  if (b.wantsPhone === true && !phoneReason) return { error: 'Say why phone numbers are needed.' }
  const neededBy = text(b.neededBy) || null, wanted = b.wanted ? Number(b.wanted) : null
  if (neededBy && !/^\d{4}-\d{2}-\d{2}$/.test(neededBy)) return { error: 'The date is not valid.' }
  if (wanted !== null && (!Number.isInteger(wanted) || wanted < 1 || wanted > 100_000)) return { error: 'Give the number of contacts as a whole number.' }
  const list = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(x => text(x, 120)).filter(Boolean))].slice(0, 100), f = (b.brief ?? {}) as Record<string, unknown>
  const directory = text(f.directory, 500)
  if (directory && !/^https?:\/\//i.test(directory)) return { error: 'The directory link must start with http.' }
  const brief: Brief = { has: list(f.has), directory, description: text(f.description, 3000), l1: [], l2: list(f.l2), titles: list(f.titles), seniorities: list(f.seniorities), countries: list(f.countries), sizes: list(f.sizes) }
  const cats = await categories(), asked = list(f.l1)
  brief.l2 = brief.l2.filter(x => cats.some(c => c.l2 === x))
  brief.l1 = [...new Set([...asked.filter(x => cats.some(c => c.l1 === x)), ...cats.filter(c => brief.l2.includes(c.l2)).map(c => c.l1)])]
  const row = ok(await requests().insert({ name, purpose: p.purpose, event_id: eventId, umbrella_id: umbrellaId, target_field: p.field, target_values: target.values, phone_reason: b.wantsPhone === true ? phoneReason : null, needed_by: neededBy, wanted, wants_phone: b.wantsPhone === true, notes: text(b.notes, 3000) || null, brief, requester_id: staffId }).select('*').single()) as RequestRow
  await made?.(row.id)
  const people = Array.isArray(b.people) ? b.people as PersonInput[] : [], companies = Array.isArray(b.companies) ? b.companies as { use: string; rows: { name?: string }[] }[] : []
  for (const c of companies) await addCompanies(row, c.use, c.rows, staffId)
  if (people.length) await addPeople(row, people, staffId)
  await audit(row.id, staffId, 'submitted', { people: people.length }, row.event_id)
  const lead = await leadId()
  await createTask(row, lead)
  await tell([lead], row, 'New data request', `${name} is waiting to be assigned.`)
  if (!(await confirmedFor(place.kind, place.id, p.field)).length) await askForTarget(target, place.name, { requestId: row.id })
  return { id: row.id }
}

/** Tells the DRT lead that an event needs a target. Once, not for every person looked up. */
export async function askForTarget(t: Tag, event: string, from: { lookupId?: string; requestId?: string }): Promise<void> {
  if ((await heldEvents())[t.id]) return   // on hold until Madhu decides: DRT cannot set it yet
  if (await firstToAsk(t, from)) await tellAbout([await leadId()], { title: `${event} needs its ${TARGET_LABEL[t.field]}`, body: `Someone needs contacts for ${event}, and it has no confirmed ${TARGET_LABEL[t.field]} yet. The contacts wait until it is set.`, link: `/smart-data/event-targets?event=${t.id}`, button: 'Set the target', eventId: t.kind === 'event' ? t.id : null, umbrellaId: t.kind === 'umbrella' ? t.id : null })
}

/** The requester. A producer without a Smart Data role cannot open the request, so everything points to their drop, where they approve. Once they are no longer a producer of the event, the backup manager (or the module admins) approves. */
async function tellRequester(r: RequestRow, title: string, body: string, o: { approve?: boolean; not?: string } = {}): Promise<void> {
  if (r.purpose !== 'speaker' || (await getAbilities({ sid: r.requester_id }))?.request) return tell([r.requester_id].filter(x => x !== o.not), r, title, body)
  const c = ok(await supabaseAdmin.from('ld_proposal_speakers').select('candidate:speaker_proposal_candidates(batch_id, event_id)').eq('request_id', r.id).limit(1))?.[0]?.candidate as unknown as { batch_id: string; event_id: string } | undefined
  if (o.approve && !(c && await isEventProducer(c.event_id, r.requester_id))) {
    const backup = (await getSettings()).backupManagerId, admins = backup ? [backup] : (ok(await supabaseAdmin.from('ld_roles').select('staff_id').eq('role', 'admin')) ?? []).map(x => x.staff_id as string)
    return tell(admins, r, title, `${body} The person who sent these speakers is no longer a producer of the event, so you approve for them.`)
  }
  if (c) await tellAbout([r.requester_id].filter(x => x !== o.not), { title, body: title === 'Data delivered' ? 'The contact details of your approved speakers are complete. They are shown on the drop.' : body, link: `/admin/events/${c.event_id}/stakeholders/speaker-proposals/${c.batch_id}`, subject: `${title}: ${r.name}`, button: 'Open the drop', eventId: r.event_id })
}

const MESSAGE: Partial<Record<Action, [string, string]>> = {
  submit_list: ['List ready for your approval', 'Check the companies, the number of people and the estimated cost, then approve it or send it back.'],
  send_back: ['Data request sent back', 'The requester asked for changes.'],
  finish_without: ['Data delivered', 'The contacts are in HubSpot. Some could not be sent; they are shown on the request.'],
  cancel: ['Data request cancelled', 'No more work is needed on it.'],
}

export async function act(r: RequestRow, action: Action, staffId: string, can: Abilities, opts: { note?: string; assigneeId?: string; /** the state the person was looking at */ version?: string } = {}): Promise<{ ok: true } | { error: string }> {
  if (/^approve_/.test(action) && (!opts.version || Date.parse(opts.version) !== Date.parse(r.updated_at))) return { error: 'This request has changed since you opened it. Look at it again before you approve.' }
  const ctx = await contextOf(r), d = decide(stateOf(r), action, actor(staffId, can), ctx, { note: opts.note })
  if ('error' in d) return d
  let assignee = r.assignee_id
  if (action === 'assign') {
    const bad = await notDrt(opts.assigneeId)
    if (bad) return { error: bad }
    assignee = opts.assigneeId!
  }
  if (action === 'start' && !assignee) assignee = staffId
  // Only from the exact state this decision was made on: two people pressing at once cannot both win.
  let q = requests().update({ stage: d.stage, side: d.side, side_note: ['assign', 'resume_job', 'undo'].includes(action) ? r.side_note : d.note, approvals: d.approvals, assignee_id: assignee, ...(d.stage === 'delivered' && r.stage !== 'delivered' ? { delivered_at: new Date().toISOString() } : {}), updated_at: new Date().toISOString() }).eq('id', r.id).eq('updated_at', r.updated_at)
  q = r.side ? q.eq('side', r.side) : q.is('side', null)
  const next = (ok(await q.select('*')) as RequestRow[])[0]
  if (!next) return { error: 'Someone else changed this request a moment ago. Look at it again.' }
  await audit(r.id, staffId, action, { ...(opts.note ? { note: opts.note } : {}), ...(action === 'assign' ? { to: assignee } : {}), ...(d.approvals.list?.for || d.approvals.final?.for ? { for: r.requester_id } : {}) }, r.event_id)

  const jobs = (from: string[], patch: Record<string, unknown>) => supabaseAdmin.from('ld_jobs').update(patch).eq('request_id', r.id).in('status', from).then(ok)
  for (const e of d.effects) {
    if (e === 'enrich') ok(await supabaseAdmin.rpc('ld_queue_people', { p_request: r.id, p_ids: null, p_from: ['listed'], p_staff: staffId }))
    else if (e === 'check_hubspot') await hubspotJob(next, 'hubspot_check', staffId)
    else if (e === 'send') { ok(await people().update({ send_error: null }).eq('request_id', r.id).not('send_error', 'is', null)); await hubspotJob(next, 'hubspot_send', staffId) }
    else if (e === 'undo') await hubspotJob(next, 'hubspot_undo', staffId)
    else if (e === 'pause_jobs') await jobs(['queued', 'running'], { status: 'paused', paused_why: 'On hold' })
    else if (e === 'resume_job') await jobs(['paused'], { status: 'queued', paused_why: null })
    else if (e === 'cancel_jobs') {
      await jobs(LIVE_JOB, { status: 'cancelled', finished_at: new Date().toISOString() })
      ok(await supabaseAdmin.from('ld_sources').update({ status: 'failed', notes: ['Reading stopped because the request was cancelled.'] }).eq('request_id', r.id).eq('status', 'reading'))
    }
  }
  await mirrorTask(next)
  const [title, body] = MESSAGE[action] ?? ['', ''], say = `${body}${opts.note ? ` "${opts.note}"` : ''}`, others = (ids: (string | null)[]) => ids.filter(x => x !== staffId)
  if (d.effects.includes('tell_requester')) await tellRequester(next, title, say, { approve: action === 'submit_list', not: staffId })
  if (d.effects.includes('tell_worker')) await tell(others([next.assignee_id ?? await leadId()]), next, title, say)
  if (d.effects.includes('tell_lead')) await tell(others([await leadId()]), next, 'Cost needs your approval', `This request may use about ${next.estimate.toLocaleString('en-GB')} credits, over the limit of ${ctx.creditLimit.toLocaleString('en-GB')}.`)
  if (d.effects.includes('tell_admin')) await tell(others(((ok(await supabaseAdmin.from('ld_roles').select('staff_id').eq('role', 'admin')) ?? []) as { staff_id: string }[]).map(x => x.staff_id)), next, 'Phone numbers need your approval', 'Apollo credits are nearly used up, and this request asks for phone numbers.')
  if (action === 'assign') await tell(others([assignee]), next, 'Data request assigned to you', `Needed ${next.needed_by ? `by ${next.needed_by}` : 'with no date given'}.`)
  return { ok: true }
}

export async function notDrt(staffId: unknown): Promise<string | null> {
  if (typeof staffId !== 'string' || !/^[0-9a-f-]{36}$/i.test(staffId)) return 'Choose a DRT member.'
  return (await getAbilities({ sid: staffId }))?.drt ? null : 'Data requests can only be given to someone in the Data Research Team.'
}

export async function hubspotJob(r: RequestRow, kind: 'hubspot_check' | 'hubspot_send' | 'hubspot_undo', staffId: string | null): Promise<void> {
  ok(await supabaseAdmin.rpc('ld_queue_hubspot', { p_request: r.id, p_kind: kind, p_staff: staffId }))   // does nothing when one is already waiting or running
}

/** Moves a request on when its background work has finished. Safe to call any number of times: it only looks at what is there. */
export async function advance(requestId: string): Promise<void> {
  const r = await loadRequest(requestId)
  if (!r || r.side === 'cancelled' || r.side === 'on_hold') return
  const jobs = (ok(await supabaseAdmin.from('ld_jobs').select('id, kind, status').eq('request_id', r.id).order('created_at', { ascending: false }).limit(50)) ?? []) as { id: string; kind: string; status: string }[]
  if (jobs.some(j => LIVE_JOB.includes(j.status))) return
  const move = async (to: Partial<RequestRow>) => (ok(await requests().update({ ...to, updated_at: new Date().toISOString() }).eq('id', r.id).eq('updated_at', r.updated_at).select('*')) as RequestRow[])[0] ?? null
  const failed = async (j?: { id: string }) => !!j && ok(await supabaseAdmin.from('ld_job_items').select('id').eq('job_id', j.id).eq('status', 'failed').limit(1))!.length > 0
  const last = jobs[0]

  if (r.stage === 'enriching') {
    // Anyone still waiting (a crash between two steps) is queued now.
    if (ok(await supabaseAdmin.rpc('ld_queue_people', { p_request: r.id, p_ids: null, p_from: ['listed'], p_staff: null })) as number) return
    if (last?.kind === 'enrich') return hubspotJob(r, 'hubspot_check', null)
    const n = await move({ stage: 'drt_review', side_note: await failed(last) ? 'HubSpot could not be checked. It is checked again before final approval.' : null })
    if (n) { await audit(r.id, null, 'enriched', {}, r.event_id); await mirrorTask(n); const c = (await countsOf([r.id])).get(r.id); await tell([r.assignee_id], n, 'Data request ready for DRT review', `${c?.ready ?? 0} ready, ${c?.needs_completion ?? 0} need a look.`) }
  } else if (r.stage === 'drt_review' && r.approvals.review) {
    if (last?.kind !== 'hubspot_check') return hubspotJob(r, 'hubspot_check', null)
    if (await failed(last)) { const n = await move({ approvals: { ...r.approvals, review: undefined }, side_note: 'HubSpot could not be checked, so this was not sent for approval. Try again.' }); if (n) await tell([r.assignee_id], n, 'HubSpot check failed', 'The request was not sent for final approval. Open it and try again.'); return }
    if (!(await countsOf([r.id])).get(r.id)?.ready) { await move({ approvals: { ...r.approvals, review: undefined }, side_note: 'After the HubSpot check, nobody is left to send. The reasons are shown next to each person.' }); return }
    const n = await move({ stage: 'final_approval', side: null, side_note: null })
    if (n) { await audit(r.id, null, 'checked', {}, r.event_id); await mirrorTask(n); await tellRequester(n, 'Data ready for your final approval', 'Check the totals and the sample, then approve it to send the contacts to HubSpot.', { approve: true }) }
  } else if (r.stage === 'delivering') {
    if (last?.kind !== 'hubspot_send') return last?.kind === 'hubspot_undo' ? undefined : hubspotJob(r, 'hubspot_send', null)
    const c = (await countsOf([r.id])).get(r.id), left = (c?.ready ?? 0) - (c?.sent ?? 0), broke = await failed(last)
    // Cut short by a hold: some have been neither sent nor refused, so carry on.
    if (!broke && left - (c?.failed ?? 0) > 0) return hubspotJob(r, 'hubspot_send', null)
    if (left > 0 || broke) {
      if (r.side_note) return
      const n = await move({ side_note: broke ? `HubSpot stopped the send, with ${left} still to go. Press "Try the failed ones again".` : `${left} contact${left === 1 ? '' : 's'} could not be sent. The reason is shown next to each one.` })
      if (n) await tell([r.assignee_id], n, 'Some contacts could not be sent', `${left} of ${c?.ready ?? 0} were not sent to HubSpot.`)
      return
    }
    const n = await move({ stage: 'delivered', side_note: null, delivered_at: new Date().toISOString() })
    if (n) { await audit(r.id, null, 'delivered', { sent: c?.sent }, r.event_id); await mirrorTask(n); const done = `${c?.sent ?? 0} contacts are in HubSpot. The links to the lists are on the request.`; await tell([r.assignee_id].filter(x => x !== r.requester_id), n, 'Data delivered', done); await tellRequester(n, 'Data delivered', done) }
  }
}

/** Once a minute: picks up requests whose last step was cut short, and tries unfinished email checks again (up to 3 times, a day apart). */
export async function sweepRequests(): Promise<void> {
  const open = (ok(await requests().select('id, stage').in('stage', ['enriching', 'drt_review', 'delivering', 'delivered']).is('side', null).order('updated_at', { ascending: false }).limit(300)) ?? []) as { id: string; stage: Stage }[]
  for (const r of open) if (r.stage !== 'delivered') await advance(r.id)
  const waiting = open.filter(r => r.stage === 'drt_review' || r.stage === 'delivered').map(r => r.id)
  for (const ids of parts(waiting, 100)) {
    const due = (ok(await people().select('id, request_id').in('request_id', ids).eq('status', 'needs_completion').contains('reasons', ['email_unknown']).lt('email_tries', 4).lt('tried_at', new Date(Date.now() - 25 * 3600_000).toISOString()).limit(1000)) ?? []) as { id: string; request_id: string }[]
    for (const id of new Set(due.map(p => p.request_id))) ok(await supabaseAdmin.rpc('ld_queue_people', { p_request: id, p_ids: due.filter(p => p.request_id === id).map(p => p.id), p_from: ['needs_completion'], p_staff: null }))
  }
}
