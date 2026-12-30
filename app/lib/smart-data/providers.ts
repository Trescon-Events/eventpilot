// Provider adapters (PRD 4.5). Each sits behind the Providers interface so one can be replaced after the accuracy test.
// Apollo, Lusha and ZeroBounce were checked against the live accounts on 29 December 2026; MillionVerifier has not been yet (no key).
// Apollo charges 1 credit for every match, repeats included, and does not report it; a phone found adds the 5 it does report.
// Lusha reports its charge. It holds 1 credit for a search that finds nobody and gives it back later.
// A figure the provider did not return is marked as an estimate.
import { NotCharged, OutOfCredits, RateLimited, type Paid } from './ledger'
import { emailOf, domainOf, phoneOf } from './normalize'
import type { MvResult, ZbResult } from './email-rules'

export interface PersonQuery { /** from an Apollo search, which does not show the last name or the link */ apolloId?: string | null; linkedinUrl?: string | null; firstName?: string | null; lastName?: string | null; fullName?: string | null; company?: string | null; domain?: string | null; email?: string | null }
export interface FoundPerson {
  firstName?: string | null; lastName?: string | null; jobTitle?: string | null; seniority?: string | null; country?: string | null; city?: string | null
  linkedinUrl?: string | null; apolloId?: string | null; matchConfidence?: string | null
  company?: { /** our own record's id, when it came from our records */ id?: string | null; name?: string | null; domain?: string | null; website?: string | null; industry?: string | null; country?: string | null; size?: string | null; /** the website finder or DRT confirmed the website */ siteConfirmed?: boolean; /** saved onto another record of the same employer, so this is no job change */ sameEmployer?: boolean } | null
  emails: string[]
  /** Numbers Trescon already holds in the provider's account. They cost nothing. */
  phones?: FoundPhone[]
}
export interface FoundPhone { phone: string; kind: string; doNotCall: boolean }

export interface Providers {
  apolloMatch(q: PersonQuery): Promise<Paid<FoundPerson | null>>
  /** Apollo finds phones in the background: ask once, then collect with the request number. */
  apolloPhoneStart(q: PersonQuery): Promise<{ done: Paid<FoundPhone[]> } | { ref: string }>
  apolloPhoneResult(ref: string): Promise<Paid<FoundPhone[]> | null>
  lushaEmail(q: PersonQuery): Promise<Paid<FoundPerson | null>>
  lushaPhone(q: PersonQuery): Promise<Paid<FoundPhone[]>>
  millionVerifier(email: string): Promise<Paid<MvResult>>
  zeroBounce(email: string): Promise<Paid<ZbResult>>
  /** Companies by name, with their website. Charged 1 credit when checked on 29 December. */
  apolloCompany(name: string): Promise<Paid<{ name: string; website: string }[]>>
}

type Fetch = typeof fetch
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export function liveProviders(env: Record<string, string | undefined> = process.env, f: Fetch = fetch): Providers {
  const key = (name: string, provider: string) => {
    const k = env[name]
    if (!k) throw new NotCharged(`${provider} is not set up (${name} is missing)`)
    return k
  }
  async function json(provider: string, url: string, init?: RequestInit): Promise<Json> {
    const res = await f(url, { ...init, signal: AbortSignal.timeout(30_000) })
    if (res.status === 429) throw new RateLimited(provider)
    if (res.status === 402) throw new OutOfCredits(provider)
    if (res.status >= 400 && res.status < 500) throw new NotCharged(`${provider} refused the request (${res.status})`)
    if (!res.ok) throw new Error(`${provider} failed (${res.status})`)   // may or may not have charged
    return res.json()
  }

  const apolloParams = (q: PersonQuery) => {
    const p = new URLSearchParams()
    if (q.apolloId) { p.set('id', q.apolloId); return p }
    if (q.linkedinUrl) p.set('linkedin_url', q.linkedinUrl)
    if (q.firstName) p.set('first_name', q.firstName)
    if (q.lastName) p.set('last_name', q.lastName)
    if (q.fullName && !q.firstName) p.set('name', q.fullName)
    if (q.company) p.set('organization_name', q.company)
    if (q.domain) p.set('domain', q.domain)
    if (q.email) p.set('email', q.email)
    return p
  }
  const apolloPost = (p: URLSearchParams) => json('Apollo', `https://api.apollo.io/api/v1/people/match?${p}`, { method: 'POST', headers: { 'x-api-key': key('APOLLO_API_KEY', 'Apollo'), 'Content-Type': 'application/json' } })

  const lusha = async (q: PersonQuery, reveal: 'emails' | 'phones') => {
    const contact: Json = { clientReferenceId: '1' }
    if (q.linkedinUrl) contact.linkedinUrl = q.linkedinUrl
    else if (q.email) contact.email = q.email
    else { contact.firstName = q.firstName; contact.lastName = q.lastName; if (q.domain) contact.companyDomain = q.domain; else contact.companyName = q.company }
    const body = await json('Lusha', 'https://api.lusha.com/v3/contacts/search-and-enrich', { method: 'POST', headers: { api_key: key('LUSHA_API_KEY', 'Lusha'), 'Content-Type': 'application/json' }, body: JSON.stringify({ contacts: [contact], reveal: [reveal] }) })
    if (body.status === 'OUT_OF_CREDITS') throw new OutOfCredits('Lusha')
    const r = body.results?.[0]
    return { r: r && !r.error ? (r as Json) : null, credits: Number(body.billing?.creditsCharged ?? 0) }
  }

  const apolloPhones = (nums: Json[] | undefined): FoundPhone[] => (nums ?? []).map(n => ({ phone: phoneOf(n.sanitized_number ?? n.raw_number) ?? '', kind: String(n.type_cd ?? n.type ?? 'unknown'), doNotCall: (n.dnc_status_cd ?? n.dnc_status) === 'found' })).filter(n => n.phone)

  return {
    async apolloMatch(q) {
      const p = (await apolloPost(apolloParams(q))).person as Json | undefined
      if (!p) return { value: null, credits: 0 }
      const o = (p.organization ?? {}) as Json
      const email = emailOf(p.email)
      return {
        credits: 1, estimated: true,
        value: {
          firstName: p.first_name, lastName: p.last_name, jobTitle: p.title, seniority: p.seniority, country: p.country, city: p.city, linkedinUrl: p.linkedin_url, apolloId: p.id, matchConfidence: p.match_confidence,
          company: o.name ? { name: o.name, domain: domainOf(o.primary_domain ?? o.website_url), website: o.website_url, industry: o.industry, country: o.country, size: o.estimated_num_employees ? String(o.estimated_num_employees) : null } : null,
          emails: email && !email.startsWith('email_not_unlocked') ? [email] : [],
          phones: apolloPhones(((p.contact?.phone_numbers ?? []) as Json[]).filter(n => (n.status_cd ?? n.status) === 'valid_number')),
        },
      }
    },
    async apolloCompany(name) {
      const b = await json('Apollo', 'https://api.apollo.io/api/v1/mixed_companies/search', { method: 'POST', headers: { 'x-api-key': key('APOLLO_API_KEY', 'Apollo'), 'Content-Type': 'application/json' }, body: JSON.stringify({ q_organization_name: name, per_page: 5, page: 1 }) })
      const all = [...(b.accounts ?? []), ...(b.organizations ?? [])] as Json[]
      return { credits: 1, estimated: true, value: all.map(o => ({ name: String(o.name ?? ''), website: domainOf(o.primary_domain ?? o.website_url ?? o.domain) ?? '' })).filter(o => o.website) }
    },
    async apolloPhoneStart(q) {
      const p = apolloParams(q)
      p.set('reveal_phone_number', 'true'); p.set('poll_only', 'true')
      const first = await apolloPost(p)
      const ref = first.request_id_str ?? first.request_id
      if (first.phone_enrichment?.status !== 'pending' || !ref) return { done: { value: [], credits: first.person ? 1 : 0, estimated: true } }
      return { ref: String(ref) }
    },
    async apolloPhoneResult(ref) {
      const res = await f(`https://api.apollo.io/api/v1/webhook_result/${encodeURIComponent(ref)}`, { headers: { 'x-api-key': key('APOLLO_API_KEY', 'Apollo') }, signal: AbortSignal.timeout(30_000) })
      if (res.status === 404 || res.status === 429) return null   // 404 here means "still processing"
      if (!res.ok) throw new Error(`Apollo failed (${res.status})`)
      const body = ((await res.json()) as Json).webhook_result as Json | undefined
      if (!body) return null
      if (/out of mobile number credits/i.test(String(body.failure_reason ?? ''))) throw new OutOfCredits('Apollo')
      const phones = apolloPhones(body.people?.[0]?.phone_numbers), reported = typeof body.credits_consumed === 'number'
      return { value: phones, credits: 1 + (reported ? body.credits_consumed : phones.length ? 5 : 0), estimated: !reported }
    },
    async lushaEmail(q) {
      const { r, credits } = await lusha(q, 'emails')
      if (!r) return { value: null, credits }
      const emails = ((r.emails ?? []) as Json[]).filter(e => e.type !== 'private').map(e => emailOf(e.email ?? e.address)).filter((e): e is string => !!e)
      return {
        credits,
        value: { firstName: r.firstName, lastName: r.lastName, jobTitle: r.jobTitle?.title, linkedinUrl: r.socialLinks?.linkedin, country: r.location?.country, city: r.location?.city, emails, company: r.company?.name ? { name: r.company.name, domain: domainOf(r.company.domain), industry: typeof r.company.industry === 'string' ? r.company.industry : null } : null },
      }
    },
    async lushaPhone(q) {
      const { r, credits } = await lusha(q, 'phones')
      const phones = ((r?.phones ?? []) as Json[]).map(p => ({ phone: phoneOf(p.number) ?? '', kind: String(p.type ?? 'unknown'), doNotCall: !!p.doNotCall })).filter(p => p.phone)
      return { value: phones, credits }
    },
    async millionVerifier(email) {
      const b = await json('MillionVerifier', `https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(key('MILLION_VERIFIER_API_KEY', 'MillionVerifier'))}&email=${encodeURIComponent(email)}`)
      if (b.error && /credit/i.test(String(b.error))) throw new OutOfCredits('MillionVerifier')
      return { value: { result: String(b.result ?? 'unknown'), quality: String(b.quality ?? '') }, credits: b.result && b.result !== 'unknown' ? 1 : 0, estimated: true }
    },
    async zeroBounce(email) {
      const b = await json('ZeroBounce', `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(key('ZEROBOUNCE_API_KEY', 'ZeroBounce'))}&email=${encodeURIComponent(email)}`)
      if (b.error) throw /credit/i.test(String(b.error)) ? new OutOfCredits('ZeroBounce') : new NotCharged(`ZeroBounce: ${b.error}`)
      return { value: { status: String(b.status ?? 'unknown'), sub: String(b.sub_status ?? '') }, credits: b.status && b.status !== 'unknown' ? 1 : 0, estimated: true }
    },
  }
}
