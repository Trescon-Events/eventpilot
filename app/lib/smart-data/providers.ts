// Provider adapters (PRD 4.5). Each sits behind the Providers interface so one can be replaced after the accuracy test.
// NOT YET RUN AGAINST THE LIVE ACCOUNTS: the response shapes come from the providers' documentation and the old Smart Data code.
// Apollo does not report credits on a match, so its figures are estimates (1 for a match, 8 for a phone) until checked against the account.
import { NotCharged, OutOfCredits, RateLimited, type Paid } from './ledger'
import { emailOf, domainOf } from './normalize'
import type { MvResult, ZbResult } from './email-rules'

export interface PersonQuery { linkedinUrl?: string | null; firstName?: string | null; lastName?: string | null; fullName?: string | null; company?: string | null; domain?: string | null; email?: string | null }
export interface FoundPerson {
  firstName?: string | null; lastName?: string | null; jobTitle?: string | null; seniority?: string | null; country?: string | null; city?: string | null
  linkedinUrl?: string | null; apolloId?: string | null; matchConfidence?: string | null
  company?: { name?: string | null; domain?: string | null; website?: string | null; industry?: string | null; country?: string | null; size?: string | null } | null
  emails: string[]
}
export interface FoundPhone { phone: string; kind: string; doNotCall: boolean }

export interface Providers {
  apolloMatch(q: PersonQuery): Promise<Paid<FoundPerson | null>>
  apolloPhone(q: PersonQuery): Promise<Paid<FoundPhone[]>>
  lushaEmail(q: PersonQuery): Promise<Paid<FoundPerson | null>>
  lushaPhone(q: PersonQuery): Promise<Paid<FoundPhone[]>>
  millionVerifier(email: string): Promise<Paid<MvResult>>
  zeroBounce(email: string): Promise<Paid<ZbResult>>
}

type Fetch = typeof fetch
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export function liveProviders(env: Record<string, string | undefined> = process.env, f: Fetch = fetch, sleep = (ms: number) => new Promise(r => setTimeout(r, ms))): Providers {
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
        },
      }
    },
    async apolloPhone(q) {
      const p = apolloParams(q)
      p.set('reveal_phone_number', 'true'); p.set('poll_only', 'true')
      const first = await apolloPost(p)
      const pick = (nums: Json[] | undefined): FoundPhone[] => (nums ?? []).map(n => ({ phone: String(n.sanitized_number ?? n.raw_number ?? ''), kind: String(n.type_cd ?? n.type ?? 'unknown'), doNotCall: false })).filter(n => n.phone)
      if (first.phone_enrichment?.status !== 'pending') return { value: [], credits: 0 }
      const id = String(first.request_id_str ?? first.request_id)
      for (let i = 0; i < 20; i++) {
        await sleep(i < 4 ? 3000 : 6000)
        const res = await f(`https://api.apollo.io/api/v1/webhook_result/${encodeURIComponent(id)}`, { headers: { 'x-api-key': key('APOLLO_API_KEY', 'Apollo') }, signal: AbortSignal.timeout(30_000) })
        if (!res.ok) continue   // not ready yet
        const body = (await res.json()) as Json
        const person = body.people?.[0] ?? body.person ?? body.payload?.people?.[0]
        if (!person) continue
        const phones = pick(person.phone_numbers)
        return { value: phones, credits: phones.length ? 8 : 0, estimated: true }
      }
      throw new Error('Apollo did not return the phone in time')   // the request was accepted, so it may be charged
    },
    async lushaEmail(q) {
      const { r, credits } = await lusha(q, 'emails')
      if (!r) return { value: null, credits }
      const emails = ((r.emails ?? []) as Json[]).filter(e => e.type !== 'private').map(e => emailOf(e.email ?? e.address)).filter((e): e is string => !!e)
      return {
        credits,
        value: { firstName: r.firstName, lastName: r.lastName, jobTitle: r.jobTitle?.title, country: r.location?.country, city: r.location?.city, emails, company: r.company?.name ? { name: r.company.name, domain: domainOf(r.company.domain), industry: typeof r.company.industry === 'string' ? r.company.industry : null } : null },
      }
    },
    async lushaPhone(q) {
      const { r, credits } = await lusha(q, 'phones')
      const phones = ((r?.phones ?? []) as Json[]).map(p => ({ phone: String(p.number ?? ''), kind: String(p.type ?? 'unknown'), doNotCall: !!p.doNotCall })).filter(p => p.phone)
      return { value: phones, credits }
    },
    async millionVerifier(email) {
      const b = await json('MillionVerifier', `https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(key('MILLION_VERIFIER_API_KEY', 'MillionVerifier'))}&email=${encodeURIComponent(email)}`)
      if (b.error && /credit/i.test(String(b.error))) throw new OutOfCredits('MillionVerifier')
      return { value: { result: String(b.result ?? 'unknown'), quality: String(b.quality ?? '') }, credits: b.result && b.result !== 'unknown' ? 1 : 0, estimated: true }
    },
    async zeroBounce(email) {
      const b = await json('ZeroBounce', `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(key('ZEROBOUNCE_API_KEY', 'ZeroBounce'))}&email=${encodeURIComponent(email)}`)
      if (b.error) throw new NotCharged(`ZeroBounce: ${b.error}`)
      return { value: { status: String(b.status ?? 'unknown') }, credits: b.status && b.status !== 'unknown' ? 1 : 0, estimated: true }
    },
  }
}
