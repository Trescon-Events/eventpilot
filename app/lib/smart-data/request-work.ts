// What the data worker does for requests: one person at a time while enriching, then batches against HubSpot.
import { supabaseAdmin } from '@/app/lib/supabase'
import { hubspotCall } from '@/app/lib/hubspot/crm-client'
import { enrich } from './engine'
import { engineDeps, saveResult, savePerson, tieCalls } from './store'
import { allRows, ok, parts } from './db'
import { SpendLimit, Waiting } from './ledger'
import { CHUNK, makeHubSpot, readDefs, type Outgoing } from './hubspot-bulk'
import { getMapping, withChosen } from './mapping'
import { fieldsOf, type Mapping } from './hubspot-fields'
import { departmentLabel, SMART_FIELDS } from './source-fields'
import { exclusions, eventName, loadRequest, overBudget, type PersonInput, type RequestRow } from './requests'
import { missing, relevantL2 } from './requirements'
import { countryOption } from './country'
import { countryTable } from './fields'
import { TARGET_WAITS } from './target-rules'
import { dropRequestTags, requestTarget, tagSent } from './targets'
import { categories, checkEmail, guessCategories, profileLink, website } from './tools'
import { domainOf, emailOf, isBrokenLinkedin, isEncodedLinkedin, isSalesNavigator, linkedinKey, linkedinUrl, nameKey, sameCompany } from './normalize'

const people = () => supabaseAdmin.from('ld_request_people')
type Row = { id: string; request_id: string; status: string; input: PersonInput; contact_id: string | null; email_tries: number; reasons: string[]; choice: string | null }

const CONTACT = 'id, first_name, last_name, job_title, seniority, country, city, linkedin_url, hubspot_id, enriched_at, extra, company:ld_companies(id, name, domain, website, country, industry, size_range, l2, extra, hubspot_id), emails:ld_emails(email, status, checked_at, former), phones:ld_phones(phone, kind, do_not_call)'

export async function enrichPerson(personId: string, job: { id: string; staffId: string | null }): Promise<{ contactId: string | null; summary: unknown }> {
  const row = ok(await people().select('id, request_id, status, input, contact_id, email_tries, reasons, choice').eq('id', personId).maybeSingle()) as Row | null
  const r = row && await loadRequest(row.request_id)
  if (!row || !r || row.status !== 'enriching') return { contactId: null, summary: { outcome: 'not needed any more' } }
  const { fix = {}, fixL2 = [], ...given } = row.input, notes: string[] = []
  const done = async (status: string, reasons: string[], more: Record<string, unknown> = {}) => { ok(await people().update({ status, reasons, notes, tried_at: new Date().toISOString(), ...more }).eq('id', row.id)); return { contactId: (more.contact_id as string | undefined) ?? null, summary: { outcome: status, reasons } } }
  const skip = await exclusions(r.id)
  if (skip(given)) return done('excluded', [])

  if (await overBudget(r)) throw new SpendLimit('This request has used the credits approved for it. The DRT lead can approve more')

  // 1. A normal profile link, if there is any way to get one.
  const input: PersonInput = { ...given, ...Object.fromEntries(['firstName', 'lastName', 'linkedinUrl', 'email'].filter(k => fix[k]).map(k => [k, fix[k]])), ...(fix.company ? { company: fix.company, domain: undefined } : {}), ...(fix.website ? { domain: fix.website } : {}) }
  if (!row.contact_id && input.firstName && input.lastName && (fix.firstName || fix.lastName || fix.company)) delete input.apolloId   // Apollo's own record led nowhere, so ask by name
  const link = input.linkedinUrl
  if (link && (isEncodedLinkedin(link) || isSalesNavigator(link))) {
    const normal = await profileLink(input)
    if (normal) input.linkedinUrl = normal
    else if (!linkedinKey(link)) delete input.linkedinUrl   // cannot be looked up as it is; the name and company may still do
  } else if (link && (isBrokenLinkedin(link) || !linkedinKey(link))) delete input.linkedinUrl

  // 2. The shared engine.
  const payer = { staffId: r.requester_id, eventId: r.event_id, jobId: job.id, requestId: r.id }
  const got = await enrich(input, { ...payer, wantsPhone: r.wants_phone }, engineDeps())
  if ('error' in got) return done('needs_completion', [link && !input.linkedinUrl ? 'link' : 'not_found'])
  notes.push(...got.notes)
  if (got.blocked) { notes.push(got.blocked); return done('blocked', []) }
  const p = got.person
  if (skip({ company: p.company?.name, domain: p.company?.domain, email: p.email?.address, linkedinUrl: p.linkedinUrl })) return done('excluded', [])
  const found = got.outcome !== 'not_found' || !!Object.keys(fix).length

  // The email then belongs to another employer than the one asked for: usually a new job, sometimes the wrong person. DRT decides.
  if (got.outcome !== 'not_found' && !fix.company && given.company && p.company?.name && !sameCompany({ name: given.company, domain: domainOf(given.domain) }, { name: p.company.name, domain: domainOf(p.company.domain ?? p.company.website) }) && !sameCompany({ name: p.company.name }, { name: given.company }))
    notes.push(`The list says ${given.company}, but this person was found at ${p.company.name}. Check whether they changed jobs.`)

  // 3. Corrections typed by DRT win. What came with the list only fills gaps.
  if (found) {
    p.firstName = fix.firstName || p.firstName || given.firstName; p.lastName = fix.lastName || p.lastName || given.lastName
    p.jobTitle = fix.jobTitle || p.jobTitle || given.jobTitle; p.country = fix.country || p.country || given.country
    if (fix.linkedinUrl && linkedinKey(fix.linkedinUrl)) p.linkedinUrl = linkedinUrl(linkedinKey(fix.linkedinUrl)!)
    const site = domainOf(fix.website)
    if (fix.company || site) p.company = { name: fix.company || p.company?.name || given.company, domain: site ?? (fix.company ? null : p.company?.domain), ...(fix.company ? {} : { id: p.company?.id }), siteConfirmed: !!site }
    // The provider knew an encoded link but not the normal one. Its name and company may find it.
    if (isEncodedLinkedin(p.linkedinUrl) || !p.linkedinUrl) { const normal = await profileLink({ firstName: p.firstName, lastName: p.lastName, company: p.company?.name }); if (normal) p.linkedinUrl = normal }
    if (p.company?.name && !domainOf(p.company.domain ?? p.company.website)) {
      const w = await website(p.company.name, p.company.country ?? p.country ?? null, payer, p.email?.status === 'good' ? p.email.address.split('@')[1] : null)
      if (w.domain) { p.company.domain = w.domain; p.company.siteConfirmed = true } else notes.push(`Website: ${w.reason}`)
    }
  }
  // An address typed by DRT replaces ours, once it has been checked. HubSpot's address, when DRT chose to keep it, needs the same check.
  const typed = emailOf(fix.email)
  if (found && typed && p.email?.address !== typed) {
    const v = await checkEmail(typed, payer)
    if (v.status === 'invalid') { notes.push(`${typed} will bounce, so it was not used.`); p.email = null } else p.email = { address: typed, status: v.status, source: 'drt', checkedAt: v.at }
  }
  const contactId = found ? await savePerson(p, `request ${r.number}`) : await saveResult(got, `request ${r.number}`)
  if (found) await tieCalls(got.asked, contactId)
  if (got.phonePending) throw new Waiting('Apollo is still looking for the phone number')   // saved; come back for the phone
  if (!found || !contactId) return done('needs_completion', ['not_found'], { contact_id: contactId })
  if (typed && p.email) ok(await supabaseAdmin.from('ld_emails').update({ former: true }).eq('contact_id', contactId).neq('email', typed))   // DRT says the others are out of date
  if (fix.firstName || fix.lastName) ok(await supabaseAdmin.from('ld_contacts').update({ first_name: p.firstName, last_name: p.lastName, full_name: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim(), name_key: nameKey(`${p.firstName ?? ''} ${p.lastName ?? ''}`) }).eq('id', contactId))
  if (ok(await people().select('id').eq('request_id', r.id).eq('contact_id', contactId).neq('id', row.id).not('status', 'in', '(duplicate,dropped)').limit(1))!.length) return done('duplicate', [], { contact_id: contactId })

  // 4. The company's categories, once per company. HubSpot's own values come first.
  const c = (ok(await supabaseAdmin.from('ld_contacts').select(CONTACT).eq('id', contactId).single()) as unknown as Saved).company
  let l2 = c?.l2 ?? [], guess = false
  // Chosen by DRT for this person's company, which may only just have been created from their other corrections.
  if (c && fixL2.length && fixL2.join() !== l2.join()) { l2 = fixL2; ok(await supabaseAdmin.from('ld_companies').update({ l2, extra: { ...c.extra, l2From: 'DRT', l2Guess: undefined, l2Why: undefined } }).eq('id', c.id)) }
  if (c && !l2.length) {
    const known = await categories(), theirs = (got.hubspotL2 ?? []).map(v => known.find(k => k.hubspot_l2 === v)?.l2).filter((x): x is string => !!x)
    const g = theirs.length ? { l2: theirs, sure: true, page: 'HubSpot', why: '' } : await guessCategories({ name: c.name, domain: c.domain, industry: c.industry, country: c.country })
    if (g.sure) { l2 = g.l2; ok(await supabaseAdmin.from('ld_companies').update({ l2, extra: { ...c.extra, l2From: g.page } }).eq('id', c.id)) }
    else if (g.l2.length) { guess = true; ok(await supabaseAdmin.from('ld_companies').update({ extra: { ...c.extra, l2Guess: g.l2, l2Why: g.why } }).eq('id', c.id)) }
  }
  const reasons = missing(p, l2, guess), unknown = reasons.includes('email_unknown')
  return done(reasons.length ? 'needs_completion' : 'ready', reasons, { contact_id: contactId, l2: relevantL2(l2, r.brief.l2), ...(unknown ? { email_tries: row.email_tries + 1 } : {}) })
}

type Saved = {
  id: string; first_name: string; last_name: string; job_title: string; seniority: string | null; country: string; city: string | null; linkedin_url: string; hubspot_id: string | null; enriched_at: string | null; extra: Record<string, unknown> | null
  company: { id: string; name: string; domain: string | null; website: string | null; country: string | null; industry: string | null; size_range: string | null; l2: string[]; extra: Record<string, unknown>; hubspot_id: string | null } | null
  emails: { email: string; status: string; checked_at: string | null; former: boolean }[]; phones: { phone: string; kind: string | null; do_not_call: boolean }[]
}
type Target = Awaited<ReturnType<typeof requestTarget>>
/** The details kept in `extra`, by Smart Data field. */
const extras = (of: 'person' | 'company', extra: Record<string, unknown> | null, m: Mapping) => Object.fromEntries([...SMART_FIELDS.filter(f => f.of === of && f.extra).map(f => [f.key, f.extra!]), ...fieldsOf(of === 'person' ? 'contact' : 'company', m).filter(f => f.own).map(f => [f.key, f.key])].filter(([, at]) => extra?.[at] != null).map(([k, at]) => [k, String(extra![at])]))
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

async function outgoing(r: RequestRow, rows: (Row & { l2: string[] })[], tags: string[], target: Target, mapping: Mapping): Promise<{ people: Outgoing[]; unfit: string[] }> {
  const cats = new Map((await categories()).map(c => [c.l2, c])), saved = new Map<string, Saved>()
  for (const ids of parts(rows.map(x => x.contact_id).filter((x): x is string => !!x), 100)) for (const c of ok(await supabaseAdmin.from('ld_contacts').select(CONTACT).in('id', ids)) as unknown as Saved[]) saved.set(c.id, c)
  const table = await countryTable(), out: Outgoing[] = [], unfit: string[] = [], late: string[] = [], skip = await exclusions(r.id)   // someone may have been excluded for this event since
  for (const x of rows) {
    const c = x.contact_id ? saved.get(x.contact_id) : undefined, order = ['good', 'risky']
    const typed = emailOf(x.input.fix?.email), e = c?.emails.filter(m => order.includes(m.status) && emailOf(m.email) && (!typed || m.email === typed)).sort((a, b) => Number(a.former) - Number(b.former) || order.indexOf(a.status) - order.indexOf(b.status))[0], domain = domainOf(c?.company?.domain ?? c?.company?.website)
    const l2 = (x.l2.length ? x.l2 : c?.company?.l2 ?? []).map(k => cats.get(k)).filter((k): k is NonNullable<typeof k> => !!k?.hubspot_l2)
    // The last gate: whatever happened before, a contact without every required field is not sent.
    if (!c || !e || !domain || !l2.length || !c.first_name || !c.last_name || !c.job_title || !c.country || !linkedinKey(c.linkedin_url) || isEncodedLinkedin(c.linkedin_url)) { unfit.push(x.id); continue }
    if (skip({ company: c.company!.name, domain, email: e.email, linkedinUrl: c.linkedin_url })) { late.push(x.id); continue }
    const all = (c.company!.l2 ?? []).map(k => cats.get(k)).filter((k): k is NonNullable<typeof k> => !!k?.hubspot_l2)
    const mobile = c.phones.find(p => /mobile|cell/i.test(p.kind ?? '')), other = c.phones.find(p => p !== mobile)
    out.push({
      id: x.id, email: e.email, linkedinUrl: c.linkedin_url, checkedAt: c.enriched_at, keepHubspotEmail: x.choice === 'keep_hubspot_email',
      values: {
        ...extras('person', c.extra, mapping), department: departmentLabel(c.extra?.departments),
        firstName: c.first_name, lastName: c.last_name, jobTitle: c.job_title, company: c.company!.name, website: domain, country: c.country, countryList: countryOption(c.country, table.options, table.chosen), city: c.city, linkedin: c.linkedin_url, linkedinNative: c.linkedin_url,
        l1: l2[0].hubspot_l1 ?? l2[0].l1, l2: l2.map(k => k.hubspot_l2!), industry: c.company!.industry, seniority: c.seniority, mobile: mobile?.phone, phone: other?.phone, source: 'DRT Bulk Upload', tags, ...(target.field ? { [`target_${target.field}`]: target.hubspot } : {}),
        emailCheckedOn: e.checked_at?.slice(0, 10), enrichedOn: c.enriched_at?.slice(0, 10), doNotCall: c.phones.some(p => p.do_not_call) ? 'true' : null,
      },
      company: { domain, id: c.company!.id, hubspotId: c.company!.hubspot_id, asNew: c.company!.extra?.hubspotNew === true, checkedAt: null, values: { ...extras('company', c.company!.extra, mapping), name: c.company!.name, country: c.company!.country, size: c.company!.size_range, l1: all[0]?.hubspot_l1 ?? all[0]?.l1, l2: all.map(k => k.hubspot_l2!) } },
    })
  }
  if (late.length) ok(await people().update({ status: 'excluded' }).in('id', late))
  return { people: out, unfit }
}

async function hubspotFor(r: RequestRow) {
  const { mapping, approved } = await getMapping(), event = await eventName(r), target = await requestTarget(r)
  return { api: makeHubSpot(hubspotCall, mapping, await withChosen(await readDefs(hubspotCall, mapping), mapping)), mapping, approved: !!approved, event, target, tags: [`Event: ${event}`, `Purpose: ${cap(r.purpose).replace('_', ' ')}`, `Request: ${r.number} ${r.name}`] }
}
const waiting = (requestId: string) => allRows<Row & { l2: string[] }>((a, b) => people().select('id, request_id, status, input, contact_id, email_tries, reasons, choice, l2').eq('request_id', requestId).eq('status', 'ready').is('sent_at', null).is('send_error', null).order('seq').range(a, b))
const incomplete = (ids: string[]) => ids.length ? people().update({ status: 'needs_completion', reasons: ['error'], notes: ['A required field went missing after the check. Try this person again.'] }).in('id', ids).then(ok) : null

/** Looks every ready person up in HubSpot and notes what sending would do. Changes nothing there. */
export async function checkHubspot(requestId: string): Promise<{ checked: number }> {
  const r = (await loadRequest(requestId))!, rows = await waiting(requestId), { api, tags, target, mapping } = await hubspotFor(r), emails = new Set<string>()
  for (const part of parts(rows, CHUNK)) {
    const { people: out, unfit } = await outgoing(r, part, tags, target, mapping)
    await incomplete(unfit)
    const plans = await api.plan(out)
    await Promise.all(out.map(async p => {
      const a = plans.get(p.id)!, again = emails.has(p.email); emails.add(p.email)
      const note = again ? 'Another person in this request has the same email' : a.action === 'skip' || a.action === 'review' || a.action === 'company' ? a.why : null
      const plan = { action: again ? 'skip' : a.action, hubspotId: 'hubspotId' in a ? a.hubspotId : null, changes: 'changes' in a ? a.changes : {} }
      ok(await people().update({ plan, hubspot_id: plan.hubspotId, ...(again ? { status: 'duplicate' } : a.action === 'review' ? { status: 'needs_completion', reasons: ['job_change'] } : a.action === 'company' ? { status: 'needs_completion', reasons: ['company_match'] } : a.action === 'skip' ? { status: /same email/.test(a.why) ? 'duplicate' : 'blocked' } : {}), ...(note ? { notes: [note] } : {}) }).eq('id', p.id))
    }))
  }
  return { checked: rows.length }
}

/** One HubSpot send at a time in this worker, so two requests cannot create the same new company at once. */
let line: Promise<unknown> = Promise.resolve()
function inLine<T>(work: () => Promise<T>): Promise<T> { const run = line.catch(() => undefined).then(work); line = run; return run }
export const sendHubspot = (requestId: string, stop: () => boolean) => inLine(() => sendNow(requestId, stop))
export const undoHubspot = (requestId: string) => inLine(() => undoNow(requestId))

async function sendNow(requestId: string, stop: () => boolean): Promise<{ sent: number; failed: number }> {
  const r = (await loadRequest(requestId))!, { api, approved, event, tags, target, mapping } = await hubspotFor(r)
  if (!approved) throw new Error('The field mapping has not been approved. A module admin does that on the Field mapping page')
  if (target.state !== 'ready') throw new Error(TARGET_WAITS[target.state])
  let sent = 0, failed = 0
  const lists = { ...r.lists }
  if (!lists.ready || !(await api.listExists(lists.ready))) {   // someone may have deleted it in HubSpot
    lists.ready = await api.makeList(`${event} | ${r.name}`, r.number)
    ok(await supabaseAdmin.from('ld_requests').update({ lists }).eq('id', r.id))
  }
  const store = { company: async (id: string, hubspotId: string) => { ok(await supabaseAdmin.from('ld_companies').update({ hubspot_id: hubspotId }).eq('id', id)) }, log: async (entries: { personId: string | null; object: string; hubspotId: string; action: string; changes: unknown }[]) => {
    const ids = (ok(await supabaseAdmin.from('ld_hubspot_log').insert(entries.map(e => ({ request_id: r.id, person_id: e.personId, object: e.object, hubspot_id: e.hubspotId, action: e.action, changes: e.changes }))).select('id')) ?? []).map(x => x.id)
    return async () => { ok(await supabaseAdmin.from('ld_hubspot_log').delete().in('id', ids)) }
  } }
  for (;;) {
    if (stop()) throw new Waiting('The worker is restarting')
    const state = await loadRequest(requestId)
    if (!state || state.side === 'on_hold' || state.side === 'cancelled') return { sent, failed }
    const part = (ok(await people().select('id, request_id, status, input, contact_id, email_tries, reasons, choice, l2').eq('request_id', r.id).eq('status', 'ready').is('sent_at', null).is('send_error', null).order('seq').limit(CHUNK)) ?? []) as (Row & { l2: string[] })[]
    if (!part.length) return { sent, failed }
    const { people: out, unfit } = await outgoing(r, part, tags, target, mapping)
    await incomplete(unfit)
    if (!out.length) continue
    const at = new Date().toISOString(), contact = new Map(part.map(p => [p.id, p.contact_id]))
    for (const x of await api.send(out, lists.ready, store as never)) {
      const patch = x.action === 'failed' ? { send_error: x.why } : x.action === 'review' ? { status: 'needs_completion', reasons: ['job_change'], notes: [x.why], hubspot_id: x.hubspotId } : x.action === 'company' ? { status: 'needs_completion', reasons: ['company_match'], notes: [x.why] } : x.action === 'skip' ? { status: /same email/.test(x.why ?? '') ? 'duplicate' : 'blocked', notes: [x.why] } : { sent_at: at, hubspot_id: x.hubspotId, plan: { action: x.action } }
      ok(await people().update(patch).eq('id', x.id))
      if ('sent_at' in patch) { sent++; await tagSent(r, [contact.get(x.id)!], target.values.map(v => v.id)); ok(await supabaseAdmin.from('ld_contacts').update({ hubspot_id: x.hubspotId }).eq('id', contact.get(x.id)!)) }
      if (x.action === 'failed') failed++
    }
  }
}

/** Takes the people off the list and puts back the values we replaced. HubSpot contacts are never deleted. */
async function undoNow(requestId: string): Promise<{ undone: number }> {
  const r = (await loadRequest(requestId))!, { api } = await hubspotFor(r)
  const sent = await allRows<{ id: string; hubspot_id: string }>((a, b) => people().select('id, hubspot_id').eq('request_id', r.id).not('sent_at', 'is', null).order('seq').range(a, b))
  // Also those written just before a failure, who were never marked as sent.
  const logged = await allRows<{ hubspot_id: string }>((a, b) => supabaseAdmin.from('ld_hubspot_log').select('hubspot_id').eq('request_id', r.id).eq('object', 'contact').is('undone_at', null).order('id').range(a, b))
  const contacts = [...new Set([...sent, ...logged].map(x => x.hubspot_id))]
  for (const id of Object.values(r.lists)) if (await api.listExists(id)) for (const ids of parts(contacts, 500)) await api.removeFromList(id, ids)
  for (;;) {
    const rows = (ok(await supabaseAdmin.from('ld_hubspot_log').select('id, object, hubspot_id, changes').eq('request_id', r.id).eq('action', 'update').is('undone_at', null).order('id', { ascending: false }).limit(50)) ?? []) as { id: number; object: 'contact' | 'company'; hubspot_id: string; changes: never }[]
    if (!rows.length) break
    for (const x of rows) { await api.restore(x.object, [{ hubspotId: x.hubspot_id, changes: x.changes }]); ok(await supabaseAdmin.from('ld_hubspot_log').update({ undone_at: new Date().toISOString() }).eq('id', x.id)) }
  }
  await dropRequestTags(r.id)
  for (const ids of parts(sent.map(s => s.id), 200)) ok(await people().update({ sent_at: null, plan: null }).in('id', ids))
  ok(await supabaseAdmin.from('ld_hubspot_log').update({ undone_at: new Date().toISOString() }).eq('request_id', r.id).is('undone_at', null))
  return { undone: contacts.length }
}
