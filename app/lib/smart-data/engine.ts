// The one enrichment engine (PRD 4.1), used by Lookup and by background jobs. It takes its storage and providers as arguments,
// so the order of work and the money rules can be tested without a database or a paid call.
import { paidCall, paidLater, InProgress, NotCharged, OutOfCredits, RateLimited, Uncertain, Waiting, type LedgerMeta, type LedgerStore, type Paid } from './ledger'
import { linkedinKey, linkedinUrl, isSalesNavigator, isBrokenLinkedin, isEncodedLinkedin, sameCompany, samePersonName, surelySame, companyKey, nameKey, domainOf, emailOf } from './normalize'
import { mvSettles, verdict, type EmailStatus, type MvResult, type ZbResult } from './email-rules'
import type { FoundPerson, FoundPhone, PersonQuery, Providers } from './providers'
import { FINDER, suggest, type Colleague } from './email-finder'

export interface Person {
  id?: string | null
  firstName?: string | null; lastName?: string | null; jobTitle?: string | null; seniority?: string | null; country?: string | null; city?: string | null
  linkedinUrl?: string | null; apolloId?: string | null; hubspotId?: string | null
  company?: FoundPerson['company']
  /** When the job was last confirmed by a paid source. */
  detailsAt?: string | null
  email?: { address: string; status: EmailStatus; source: string; checkedAt: string | null; /** at an earlier employer */ former?: boolean } | null
  phones: (FoundPhone & { source: string })[]
  /** Held or offered addresses that turned out to bounce, so the record can say so. */
  badEmails?: string[]
}
export interface HubSpotHit { hubspotId: string; person: FoundPerson; phones: string[]; doNotContact: string | null; /** addresses whose most recent marketing email bounced */ bounced?: string[]; /** sub-sectors already on the contact */ l2?: string[] }
export interface EngineDeps {
  providers: Providers
  ledger: LedgerStore
  hubspot: (q: PersonQuery) => Promise<HubSpotHit | null>
  /** What we already hold. Details verified in the last 90 days are reused. */
  records: (q: PersonQuery) => Promise<Person | null>
  /** People we hold at the same company, with their checked addresses. Without it, no address is ever worked out. */
  colleagues?: (company: { id?: string | null; domain?: string | null }) => Promise<Colleague[]>
  /** True when we hold this address for someone with another name. A worked-out address that is a colleague's must never be used. */
  taken?: (email: string, person: Person) => Promise<boolean>
  now?: () => number
  /** Pauses while waiting for Apollo's phone answer. After the last one the answer is collected later. */
  phoneWaits?: number[]
  /** Pauses while someone else is buying the same detail, to share their answer. */
  busyWaits?: number[]
}
export interface EnrichInput { /** from an Apollo search */ apolloId?: string; linkedinUrl?: string; firstName?: string; lastName?: string; company?: string; domain?: string; /** an address that came with the list. It is checked before any is bought. */ email?: string }
export interface EnrichOptions { wantsPhone?: boolean; staffId?: string | null; eventId?: string | null; jobId?: string | null; requestId?: string | null }
export type Outcome = 'found' | 'partly_found' | 'not_found'
export interface EnrichResult { outcome: Outcome; person: Person; credits: number; fromRecords: boolean; notes: string[]; blocked?: string | null; phonePending?: boolean; hubspotL2?: string[]; /** the ledger keys of everything asked, so the log can be tied to the saved contact */ asked?: string[] }

export function outcomeOf(p: Person, wantsPhone = false): Outcome {
  const usable = p.email && (p.email.status === 'good' || p.email.status === 'risky')
  const core = !!(p.firstName && p.lastName && p.jobTitle && p.company?.name && usable)
  if (wantsPhone) return p.phones.length ? (core ? 'found' : 'partly_found') : (core || usable ? 'partly_found' : 'not_found')
  if (core) return 'found'
  return usable || p.jobTitle || p.company?.name ? 'partly_found' : 'not_found'
}

export function queryFrom(input: EnrichInput): { query: PersonQuery; key: string } | { error: string } {
  const email = emailOf(input.email)
  if (input.linkedinUrl?.trim()) {
    if (isSalesNavigator(input.linkedinUrl)) return { error: 'That is a Sales Navigator link. Paste the normal profile link (linkedin.com/in/…).' }
    if (isBrokenLinkedin(input.linkedinUrl)) return { error: 'This LinkedIn link has lost its capital letters, so it no longer opens. Copy the link again from the profile.' }
    const k = linkedinKey(input.linkedinUrl)
    if (!k) return { error: 'That is not a LinkedIn profile link (linkedin.com/in/…).' }
    return { query: { linkedinUrl: linkedinUrl(k), ...(email ? { email } : {}) }, key: `li:${k}` }
  }
  if (input.apolloId && /^[0-9a-f]{24}$/.test(input.apolloId)) return { query: { apolloId: input.apolloId }, key: `ap:${input.apolloId}` }
  const first = input.firstName?.trim(), last = input.lastName?.trim(), company = input.company?.trim(), domain = domainOf(input.domain) ?? domainOf(company)
  if (email && (!first || !last || !(company || domain))) return { query: { email }, key: `em:${email}` }
  if (!first || !last || !(company || domain)) return { error: 'Give a LinkedIn link, or first name, last name and company.' }
  return { query: { firstName: first, lastName: last, company: company || null, domain, ...(email ? { email } : {}) }, key: `nm:${nameKey(`${first} ${last}`)}|${domain ?? companyKey(company)}` }
}

const nameOf = (p: { firstName?: string | null; lastName?: string | null }) => `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()
const blanks = <T extends object>(have: T, more: T): T => ({ ...more, ...Object.fromEntries(Object.entries(have).filter(([, v]) => v)) }) as T

/** Fill only what is empty. A job is taken whole: the title and company details of two employers are never mixed. */
function fill(p: Person, f: FoundPerson | null, newestJob = false) {
  if (!f) return
  p.firstName ||= f.firstName; p.lastName ||= f.lastName; p.country ||= f.country; p.city ||= f.city; p.apolloId ||= f.apolloId
  const k = linkedinKey(f.linkedinUrl)
  if (k && (!p.linkedinUrl || (isEncodedLinkedin(p.linkedinUrl) && !isEncodedLinkedin(f.linkedinUrl)))) p.linkedinUrl = linkedinUrl(k)
  const same = !p.company?.name || !f.company?.name || sameCompany(p.company, f.company) || sameCompany(f.company, p.company)
  if (newestJob && f.company?.name) {   // a paid answer about this very person is newer than what was held
    p.jobTitle = f.jobTitle || (same ? p.jobTitle : null); p.seniority = f.seniority || (same ? p.seniority : null)
    p.company = same ? blanks(f.company, p.company ?? {}) : f.company
  } else if (same) {
    p.jobTitle ||= f.jobTitle; p.seniority ||= f.seniority
    if (f.company) p.company = blanks(p.company ?? {}, f.company)
  }
}

export async function enrich(input: EnrichInput, opts: EnrichOptions, deps: EngineDeps): Promise<EnrichResult | { error: string }> {
  const parsed = queryFrom(input)
  if ('error' in parsed) return parsed
  const { query, key } = parsed
  const now = deps.now ?? Date.now
  const notes: string[] = []
  let credits = 0

  const note = (n: string) => { if (!notes.includes(n)) notes.push(n) }

  let phonePending = false, busy = false
  const asked = new Set<string>(), answered = new Set<string>()
  type Got<T> = { value: T; credits: number; at?: string }
  const buy = <T,>(provider: string, operation: string, subject: string, run: () => Promise<Paid<T>>, reusable?: (v: T, ageMs: number) => boolean) =>
    ask<T>(provider, operation, subject, meta => paidCall(deps.ledger, meta, run, { reusable, now: now() }))
  async function ask<T>(provider: string, operation: string, subject: string, call: (meta: LedgerMeta) => Promise<Got<T>>, waits = opts.jobId ? [] : deps.busyWaits ?? [2000, 3000, 5000]): Promise<Got<T> | null> {
    if (busy && operation !== 'verify') return null
    const meta: LedgerMeta = { provider, operation, callKey: `${provider}:${operation}:${subject}`, staffId: opts.staffId, eventId: opts.eventId, jobId: opts.jobId, requestId: opts.requestId, contactId: person.id }
    asked.add(meta.callKey)
    try {
      const r = await call(meta)
      credits += r.credits
      return r
    } catch (e) {
      if (e instanceof InProgress && waits.length) { await new Promise(r => setTimeout(r, waits[0])); return ask(provider, operation, subject, call, waits.slice(1)) }
      if (e instanceof Waiting) { phonePending = true; note('Apollo is still looking for the phone number. It is added when it arrives.'); return null }
      if (e instanceof OutOfCredits && provider === 'lusha' && operation === 'phone') { note('Lusha is out of credits, so the phone was looked for in Apollo.'); return null }
      if (e instanceof NotCharged && !(e instanceof RateLimited) && provider === 'millionverifier') { note(`${e.message}, so ZeroBounce checked the email alone.`); return null }
      // A background job must stop and retry or pause; a lookup says what happened and carries on with what it has.
      if (opts.jobId && !(e instanceof Uncertain)) throw e
      // Someone else is buying this very detail. Asking the next provider would pay for it twice.
      if (e instanceof InProgress && operation !== 'verify') { busy = true; note('This person is being looked up by someone else right now. Try again in a minute.'); return null }
      if (e instanceof NotCharged || e instanceof Uncertain || e instanceof InProgress) note(e.message)
      else note(`${provider} did not answer. It may have charged, so it is not asked again automatically.`)
      return null
    }
  }

  const byName = !query.linkedinUrl
  let held = await deps.records(query)
  const fresh = (iso?: string | null) => !!iso && now() - Date.parse(iso) < 90 * 864e5
  const usable = (p: Person) => !!p.email && (p.email.status === 'good' || p.email.status === 'risky')
  const isComplete = (p: Person) => !!(p.firstName && p.lastName && p.jobTitle && p.company?.name && usable(p) && fresh(p.email!.checkedAt) && (!opts.requestId || (p.country && p.linkedinUrl)))   // HubSpot needs these two as well
  // People change jobs, so a job held for over 90 days is asked again (PRD 4.1).
  const jobOk = (p: Person) => fresh(p.detailsAt)
  // A name match without a LinkedIn link is only a suggestion (PRD 9.1): it can be shown, but nothing bought is added to it.
  if (held && byName && !query.apolloId && !held.linkedinUrl && !(isComplete(held) && jobOk(held) && (!opts.wantsPhone || held.phones.length))) held = null
  const person: Person = held ? { ...held, phones: [...held.phones] } : { linkedinUrl: query.linkedinUrl, phones: [] }
  // An address confirmed long ago is not shown as confirmed until it has been checked again.
  const old = person.email && !fresh(person.email.checkedAt) ? person.email : null
  if (old) person.email = { ...old, status: 'unknown' }
  const emailOk = () => usable(person)
  const complete = () => isComplete({ ...person, firstName: person.firstName || query.firstName, lastName: person.lastName || query.lastName, company: person.company?.name ? person.company : { name: query.company ?? query.domain } })
  const phoneDone = () => !opts.wantsPhone || person.phones.length > 0

  // HubSpot (free). Someone who unsubscribed, bounced or is do-not-contact is not shown or enriched.
  let checked = '', hubDown = false
  const bounced = new Set<string>()
  async function hubCheck(): Promise<HubSpotHit | null> {
    const email = person.email?.address ?? query.email, ids = `${person.linkedinUrl ?? ''}|${email ?? ''}`
    if (ids === checked) return null
    checked = ids
    try { const h = await deps.hubspot({ ...query, linkedinUrl: person.linkedinUrl, email }); h?.bounced?.forEach(e => bounced.add(e)); return h }
    catch (e) {
      if (opts.jobId) throw e   // in bulk, nobody is paid for before HubSpot has said whether they may be contacted
      hubDown = true; note('HubSpot could not be checked.'); return null
    }
  }
  const blocked = (why: string): EnrichResult => ({ outcome: 'not_found', person: { phones: [] }, credits, fromRecords: false, notes, blocked: why })

  /** A checker may call an address good while the most recent email to it bounced. */
  const markBounced = () => { if (person.email?.status === 'good' && bounced.has(person.email.address)) { person.email = { ...person.email, status: 'risky' }; note('The most recent email to this person bounced (HubSpot), so the address is marked risky.') } }

  const hub = await hubCheck()
  if (hub?.doNotContact) return blocked(hub.doNotContact)
  if (person.email?.former) note('This address is from an earlier employer.')
  if (complete() && phoneDone() && (!held || jobOk(person))) { markBounced(); return { outcome: outcomeOf(person, opts.wantsPhone), person, credits: 0, fromRecords: true, notes, hubspotL2: hub?.l2 } }
  // Found by a shared mailbox, the HubSpot record can be a colleague's.
  const sameHub = hub && samePersonName(nameOf(person), nameOf(hub.person)) ? hub : null
  if (sameHub) {
    person.hubspotId = sameHub.hubspotId
    const hadJob = !!person.jobTitle || !!person.company?.name
    fill(person, sameHub.person)
    // HubSpot is the master, so a job taken from it counts as confirmed today and a second lookup is free.
    if (!hadJob && person.jobTitle && person.company?.name) person.detailsAt = new Date(now()).toISOString()
    for (const phone of sameHub.phones) if (!person.phones.some(p => p.phone === phone)) person.phones.push({ phone, kind: 'unknown', doNotCall: false, source: 'hubspot' })
  }

  async function tryEmail(address: string, source: string) {
    const e = emailOf(address)
    if (!e || person.badEmails?.includes(e)) return
    // An unfinished check is reused for a day, then tried again.
    const day = 864e5
    const mv = await buy<MvResult>('millionverifier', 'verify', e, () => deps.providers.millionVerifier(e), (v, age) => v.result !== 'unknown' || age < day)
    const zb = mvSettles(mv?.value ?? null) ? null : await buy<ZbResult>('zerobounce', 'verify', e, () => deps.providers.zeroBounce(e), (v, age) => v.status !== 'unknown' || age < day)
    const status = verdict(mv?.value ?? null, zb?.value ?? null)
    // PRD release 3: an address we worked out ourselves counts only while the check says good. An unfinished check of one already in use is tried again later.
    if (source === FINDER && status !== 'good') {
      if (person.email?.address !== e || status === 'unknown') return
      person.badEmails = [...person.badEmails ?? [], e]; person.email = null
      return
    }
    if (status === 'invalid') {
      note(`An address from ${source} will bounce, so it was not used.`)
      person.badEmails = [...person.badEmails ?? [], e]
      if (person.email?.address === e) person.email = null
      return
    }
    // good beats risky beats unknown
    const rank = { good: 3, risky: 2, unknown: 1, invalid: 0 }
    const at = [mv?.at, zb?.at].filter((x): x is string => !!x).sort()[0] ?? null
    if (!person.email || rank[status] > rank[person.email.status]) person.email = { address: e, status, source, checkedAt: status === 'unknown' ? null : at }
  }

  if (old && jobOk(person)) await tryEmail(old.address, old.source)   // checking what we hold is cheaper than buying it again
  if (!emailOk() && query.email) await tryEmail(query.email, 'the list')
  if (!emailOk()) for (const e of sameHub?.person.emails ?? []) await tryEmail(e, 'hubspot')

  // Once a LinkedIn link is known, everything is asked and logged by that link, however the lookup started.
  const subject = () => { const k = linkedinKey(query.linkedinUrl ?? person.linkedinUrl); return k ? `li:${k}` : key }
  // The link alone is asked then: a job we hold may be out of date and would steer the provider wrong.
  const q = (): PersonQuery => { const link = query.linkedinUrl ?? person.linkedinUrl; return link ? { linkedinUrl: link } : query.firstName ? { ...query, email: undefined } : query }

  // Asked by name alone: a provider may return a namesake at another company, whose address is real but belongs to someone else.
  function theSamePerson(f: FoundPerson, provider: string): boolean {
    if (!query.firstName) return true   // asked by email, which belongs to one person
    const at = { name: f.company?.name, domain: f.company?.domain ?? domainOf(f.emails[0]?.split('@')[1]) }
    if (samePersonName(nameOf(query), nameOf(f)) && sameCompany({ name: query.company, domain: query.domain }, at)) return true
    note(`${provider} found ${nameOf(f) || 'someone'} at ${at.name ?? at.domain ?? 'an unnamed company'}, which does not fit, so it was not used. A LinkedIn link would settle it.`)
    return false
  }
  let jobIsNew = false, previous = null as Person['email']
  async function askFor(provider: 'apollo' | 'lusha'): Promise<FoundPerson | null> {
    if (provider === 'lusha' && query.apolloId && !q().linkedinUrl) { answered.add('lusha'); return null }   // Lusha does not know Apollo's ids
    const by = subject()
    const got = await buy<FoundPerson | null>(provider, 'email', by, () => provider === 'apollo' ? deps.providers.apolloMatch(q()) : deps.providers.lushaEmail(q()))
    if (got) answered.add(provider)
    const f = got?.value
    if (!f || (by === key && byName && !theSamePerson(f, provider === 'apollo' ? 'Apollo' : 'Lusha'))) return null
    const moved = !jobIsNew && !!person.company?.name && !!f.company?.name && !sameCompany(person.company, f.company) && !sameCompany(f.company, person.company)
    fill(person, f, !jobIsNew)
    if (f.company?.name) {
      // An address at an earlier employer is only used if nothing newer turns up.
      if (moved && held && person.email) { previous = person.email; person.email = null }
      jobIsNew = true; person.detailsAt = got?.at ?? new Date(now()).toISOString()   // a reused answer keeps its own date
    }
    // Paid for by name; note the same answer under the link, so asking by link later is free.
    if (subject() !== by) await buy(provider, 'email', subject(), async () => ({ value: f, credits: 0 }))
    // Asked by name, and now the link is known: what we already hold under it is ours to use.
    if (by === key && byName && !person.id && person.linkedinUrl) {
      const mine = await deps.records({ linkedinUrl: person.linkedinUrl })
      if (mine) {
        person.id = mine.id; person.phones.push(...mine.phones.filter(m => !person.phones.some(x => x.phone === m.phone)))
        if (mine.company?.id && person.company?.name && sameCompany(mine.company, person.company)) person.company.id = mine.company.id
        if (!person.email && usable(mine) && fresh(mine.email!.checkedAt) && (!person.company?.name || person.company.id)) person.email = mine.email
      }
    }
    return f
  }

  if (!complete() || (held && !jobOk(person)) || (opts.wantsPhone && !person.phones.length && !q().linkedinUrl)) {
    const a = await askFor('apollo')
    if (a?.matchConfidence === 'low') note('Apollo says this is a low-confidence match. Check it is the right person.')
    if (opts.wantsPhone && !person.phones.length) person.phones.push(...(a?.phones ?? []).map(p => ({ ...p, source: 'apollo' })))   // already ours in Apollo, so free
    if (!emailOk()) for (const e of a?.emails ?? []) await tryEmail(e, 'apollo')
    if (old && !previous && !emailOk()) await tryEmail(old.address, old.source)
  }
  if (!emailOk()) for (const e of (await askFor('lusha'))?.emails ?? []) { if (emailOk()) break; await tryEmail(e, 'lusha') }

  if (previous && !emailOk()) {
    if (fresh(previous.checkedAt)) person.email = previous
    else await tryEmail(previous.address, previous.source)
    if (person.email?.address === previous.address) { person.email = { ...person.email, former: true }; note('This address is from an earlier employer.') }
  }

  // The last resort (PRD release 3): how colleagues' confirmed addresses are written. Only for someone who was really found, only when
  // both providers have answered, and never when any address is known. HubSpot is asked first: a link found just now may lead to one.
  let late = await hubCheck()
  if (late?.doNotContact) return blocked(late.doNotContact)
  if (!person.email && deps.colleagues && (person.jobTitle || person.linkedinUrl) && person.company && answered.has('apollo') && answered.has('lusha') && !hubDown) {
    const known = [hub, late].flatMap(h => h && samePersonName(nameOf(person), nameOf(h.person)) ? h.person.emails : [])
    for (const e of known) if (!emailOk()) await tryEmail(e, 'hubspot')
    if (!known.length && !hub?.person.emails.length) {
      const s = suggest(person, await deps.colleagues(person.company))
      // In bulk one address is tried, not two: checks are not part of the request's credit limit.
      for (const e of s.addresses.slice(0, opts.jobId ? 1 : 2)) {
        if (person.email) break
        if (await deps.taken?.(e, person)) continue
        let theirs: HubSpotHit | null
        try { theirs = await deps.hubspot({ email: e }) } catch (x) { if (opts.jobId) throw x; note('HubSpot could not be checked.'); break }
        if (theirs && !surelySame(person, theirs.person)) continue   // a colleague's, or it may be
        if (theirs?.doNotContact) return blocked(theirs.doNotContact)
        // This is an extra, so a checker that is out of credits costs only the suggestion, not the person.
        try { await tryEmail(e, FINDER) } catch (x) { if (x instanceof RateLimited) throw x; note('An address was worked out, but it could not be checked, so it was not used.'); break }
      }
      if (person.email) note(`No provider had an email, so it was worked out and then confirmed. ${s.why}`)
    }
  }

  // An address found just now may belong to someone who has unsubscribed.
  late = await hubCheck() ?? late
  if (late?.doNotContact) return blocked(late.doNotContact)

  if (opts.wantsPhone && !person.phones.length) {
    // By name alone the phone could be a namesake's, so the person must first be pinned down by a LinkedIn link.
    if (!q().linkedinUrl) note('No phone was looked for: without a LinkedIn link it could belong to someone else.')
    else for (const source of ['lusha', 'apollo'] as const) {
      const found = (source === 'lusha'
        ? await buy<FoundPhone[]>('lusha', 'phone', subject(), () => deps.providers.lushaPhone(q()))
        : await ask<FoundPhone[]>('apollo', 'phone', subject(), meta => paidLater(deps.ledger, meta, () => deps.providers.apolloPhoneStart(q()), deps.providers.apolloPhoneResult, opts.jobId ? [] : deps.phoneWaits ?? [3000, 5000, 8000, 10_000], { now: now() })))?.value
      if (found?.length) { person.phones.push(...found.map(p => ({ ...p, source }))); break }
    }
  }

  markBounced()
  // What was typed fills the gaps only when the person was really found; it is never proof by itself.
  const found = !!(person.email || person.jobTitle || person.company?.name || person.phones.length)
  person.firstName ||= query.firstName; person.lastName ||= query.lastName
  if (found && !person.company?.name && (query.company || query.domain)) person.company = { name: query.company ?? query.domain, domain: query.domain }
  return { outcome: found ? outcomeOf(person, opts.wantsPhone) : 'not_found', person, credits, fromRecords: false, notes, phonePending, hubspotL2: (late ?? sameHub)?.l2, asked: [...asked] }
}
