// The database and HubSpot behind the engine. Server only.
import { supabaseAdmin } from '@/app/lib/supabase'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { RateLimited, type LedgerStore } from './ledger'
import type { EngineDeps, EnrichResult, HubSpotHit, Person } from './engine'
import { liveProviders, type PersonQuery } from './providers'
import { extraOf, JOB_EXTRA } from './source-fields'
import { sourcesNow } from './mapping'
import { sawFields } from './provider-check'
import { linkedinKey, linkedinUrl, nameKey, companyKey, sameCompany, samePersonName, surelySame, emailOf, domainOf, phoneOf } from './normalize'

const ok = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }

export const ledgerStore: LedgerStore = {
  async live(callKey) {
    const d = ok(await supabaseAdmin.from('ld_credit_log').select('id, status, response, created_at, provider_ref').eq('call_key', callKey).neq('status', 'failed').eq('superseded', false).maybeSingle())
    return d ? { id: d.id, status: d.status, response: d.response, createdAt: d.created_at, ref: d.provider_ref } : null
  },
  async begin(m) {
    const { data, error } = await supabaseAdmin.from('ld_credit_log').insert({ provider: m.provider, operation: m.operation, call_key: m.callKey, staff_id: m.staffId ?? null, event_id: m.eventId ?? null, contact_id: m.contactId ?? null, job_id: m.jobId ?? null, request_id: m.requestId ?? null }).select('id').single()
    if (error?.code === '23505') return null
    if (error) throw new Error(error.message)
    return data.id
  },
  async finish(id, p) { ok(await supabaseAdmin.from('ld_credit_log').update({ status: p.status, credits: p.credits ?? 0, estimated: p.estimated ?? false, response: p.response ?? null, error: p.error ?? null, finished_at: new Date().toISOString() }).eq('id', id)) },
  async setRef(id, ref) { ok(await supabaseAdmin.from('ld_credit_log').update({ provider_ref: ref }).eq('id', id)) },
  async supersede(id) { ok(await supabaseAdmin.from('ld_credit_log').update({ superseded: true }).eq('id', id)) },
}

const COMPANY = 'id, name, domain, website, country, industry, size_range'
const CONTACT = `id, first_name, last_name, job_title, seniority, country, city, linkedin_url, apollo_person_id, hubspot_id, enriched_at, company:ld_companies(${COMPANY}), emails:ld_emails(email, status, source, checked_at, former), phones:ld_phones(phone, kind, do_not_call, source)`

/* By LinkedIn link, then name with company (PRD 9.1: a name match is only a suggestion; the engine decides what it may be used for). */
async function findContactRow(q: PersonQuery) {
  const key = linkedinKey(q.linkedinUrl)
  if (key) return ok(await supabaseAdmin.from('ld_contacts').select(CONTACT).eq('linkedin_key', key).maybeSingle())
  if (q.apolloId) return ok(await supabaseAdmin.from('ld_contacts').select(CONTACT).eq('apollo_person_id', q.apolloId).order('enriched_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle())
  if (!q.firstName && q.email) {
    const ids = (ok(await supabaseAdmin.from('ld_emails').select('contact_id').eq('email', q.email).limit(2)) ?? []).map(e => e.contact_id)
    return ids.length === 1 ? ok(await supabaseAdmin.from('ld_contacts').select(CONTACT).eq('id', ids[0]).maybeSingle()) : null
  }
  if (!q.firstName || !q.lastName || !(q.domain || q.company)) return null
  const rows = ok(await supabaseAdmin.from('ld_contacts').select(CONTACT).eq('name_key', nameKey(`${q.firstName} ${q.lastName}`)).not('company_id', 'is', null).limit(50)) as unknown as { company: { name: string; domain: string | null } }[]
  const at = rows.filter(r => q.domain && r.company.domain ? r.company.domain === q.domain : !!q.company && companyKey(r.company.name) === companyKey(q.company))
  return at.length === 1 ? at[0] : null
}

async function records(q: PersonQuery): Promise<Person | null> {
  const r = await findContactRow(q) as any // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!r) return null
  const rank: Record<string, number> = { good: 3, risky: 2, unknown: 1 }
  type E = { email: string; status: NonNullable<Person['email']>['status']; source: string; checked_at: string | null; former: boolean }
  const emails = ((r.emails ?? []) as E[]).filter(e => e.status !== 'invalid').sort((a, b) => Number(a.former) - Number(b.former) || rank[b.status] - rank[a.status] || String(b.checked_at).localeCompare(String(a.checked_at)))
  const e = emails[0]
  return {
    id: r.id, firstName: r.first_name, lastName: r.last_name, jobTitle: r.job_title, seniority: r.seniority, country: r.country, city: r.city, linkedinUrl: r.linkedin_url, apolloId: r.apollo_person_id, hubspotId: r.hubspot_id, detailsAt: r.enriched_at,
    company: r.company ? { id: r.company.id, name: r.company.name, domain: r.company.domain, website: r.company.website, country: r.company.country, industry: r.company.industry, size: r.company.size_range } : null,
    email: e ? { address: e.email, status: e.status, source: e.source, checkedAt: e.checked_at, ...(e.former ? { former: true } : {}) } : null,
    phones: (r.phones ?? []).map((p: { phone: string; kind: string; do_not_call: boolean; source: string }) => ({ phone: p.phone, kind: p.kind ?? 'unknown', doNotCall: p.do_not_call, source: p.source })),
  }
}

async function hubspot(q: PersonQuery): Promise<HubSpotHit | null> {
  const token = (await getGlobalSecret(GLOBAL_SECRET_IDS.hubspotCrmServiceKey)) || process.env.HUBSPOT_CRM_SERVICE_KEY
  if (!token) throw new Error('HubSpot is not set up')
  const slug = linkedinKey(q.linkedinUrl)
  const filterGroups: unknown[] = []
  const email = emailOf(q.email)
  if (email) filterGroups.push({ filters: [{ propertyName: 'email', operator: 'EQ', value: email }] })
  if (slug) {
    const variants = [`https://www.linkedin.com/in/${slug}`, `https://www.linkedin.com/in/${slug}/`, `http://www.linkedin.com/in/${slug}`, `https://linkedin.com/in/${slug}`, `www.linkedin.com/in/${slug}`]
    filterGroups.push({ filters: [{ propertyName: 'linkedin', operator: 'IN', values: variants }] }, { filters: [{ propertyName: 'hs_linkedin_url', operator: 'IN', values: variants }] })
  }
  if (!filterGroups.length) return null
  const res = await searchTurn(() => fetch('https://api.hubapi.com/crm/v3/objects/contacts/search', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ limit: 10, filterGroups, properties: ['email', 'firstname', 'lastname', 'jobtitle', 'company', 'country', 'city', 'website', 'linkedin', 'hs_linkedin_url', 'phone', 'mobilephone', 'hs_email_optout', 'hs_email_bounce', 'hs_email_hard_bounce_reason_enum', 'sub_industry_l2'] }),
  }))
  if (res.status === 429) throw new RateLimited('HubSpot')
  if (!res.ok) throw new Error(`HubSpot search failed (${res.status})`)
  const hits = ((await res.json()).results ?? []) as { id: string; properties: Record<string, string | null> }[]
  const hit = hits.find(h => slug && [h.properties.linkedin, h.properties.hs_linkedin_url].some(u => linkedinKey(u) === slug)) ?? hits[0]
  if (!hit) return null
  const p = hit.properties
  const stop = (p: Record<string, string | null>) => p.hs_email_optout === 'true' ? 'This person has unsubscribed (HubSpot).' : p.hs_email_hard_bounce_reason_enum ? 'Email to this person has hard bounced (HubSpot).' : null
  const doNotContact = hits.map(h => stop(h.properties)).find(Boolean) ?? null
  const domain = domainOf(p.website)
  return {
    hubspotId: hit.id, doNotContact, l2: (p.sub_industry_l2 ?? '').split(';').map(x => x.trim()).filter(Boolean), phones: [p.mobilephone, p.phone].map(phoneOf).filter((x): x is string => !!x),
    person: { firstName: p.firstname, lastName: p.lastname, jobTitle: p.jobtitle, country: p.country, city: p.city, linkedinUrl: linkedinKey(p.linkedin) ? p.linkedin : p.hs_linkedin_url, emails: emailOf(p.email) ? [emailOf(p.email)!] : [], company: p.company ? { name: p.company, domain, website: p.website } : null },
  }
}

/** HubSpot allows about 5 searches a second for the whole account, so this process starts at most 4. */
let nextSearch = 0
export async function searchTurn<R extends { status: number }>(run: () => Promise<R>): Promise<R> {
  for (let attempt = 0; ; attempt++) {
    const at = Math.max(Date.now(), nextSearch)
    nextSearch = at + 250
    if (at > Date.now()) await new Promise(r => setTimeout(r, at - Date.now()))
    const res = await run()
    if (res.status !== 429 || attempt === 2) return res
    nextSearch = Math.max(nextSearch, Date.now() + 1100)
  }
}

/** Colleagues for the email finder: people held at this company, with addresses that were checked. */
async function colleagues(c: { id?: string | null; domain?: string | null }) {
  if (!c.id && !c.domain) return []
  const q = supabaseAdmin.from('ld_contacts').select('first_name, last_name, emails:ld_emails!inner(email, status, former), company:ld_companies!inner(id, domain)').in('emails.status', ['good', 'risky']).eq('emails.former', false)
  const rows = ok(await (c.domain ? q.eq('company.domain', c.domain) : q.eq('company_id', c.id!)).limit(500)) as unknown as { first_name: string | null; last_name: string | null; emails: { email: string; status: string }[] }[]
  return rows.flatMap(r => r.emails.map(e => ({ firstName: r.first_name, lastName: r.last_name, email: e.email, status: e.status })))
}

/** Held for anyone who is not certainly this person, whatever its status and wherever they work. */
async function taken(email: string, p: Person) {
  const rows = ok(await supabaseAdmin.from('ld_emails').select('contact:ld_contacts!inner(first_name, last_name, linkedin_url)').eq('email', email).limit(50)) as unknown as { contact: { first_name: string | null; last_name: string | null; linkedin_url: string | null } }[]
  return rows.some(({ contact: c }) => !surelySame({ firstName: c.first_name, lastName: c.last_name, linkedinUrl: c.linkedin_url }, p))
}

export const engineDeps = (): EngineDeps => ({ providers: liveProviders(process.env, fetch, { sources: sourcesNow, saw: sawFields }), ledger: ledgerStore, records, hubspot, colleagues, taken })

/** A first purchase is logged before the person is saved. Tie it to them, so the clean-up can find the details in it. */
export async function tieCalls(asked: string[] | undefined, contactId: string | null) {
  if (asked?.length && contactId) ok(await supabaseAdmin.from('ld_credit_log').update({ contact_id: contactId }).in('call_key', asked).is('contact_id', null))
}

/** Keep the outcome of an enrichment. Returns the contact id. Someone who was not found is not kept, only what was typed is known. */
export async function saveResult(r: EnrichResult, source: string): Promise<string | null> {
  if (r.blocked) return null
  if (r.fromRecords) {   // reused, so it is still in use: the monthly clean-up leaves it alone
    if (r.person.id) ok(await supabaseAdmin.from('ld_contacts').update({ last_used_at: new Date().toISOString() }).eq('id', r.person.id))
    return r.person.id ?? null
  }
  const id = r.person.id || r.outcome !== 'not_found' || r.phonePending ? await savePerson(r.person, source) : null
  await tieCalls(r.asked, id)
  return id
}

const clash = (e: { code?: string } | null) => e?.code === '23505'
/** `extra` with the new details added, or nothing when it would stay the same: other work writes to it too. */
function extraNow(have: unknown, more: Record<string, string>, drop: string[] = []): { extra?: Record<string, unknown> } {
  const old = (have ?? {}) as Record<string, unknown>, gone = drop.filter(k => k in old && !more[k])
  if (!gone.length && Object.entries(more).every(([k, v]) => old[k] === v)) return {}
  return { extra: { ...Object.fromEntries(Object.entries(old).filter(([k]) => !gone.includes(k))), ...more } }
}
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''))

async function saveCompany(c: NonNullable<Person['company']>, source: string, now: string, again = false): Promise<string | null> {
  if (!c.name) return null
  let domain = domainOf(c.domain ?? c.website)
  const table = () => supabaseAdmin.from('ld_companies')
  let id: string | null = null
  if (c.id) {   // the same employer as before: stay on its record, and never move its website onto or off another one
    const mine = ok(await table().select('id, domain').eq('id', c.id).maybeSingle())
    const other = domain && !mine?.domain ? ok(await table().select('id, name').eq('domain', domain).maybeSingle()) : null
    // The same employer is held twice, once without its website: use the complete record. This is not a job change.
    if (mine && other && other.id !== mine.id && (c.siteConfirmed || sameCompany({ name: c.name }, { name: other.name }))) { c.sameEmployer = true; ok(await table().update({ last_used_at: now }).eq('id', other.id)); return other.id }
    if (mine) { id = mine.id; if (mine.domain || other) domain = null }
  } else if (domain) id = ok(await table().select('id').eq('domain', domain).maybeSingle())?.id ?? null
  else {
    // A name alone does not prove which business it is: link to it, but do not change its details.
    const rows = ok(await table().select('id, domain').eq('name_key', nameKey(c.name)).order('created_at').order('id').limit(50)) ?? []
    const match = rows.length === 1 ? rows[0] : rows.find(r => !r.domain)
    if (match) { ok(await table().update({ last_used_at: now }).eq('id', match.id)); return match.id }
  }
  const patch = clean({ website: c.website, country: c.country, industry: c.industry, size_range: c.size, domain })
  const more = extraOf(c.kept)
  if (id) {
    const extra = Object.keys(more).length ? extraNow(ok(await table().select('extra').eq('id', id).maybeSingle())?.extra, more) : {}
    ok(await table().update({ ...patch, ...extra, last_used_at: now, updated_at: now }).eq('id', id)); return id
  }
  const r = await table().insert({ ...patch, ...extraNow({}, more), name: c.name, name_key: nameKey(c.name), source, enriched_at: now }).select('id').single()
  if (clash(r.error) && !again) return saveCompany(c, source, now, true)   // someone else added it a moment ago
  return ok(r)!.id
}

/** Which record is this person? By LinkedIn link, then the record the lookup started from, then a shared email if the name fits
 *  and the links do not contradict each other (a mailbox such as info@ can belong to several people). */
async function whichContact(p: Person, key: string | null) {
  const get = () => supabaseAdmin.from('ld_contacts').select('id, first_name, last_name, linkedin_key, company_id, extra')
  if (key) { const r = ok(await get().eq('linkedin_key', key).maybeSingle()); if (r) return r }
  if (p.id) { const r = ok(await get().eq('id', p.id).maybeSingle()); if (r && (!r.linkedin_key || !key)) return r }
  if (!p.email || !p.firstName || !p.lastName) return null
  const ids = (ok(await supabaseAdmin.from('ld_emails').select('contact_id').eq('email', p.email.address).limit(20)) ?? []).map(e => e.contact_id)
  if (!ids.length) return null
  const fits = (ok(await get().in('id', ids)) ?? []).filter(r => r.first_name && r.last_name && samePersonName(`${r.first_name} ${r.last_name}`, `${p.firstName} ${p.lastName}`) && (!r.linkedin_key || !key))
  return fits.length === 1 ? fits[0] : null
}

/** Keep what was found. Empty values never replace held ones, and a name already held is not changed by a lookup. */
export async function savePerson(p: Person, source: string, again = false): Promise<string | null> {
  const key = linkedinKey(p.linkedinUrl), now = new Date().toISOString()
  if (!p.firstName && !p.email && !key) return null
  const companyId = p.company ? await saveCompany(p.company, source, now) : null
  const name = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()
  const names = clean({ first_name: p.firstName, last_name: p.lastName, full_name: name, name_key: nameKey(name) })
  const fields = clean({ job_title: p.jobTitle, seniority: p.seniority, country: p.country, city: p.city, company_id: companyId, linkedin_key: key, linkedin_url: key ? linkedinUrl(key) : null, apollo_person_id: p.apolloId, hubspot_id: p.hubspotId, enriched_at: p.detailsAt })
  const row = await whichContact(p, key)
  // A new employer replaces the whole job: the old title does not carry over.
  const moved = !!row?.company_id && !!companyId && companyId !== row.company_id && !p.company?.sameEmployer
  if (moved) { fields.job_title = p.jobTitle ?? null; fields.seniority = p.seniority ?? null }
  Object.assign(fields, extraNow(row?.extra, extraOf(p.kept), moved ? [...JOB_EXTRA, ...Object.keys(row?.extra ?? {}).filter(k => k.startsWith('my_'))] : []))
  const w = row
    ? await supabaseAdmin.from('ld_contacts').update({ ...fields, ...(row.first_name && row.last_name ? {} : names), last_used_at: now, updated_at: now }).eq('id', row.id).select('id').single()
    : await supabaseAdmin.from('ld_contacts').insert({ ...names, ...fields, source }).select('id').single()
  if (clash(w.error) && !again) return savePerson(p, source, true)   // two lookups of one person at the same moment
  const id = ok(w)!.id as string

  if (moved) ok(await supabaseAdmin.from('ld_emails').update({ former: true }).eq('contact_id', id))
  // A check that did not finish never replaces an earlier answer.
  if (p.email) ok(await supabaseAdmin.from('ld_emails').upsert({ contact_id: id, email: p.email.address, status: p.email.status, source: p.email.source, checked_at: p.email.checkedAt, former: !!p.email.former }, { onConflict: 'contact_id,email', ignoreDuplicates: p.email.status === 'unknown' }))
  if (p.badEmails?.length) ok(await supabaseAdmin.from('ld_emails').update({ status: 'invalid', checked_at: now }).eq('contact_id', id).in('email', p.badEmails))
  for (const ph of p.phones) ok(await supabaseAdmin.from('ld_phones').upsert({ contact_id: id, phone: ph.phone, kind: ph.kind, do_not_call: ph.doNotCall, source: ph.source, checked_at: now }, { onConflict: 'contact_id,phone', ignoreDuplicates: true }))
  return id
}
