// The database and HubSpot behind the engine. Server only.
import { supabaseAdmin } from '@/app/lib/supabase'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import type { LedgerStore } from './ledger'
import type { EngineDeps, HubSpotHit, Person } from './engine'
import { liveProviders, type PersonQuery } from './providers'
import { linkedinKey, linkedinUrl, nameKey, emailOf, domainOf, phoneOf } from './normalize'

const ok = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }

export const ledgerStore: LedgerStore = {
  async live(callKey) {
    const d = ok(await supabaseAdmin.from('ld_credit_log').select('id, status, response, created_at, provider_ref').eq('call_key', callKey).neq('status', 'failed').eq('superseded', false).maybeSingle())
    return d ? { id: d.id, status: d.status, response: d.response, createdAt: d.created_at, ref: d.provider_ref } : null
  },
  async begin(m) {
    const { data, error } = await supabaseAdmin.from('ld_credit_log').insert({ provider: m.provider, operation: m.operation, call_key: m.callKey, staff_id: m.staffId ?? null, event_id: m.eventId ?? null, contact_id: m.contactId ?? null, job_id: m.jobId ?? null }).select('id').single()
    if (error?.code === '23505') return null
    if (error) throw new Error(error.message)
    return data.id
  },
  async finish(id, p) { ok(await supabaseAdmin.from('ld_credit_log').update({ status: p.status, credits: p.credits ?? 0, estimated: p.estimated ?? false, response: p.response ?? null, error: p.error ?? null, finished_at: new Date().toISOString() }).eq('id', id)) },
  async setRef(id, ref) { ok(await supabaseAdmin.from('ld_credit_log').update({ provider_ref: ref }).eq('id', id)) },
  async supersede(id) { ok(await supabaseAdmin.from('ld_credit_log').update({ superseded: true }).eq('id', id)) },
}

const COMPANY = 'id, name, domain, website, country, industry, size_range'
const CONTACT = `id, first_name, last_name, job_title, seniority, country, city, linkedin_url, apollo_person_id, hubspot_id, company:ld_companies(${COMPANY}), emails:ld_emails(email, status, source, checked_at), phones:ld_phones(phone, kind, do_not_call, source)`

/* By LinkedIn link, then name with company domain (PRD 9.1: a name match is only used for display, never merged). */
async function findContactRow(q: PersonQuery) {
  const key = linkedinKey(q.linkedinUrl)
  if (key) return ok(await supabaseAdmin.from('ld_contacts').select(CONTACT).eq('linkedin_key', key).maybeSingle())
  if (!q.firstName || !q.lastName || !q.domain) return null
  const rows = ok(await supabaseAdmin.from('ld_contacts').select(`${CONTACT}, c:ld_companies!inner(domain)`).eq('name_key', nameKey(`${q.firstName} ${q.lastName}`)).eq('c.domain', q.domain).limit(2))
  return rows?.length === 1 ? rows[0] : null
}

async function records(q: PersonQuery): Promise<Person | null> {
  const r = await findContactRow(q) as any // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!r) return null
  const rank: Record<string, number> = { good: 3, risky: 2, unknown: 1 }
  const emails = (r.emails ?? []).filter((e: { status: string }) => e.status !== 'invalid').sort((a: { status: string; checked_at: string | null }, b: { status: string; checked_at: string | null }) => rank[b.status] - rank[a.status] || String(b.checked_at).localeCompare(String(a.checked_at)))
  const e = emails[0]
  return {
    id: r.id, firstName: r.first_name, lastName: r.last_name, jobTitle: r.job_title, seniority: r.seniority, country: r.country, city: r.city, linkedinUrl: r.linkedin_url, apolloId: r.apollo_person_id, hubspotId: r.hubspot_id,
    company: r.company ? { name: r.company.name, domain: r.company.domain, website: r.company.website, country: r.company.country, industry: r.company.industry, size: r.company.size_range } : null,
    email: e ? { address: e.email, status: e.status, source: e.source, checkedAt: e.checked_at ?? '1970-01-01T00:00:00Z' } : null,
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
  const res = await fetch('https://api.hubapi.com/crm/v3/objects/contacts/search', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ limit: 1, filterGroups, properties: ['email', 'firstname', 'lastname', 'jobtitle', 'company', 'country', 'city', 'website', 'linkedin', 'phone', 'mobilephone', 'hs_email_optout', 'hs_email_bounce', 'hs_email_hard_bounce_reason_enum'] }),
  })
  if (!res.ok) throw new Error(`HubSpot search failed (${res.status})`)
  const hit = (await res.json()).results?.[0]
  if (!hit) return null
  const p = hit.properties as Record<string, string | null>
  const doNotContact = p.hs_email_optout === 'true' ? 'This person has unsubscribed (HubSpot).' : p.hs_email_hard_bounce_reason_enum || Number(p.hs_email_bounce) > 0 ? 'Email to this person has bounced (HubSpot).' : null
  const domain = domainOf(p.website)
  return {
    hubspotId: hit.id, doNotContact, phones: [p.mobilephone, p.phone].map(phoneOf).filter((x): x is string => !!x),
    person: { firstName: p.firstname, lastName: p.lastname, jobTitle: p.jobtitle, country: p.country, city: p.city, linkedinUrl: p.linkedin, emails: emailOf(p.email) ? [emailOf(p.email)!] : [], company: p.company ? { name: p.company, domain, website: p.website } : null },
  }
}

export const engineDeps = (): EngineDeps => ({ providers: liveProviders(), ledger: ledgerStore, records, hubspot })

/** Keep what was found. Empty values never replace held ones. Returns the contact id. */
export async function savePerson(p: Person, source: string): Promise<string | null> {
  const key = linkedinKey(p.linkedinUrl)
  if (!p.firstName && !p.email) return null
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''))
  const now = new Date().toISOString()

  let companyId: string | null = null
  if (p.company?.name) {
    const domain = domainOf(p.company.domain ?? p.company.website)
    const existing = domain
      ? ok(await supabaseAdmin.from('ld_companies').select('id').eq('domain', domain).maybeSingle())
      : ok(await supabaseAdmin.from('ld_companies').select('id').eq('name_key', nameKey(p.company.name)).is('domain', null).limit(1).maybeSingle())
    const patch = clean({ website: p.company.website, country: p.company.country, industry: p.company.industry, size_range: p.company.size, domain })
    if (existing) { companyId = existing.id; ok(await supabaseAdmin.from('ld_companies').update({ ...patch, last_used_at: now, updated_at: now }).eq('id', existing.id)) }
    else companyId = ok(await supabaseAdmin.from('ld_companies').insert({ ...patch, name: p.company.name, name_key: nameKey(p.company.name), source, enriched_at: now }).select('id').single())!.id
  }

  const fields = clean({ first_name: p.firstName, last_name: p.lastName, full_name: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim(), name_key: nameKey(`${p.firstName ?? ''} ${p.lastName ?? ''}`), job_title: p.jobTitle, seniority: p.seniority, country: p.country, city: p.city, company_id: companyId, linkedin_key: key, linkedin_url: key ? linkedinUrl(key) : null, apollo_person_id: p.apolloId, hubspot_id: p.hubspotId })
  let id = p.id ?? null
  if (!id && key) id = ok(await supabaseAdmin.from('ld_contacts').select('id').eq('linkedin_key', key).maybeSingle())?.id ?? null
  if (!id && p.email) id = ok(await supabaseAdmin.from('ld_emails').select('contact_id').eq('email', p.email.address).limit(1).maybeSingle())?.contact_id ?? null
  if (id) ok(await supabaseAdmin.from('ld_contacts').update({ ...fields, last_used_at: now, updated_at: now }).eq('id', id))
  else id = ok(await supabaseAdmin.from('ld_contacts').insert({ ...fields, source, enriched_at: now }).select('id').single())!.id

  if (p.email) ok(await supabaseAdmin.from('ld_emails').upsert({ contact_id: id, email: p.email.address, status: p.email.status, source: p.email.source, checked_at: p.email.checkedAt }, { onConflict: 'contact_id,email' }))
  for (const ph of p.phones) ok(await supabaseAdmin.from('ld_phones').upsert({ contact_id: id, phone: ph.phone, kind: ph.kind, do_not_call: ph.doNotCall, source: ph.source, checked_at: now }, { onConflict: 'contact_id,phone', ignoreDuplicates: true }))
  return id
}
