// The one enrichment engine (PRD 4.1), used by Lookup and by background jobs. It takes its storage and providers as arguments,
// so the order of work and the money rules can be tested without a database or a paid call.
import { paidCall, paidLater, InProgress, NotCharged, OutOfCredits, Uncertain, Waiting, type LedgerMeta, type LedgerStore, type Paid } from './ledger'
import { linkedinKey, linkedinUrl, isSalesNavigator, isBrokenLinkedin, sameCompany, nameKey, domainOf, emailOf } from './normalize'
import { namesFit } from './import-rules'
import { mvSettles, verdict, type EmailStatus, type MvResult, type ZbResult } from './email-rules'
import type { FoundPerson, FoundPhone, PersonQuery, Providers } from './providers'

export interface Person {
  id?: string | null
  firstName?: string | null; lastName?: string | null; jobTitle?: string | null; seniority?: string | null; country?: string | null; city?: string | null
  linkedinUrl?: string | null; apolloId?: string | null; hubspotId?: string | null
  company?: FoundPerson['company']
  email?: { address: string; status: EmailStatus; source: string; checkedAt: string } | null
  phones: (FoundPhone & { source: string })[]
}
export interface HubSpotHit { hubspotId: string; person: FoundPerson; phones: string[]; doNotContact: string | null }
export interface EngineDeps {
  providers: Providers
  ledger: LedgerStore
  hubspot: (q: PersonQuery) => Promise<HubSpotHit | null>
  /** What we already hold. Details verified in the last 90 days are reused. */
  records: (q: PersonQuery) => Promise<Person | null>
  now?: () => number
  /** Pauses while waiting for Apollo's phone answer. After the last one the answer is collected later. */
  phoneWaits?: number[]
}
export interface EnrichInput { linkedinUrl?: string; firstName?: string; lastName?: string; company?: string; domain?: string }
export interface EnrichOptions { wantsPhone?: boolean; staffId?: string | null; eventId?: string | null; jobId?: string | null }
export type Outcome = 'found' | 'partly_found' | 'not_found'
export interface EnrichResult { outcome: Outcome; person: Person; credits: number; fromRecords: boolean; notes: string[]; blocked?: string | null; phonePending?: boolean }

export function outcomeOf(p: Person, wantsPhone = false): Outcome {
  const usable = p.email && (p.email.status === 'good' || p.email.status === 'risky')
  const core = !!(p.firstName && p.lastName && p.jobTitle && p.company?.name && usable)
  if (wantsPhone) return p.phones.length ? (core ? 'found' : 'partly_found') : (core || usable ? 'partly_found' : 'not_found')
  if (core) return 'found'
  return usable || p.jobTitle || p.company?.name ? 'partly_found' : 'not_found'
}

export function queryFrom(input: EnrichInput): { query: PersonQuery; key: string } | { error: string } {
  if (input.linkedinUrl?.trim()) {
    if (isSalesNavigator(input.linkedinUrl)) return { error: 'That is a Sales Navigator link. Paste the normal profile link (linkedin.com/in/…).' }
    if (isBrokenLinkedin(input.linkedinUrl)) return { error: 'This LinkedIn link has lost its capital letters, so it no longer opens. Copy the link again from the profile.' }
    const k = linkedinKey(input.linkedinUrl)
    if (!k) return { error: 'That is not a LinkedIn profile link (linkedin.com/in/…).' }
    return { query: { linkedinUrl: linkedinUrl(k) }, key: `li:${k}` }
  }
  const first = input.firstName?.trim(), last = input.lastName?.trim(), company = input.company?.trim(), domain = domainOf(input.domain)
  if (!first || !last || !(company || domain)) return { error: 'Give a LinkedIn link, or first name, last name and company.' }
  return { query: { firstName: first, lastName: last, company: company || null, domain }, key: `nm:${nameKey(`${first} ${last}`)}|${domain ?? nameKey(company)}` }
}

/** Fill only what is empty: an earlier, better source is never overwritten by a later one. */
function fill(p: Person, f: FoundPerson | null) {
  if (!f) return
  p.firstName ||= f.firstName; p.lastName ||= f.lastName; p.jobTitle ||= f.jobTitle; p.seniority ||= f.seniority; p.country ||= f.country; p.city ||= f.city
  p.apolloId ||= f.apolloId
  p.linkedinUrl ||= f.linkedinUrl && linkedinKey(f.linkedinUrl) ? linkedinUrl(linkedinKey(f.linkedinUrl)!) : p.linkedinUrl
  if (f.company) p.company = { ...f.company, ...Object.fromEntries(Object.entries(p.company ?? {}).filter(([, v]) => v)) }
}

export async function enrich(input: EnrichInput, opts: EnrichOptions, deps: EngineDeps): Promise<EnrichResult | { error: string }> {
  const parsed = queryFrom(input)
  if ('error' in parsed) return parsed
  const { query, key } = parsed
  const now = deps.now ?? Date.now
  const notes: string[] = []
  let credits = 0

  let phonePending = false
  type Ask<T> = (meta: LedgerMeta) => Promise<{ value: T; credits: number }>
  const buy = <T,>(provider: string, operation: string, subject: string, run: () => Promise<Paid<T>>, reusable?: (v: T) => boolean) =>
    ask<T>(provider, operation, subject, meta => paidCall(deps.ledger, meta, run, { reusable, now: now() }))
  async function ask<T>(provider: string, operation: string, subject: string, call: Ask<T>): Promise<T | null> {
    const meta: LedgerMeta = { provider, operation, callKey: `${provider}:${operation}:${subject}`, staffId: opts.staffId, eventId: opts.eventId, jobId: opts.jobId, contactId: person.id }
    try {
      const r = await call(meta)
      credits += r.credits
      return r.value
    } catch (e) {
      if (e instanceof Waiting) { phonePending = true; notes.push('Apollo is still looking for the phone number. It is added when it arrives.'); return null }
      if (e instanceof OutOfCredits && provider === 'lusha' && operation === 'phone') { notes.push('Lusha is out of credits, so the phone was looked for in Apollo.'); return null }
      // A background job must stop and retry or pause; a lookup says what happened and carries on with what it has.
      if (opts.jobId && !(e instanceof Uncertain)) throw e
      if (e instanceof NotCharged || e instanceof Uncertain || e instanceof InProgress) notes.push(e.message)
      else notes.push(`${provider} did not answer. It may have charged, so it is not asked again automatically.`)
      return null
    }
  }

  const held = await deps.records(query)
  const person: Person = held ? { ...held, phones: [...held.phones] } : { linkedinUrl: query.linkedinUrl, firstName: query.firstName, lastName: query.lastName, company: query.company ? { name: query.company, domain: query.domain } : null, phones: [] }
  const fresh = (iso?: string) => !!iso && now() - Date.parse(iso) < 90 * 864e5
  const emailOk = () => !!person.email && (person.email.status === 'good' || person.email.status === 'risky') && fresh(person.email.checkedAt)
  const complete = () => !!(person.firstName && person.lastName && person.jobTitle && person.company?.name && emailOk())
  const phoneDone = () => !opts.wantsPhone || person.phones.length > 0

  if (complete() && phoneDone()) return { outcome: outcomeOf(person, opts.wantsPhone), person, credits: 0, fromRecords: true, notes }

  // HubSpot (free). Someone who unsubscribed, bounced or is do-not-contact is not enriched.
  let hub: HubSpotHit | null = null
  try { hub = await deps.hubspot({ ...query, email: person.email?.address }) }
  catch { notes.push('HubSpot could not be checked.') }
  if (hub?.doNotContact) return { outcome: 'not_found', person: { phones: [] }, credits: 0, fromRecords: false, notes, blocked: hub.doNotContact }
  if (hub) {
    person.hubspotId = hub.hubspotId
    fill(person, hub.person)
    for (const phone of hub.phones) if (!person.phones.some(p => p.phone === phone)) person.phones.push({ phone, kind: 'unknown', doNotCall: false, source: 'hubspot' })
  }

  async function tryEmail(address: string, source: string) {
    const e = emailOf(address)
    if (!e) return
    const mv = await buy<MvResult>('millionverifier', 'verify', e, () => deps.providers.millionVerifier(e), v => v.result !== 'unknown')
    const zb = mv && !mvSettles(mv) ? await buy<ZbResult>('zerobounce', 'verify', e, () => deps.providers.zeroBounce(e), v => v.status !== 'unknown') : null
    const status = verdict(mv, zb)
    if (status === 'invalid') { notes.push(`An address from ${source} will bounce, so it was not used.`); return }
    // good beats risky beats unknown
    const rank = { good: 3, risky: 2, unknown: 1, invalid: 0 }
    if (!person.email || !fresh(person.email.checkedAt) || rank[status] > rank[person.email.status]) person.email = { address: e, status, source, checkedAt: new Date(now()).toISOString() }
  }

  if (!emailOk()) for (const e of hub?.person.emails ?? []) await tryEmail(e, 'hubspot')

  const q = (): PersonQuery => ({ ...query, linkedinUrl: query.linkedinUrl ?? person.linkedinUrl, firstName: query.firstName ?? person.firstName, lastName: query.lastName ?? person.lastName, company: query.company ?? person.company?.name, domain: query.domain ?? person.company?.domain })

  // Asked by name: a provider may return a namesake at another company, whose address is real but belongs to someone else.
  function theSamePerson(f: FoundPerson | null, provider: string): FoundPerson | null {
    if (!f || query.linkedinUrl) return f
    const at = { name: f.company?.name, domain: f.company?.domain ?? domainOf(f.emails[0]?.split('@')[1]) }
    if (namesFit(`${query.firstName} ${query.lastName}`, `${f.firstName ?? ''} ${f.lastName ?? ''}`) && sameCompany({ name: query.company, domain: query.domain }, at)) return f
    notes.push(`${provider} found someone at ${at.name ?? at.domain ?? 'another company'}, not ${query.company ?? query.domain}, so it was not used. A LinkedIn link would settle it.`)
    return null
  }

  if (!complete() || (opts.wantsPhone && !person.phones.length && !q().linkedinUrl)) {
    const a = theSamePerson(await buy<FoundPerson | null>('apollo', 'email', key, () => deps.providers.apolloMatch(q())), 'Apollo')
    if (a?.matchConfidence === 'low') notes.push('Apollo says this is a low-confidence match. Check it is the right person.')
    fill(person, a)
    if (opts.wantsPhone && !person.phones.length) person.phones.push(...(a?.phones ?? []).map(p => ({ ...p, source: 'apollo' })))   // already ours in Apollo, so free
    if (!emailOk()) for (const e of a?.emails ?? []) await tryEmail(e, 'apollo')
  }
  if (!emailOk()) {
    const l = theSamePerson(await buy<FoundPerson | null>('lusha', 'email', key, () => deps.providers.lushaEmail(q())), 'Lusha')
    fill(person, l)
    for (const e of l?.emails ?? []) { if (emailOk()) break; await tryEmail(e, 'lusha') }
  }

  if (opts.wantsPhone && !person.phones.length) {
    // By name alone the phone could be a namesake's, so the person must first be pinned down by a LinkedIn link.
    if (!q().linkedinUrl) notes.push('No phone was looked for: without a LinkedIn link it could belong to someone else.')
    else for (const source of ['lusha', 'apollo'] as const) {
      const found = source === 'lusha'
        ? await buy<FoundPhone[]>('lusha', 'phone', key, () => deps.providers.lushaPhone(q()))
        : await ask<FoundPhone[]>('apollo', 'phone', key, meta => paidLater(deps.ledger, meta, () => deps.providers.apolloPhoneStart(q()), deps.providers.apolloPhoneResult, opts.jobId ? [] : deps.phoneWaits ?? [3000, 5000, 8000, 10_000], { now: now() }))
      if (found?.length) { person.phones.push(...found.map(p => ({ ...p, source }))); break }
    }
  }

  return { outcome: outcomeOf(person, opts.wantsPhone), person, credits, fromRecords: false, notes, phonePending }
}
