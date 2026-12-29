// Finding people: HubSpot first, then Apollo. Both searches are free; a person from Apollo costs credits only when their details are fetched,
// after the list is approved. The same counting is used for the preview, the per-filter figures and "Add all", so they cannot disagree.
import { supabaseAdmin } from '@/app/lib/supabase'
import { hubspotCall } from '@/app/lib/hubspot/crm-client'
import { allRows, ok, parts } from './db'
import { active, effects, FILTER_LABEL, INDUSTRY_ID, sentence, why, type Effect, type Filters, type Place } from './filters'
import { NotCharged, OutOfCredits, RateLimited } from './ledger'
import { companyKey, linkedinKey, linkedinUrl, nameKey } from './normalize'
import { inTurn } from './read-companies'
import { addPeople, audit, exclusionLists, exclusions, personKey, type PersonInput, type RequestRow, type Skip } from './requests'
import { searchTurn } from './store'
import { categories } from './tools'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Hit { input: PersonInput; id: string; /** the last name as Apollo half shows it: "Ka***i" */ masked?: string; title: string | null; country: string | null }
interface Engine { count(f: Filters): Promise<number>; /** True when there are more people than the provider will show. */ page(f: Filters, take: (hits: Hit[]) => boolean): Promise<boolean> }

const SENIOR: Record<Place, Record<string, string[]>> = {
  apollo: { 'Owner or founder': ['owner', 'founder'], 'C-level': ['c_suite'], Partner: ['partner'], VP: ['vp'], Head: ['head'], Director: ['director'], Manager: ['manager'], Senior: ['senior'], 'Entry level': ['entry'] },
  hubspot: { 'Owner or founder': ['owner'], 'C-level': ['executive'], Partner: ['partner'], VP: ['vp'], Head: ['director'], Director: ['director'], Manager: ['manager'], Senior: ['senior'], 'Entry level': ['entry'] },
}
export const sizeOf = (s: string) => s.endsWith('+') ? `${s.replace(/\D/g, '')},10000000` : s.replace(/,/g, '').replace('-', ',')
/* How these countries are also written in HubSpot, where the field is free text. */
const ALSO: Record<string, string[]> = { 'united arab emirates': ['UAE', 'U.A.E.'], 'united kingdom': ['UK', 'Great Britain', 'England'], 'united states': ['USA', 'US', 'United States of America'], 'saudi arabia': ['KSA', 'Kingdom of Saudi Arabia'], vietnam: ['Viet Nam'], turkey: ['Türkiye', 'Turkiye'], 'south korea': ['Korea, Republic of', 'Republic of Korea'], russia: ['Russian Federation'], 'czech republic': ['Czechia'] }
export const usual = (c: string) => { const k = nameKey(c), hit = Object.entries(ALSO).find(([n, a]) => n === k || a.some(x => nameKey(x) === k)); return hit ? hit[0].replace(/\b\w/g, x => x.toUpperCase()) : c }

/** The websites this search may look at, and those it must not. */
interface Scope { at: string[]; not: string[]; skip: Skip; excluded: number; excludedPeople: number; noSite: number; listed: number }
export async function scopeOf(r: RequestRow): Promise<Scope> {
  const [rows, ex, skip] = await Promise.all([allRows<{ name: string; domain: string | null }>((a, b) => supabaseAdmin.from('ld_request_companies').select('name, domain').eq('request_id', r.id).eq('use', 'at').order('id').range(a, b)), exclusionLists(r.id), exclusions(r.id)])
  const at = rows.filter(c => !skip({ company: c.name, domain: c.domain }))
  return { at: [...new Set(at.map(c => c.domain).filter((d): d is string => !!d))], not: [...new Set(ex.companies.map(c => c.domain).filter((d): d is string => !!d))], skip, excluded: ex.companies.length, excludedPeople: ex.people.length, noSite: rows.filter(c => !c.domain).length, listed: rows.length }
}

/* ---------- Apollo ---------- */
let apolloNext = 0
export async function apolloPost(path: string, body: Json): Promise<Json> {
  const key = process.env.APOLLO_API_KEY
  if (!key) throw new NotCharged('Apollo is not set up (APOLLO_API_KEY is missing)')
  for (let attempt = 0; ; attempt++) {
    const at = Math.max(Date.now(), apolloNext); apolloNext = at + 60
    if (at > Date.now()) await new Promise(x => setTimeout(x, at - Date.now()))
    const res = await fetch(`https://api.apollo.io/api/v1/${path}`, { method: 'POST', headers: { 'x-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
    if (res.status === 429) { if (attempt === 2) throw new RateLimited('Apollo'); apolloNext = Date.now() + 2000; continue }
    if (res.status === 402) throw new OutOfCredits('Apollo')
    if (res.status >= 400 && res.status < 500) throw new NotCharged(`Apollo refused the search (${res.status})`)
    if (!res.ok) throw new Error(`Apollo failed (${res.status})`)
    return res.json()
  }
}
const uniq = (a: string[]) => [...new Set(a)]
function apolloBase(f: Filters): Json {
  return {
    ...(f.titles.length ? { person_titles: f.titles } : {}), ...(f.seniorities.length ? { person_seniorities: uniq(f.seniorities.flatMap(s => SENIOR.apollo[s] ?? [])) } : {}),
    ...(f.countries.length ? { person_locations: uniq(f.countries.map(usual)) } : {}), ...(f.sizes.length ? { organization_num_employees_ranges: f.sizes.map(sizeOf) } : {}),
  }
}
const tag = (f: Filters) => f.industries.length ? [{ organization_industry_tag_ids: f.industries.map(i => INDUSTRY_ID[i]) }] : []
const word = (f: Filters) => f.keywords.length ? [{ q_organization_keyword_tags: f.keywords }] : []

/** Apollo joins an industry and a keyword with "and". A person in either belongs in the result, so the two are asked separately. */
export function apolloEngine(s: Pick<Scope, 'at' | 'not'>, post: typeof apolloPost = apolloPost): Engine {
  const ask = async (body: Json) => Number((await post('mixed_people/api_search', { ...body, page: 1, per_page: 1 })).total_entries ?? 0)
  const either = async (body: Json, f: Filters) => {
    const t = tag(f), k = word(f)
    if (!t.length || !k.length) return ask({ ...body, ...t[0], ...k[0] })
    const [a, b, both] = await Promise.all([ask({ ...body, ...t[0] }), ask({ ...body, ...k[0] }), ask({ ...body, ...t[0], ...k[0] })])
    return a + b - both
  }
  const add = async (domains: string[], f: Filters) => (await Promise.all(parts(domains, 1000).map(d => either({ ...apolloBase(f), q_organization_domains_list: d }, f)))).reduce((x, y) => x + y, 0)
  const listed = (f: Filters) => f.listOnly ? s.at.filter(d => !s.not.includes(d)) : null
  async function pages(body: Json, take: (p: Json[]) => boolean): Promise<boolean> {
    for (let page = 1, wave = 1; page <= 500; page += wave, wave = 4) {   // the first alone, then four at a time
      const got = await Promise.all(Array.from({ length: Math.min(wave, 501 - page) }, async (_, i) => ((await post('mixed_people/api_search', { ...body, page: page + i, per_page: 100 })).people ?? []) as Json[]))
      for (const people of got) if ((people.length && !take(people)) || people.length < 100) return false
    }
    return true
  }
  return {
    async count(f) {
      const list = listed(f)
      if (list) return list.length ? add(list, f) : 0
      const [all, out] = await Promise.all([either(apolloBase(f), f), s.not.length ? add(s.not, f) : 0])
      return Math.max(0, all - out)
    },
    async page(f, take) {
      const list = listed(f)
      if (list && !list.length) return false
      const kinds = [...tag(f), ...word(f)], bodies = (list ? parts(list, 1000).map(d => ({ q_organization_domains_list: d })) : [{}]).flatMap(d => (kinds.length ? kinds : [{}]).map(k => ({ ...apolloBase(f), ...d, ...k })))
      // Apollo cannot be told to leave companies out, so the people there are looked up first.
      const out = new Set<string>()
      if (!list) for (const d of parts(s.not, 1000)) for (const k of kinds.length ? kinds : [{}]) await pages({ ...apolloBase(f), ...k, q_organization_domains_list: d }, p => { p.forEach(x => out.add(String(x.id))); return out.size < 5000 })
      let go = true, more = false
      for (const b of bodies) if (go) more = await pages(b, p => go = take(p.filter(x => !out.has(String(x.id))).map(x => ({ id: String(x.id), masked: x.last_name_obfuscated ?? undefined, title: x.title ?? null, country: null, input: { apolloId: String(x.id), firstName: x.first_name ?? undefined, jobTitle: x.title ?? undefined, company: x.organization?.name ?? undefined } })))) || more
      return more
    },
  }
}

/* ---------- HubSpot ---------- */
const PROPS = ['firstname', 'lastname', 'email', 'jobtitle', 'company', 'country', 'linkedin', 'hs_linkedin_url', 'hs_email_optout', 'hs_email_bounce', 'hs_email_hard_bounce_reason_enum']
/* The same rule as `reachable`, as search conditions: people who can be emailed meet all of CLEAR, the others at least one of STOPPED. Checked with HubSpot
   on 29 Dec 2026: NEQ includes people whose field is empty. A stored bounce count of 0 meets neither, but that was 1 person in 2,049. */
const CLEAR = [{ propertyName: 'hs_email_optout', operator: 'NEQ', value: 'true' }, { propertyName: 'hs_email_hard_bounce_reason_enum', operator: 'NOT_HAS_PROPERTY' }, { propertyName: 'hs_email_bounce', operator: 'NOT_HAS_PROPERTY' }]
const STOPPED = [{ propertyName: 'hs_email_optout', operator: 'EQ', value: 'true' }, { propertyName: 'hs_email_hard_bounce_reason_enum', operator: 'HAS_PROPERTY' }, { propertyName: 'hs_email_bounce', operator: 'GT', value: '0' }]
const reachable = (p: Json) => p.hs_email_optout !== 'true' && !p.hs_email_hard_bounce_reason_enum && !(Number(p.hs_email_bounce) > 0)
/** `l2` maps our categories to HubSpot's own values. Companies are matched by the contact's email domain, which finds more people than HubSpot's own company links. */
export function hubspotEngine(s: Pick<Scope, 'at' | 'not'>, l2: (names: string[]) => string[], call: typeof hubspotCall = hubspotCall): Engine {
  const search = async (body: Json) => {
    const r = await searchTurn(() => call('POST', '/crm/v3/objects/contacts/search', body))
    if (r.status === 429) throw new RateLimited('HubSpot')
    if (r.status >= 300) throw new Error(`HubSpot search failed (${r.status}): ${String(r.body?.message ?? '').slice(0, 200)}`)
    return r.body as Json
  }
  const inside = (propertyName: string, values: string[]) => ({ propertyName, operator: 'IN', values: uniq(values).slice(0, 100) })
  const fits = (f: Filters, domains: string[] | null) => [f.seniorities, f.l2, f.countries, f.titles, domains ?? []].filter(x => x.length).length + CLEAR.length <= 6
  const queries = (f: Filters, domains: string[] | null): Json[][] => {
    const base = [
      ...(f.seniorities.length ? [inside('hs_seniority', f.seniorities.flatMap(x => SENIOR.hubspot[x] ?? []))] : []), ...(f.l2.length ? [inside('sub_industry_l2', l2(f.l2))] : []),
      ...(f.countries.length ? [inside('country', f.countries.flatMap(c => [usual(c), c, ...ALSO[nameKey(usual(c))] ?? []]))] : []),
    ]
    // HubSpot takes 6 conditions in each alternative, 18 in a search, and up to 5 alternatives.
    return (domains ? parts(domains, 100).map(d => [...base, inside('hs_email_domain', d)]) : [base]).map(b => fits(f, domains) ? [...b, ...CLEAR] : b).flatMap(b => f.titles.length ? parts(f.titles, Math.min(5, Math.floor(18 / (b.length + 1)))).map(ts => ts.map(value => ({ filters: [...b, { propertyName: 'jobtitle', operator: 'CONTAINS_TOKEN', value }] }))) : [b.length ? [{ filters: b }] : []])
  }
  const listed = (f: Filters) => f.listOnly ? s.at.filter(d => !s.not.includes(d)) : null
  const sum = async (list: Json[][]) => (await inTurn(list, 3, q => search({ limit: 1, filterGroups: q, properties: ['email'] }))).reduce((a, r) => a + Number(r.total ?? 0), 0)
  // People who unsubscribed or bounced are not offered, so they are not counted either. With many filters there is no room to ask for that, so they are counted apart.
  const total = async (f: Filters, domains: string[] | null) => { const q = queries(f, domains); if (fits(f, domains)) return sum(q); const stopped = q.flat().map(g => STOPPED.map(s => ({ filters: [...g.filters, s] }))); const [all, out] = await Promise.all([sum(q), sum(stopped)]); return Math.max(0, all - out) }
  return {
    async count(f) {
      const list = listed(f)
      if (list) return list.length ? total(f, list) : 0
      const [all, out] = await Promise.all([total(f, null), s.not.length ? total(f, s.not) : 0])
      return Math.max(0, all - out)
    },
    async page(f, take) {
      const list = listed(f), not = new Set(s.not)
      if (list && !list.length) return false
      let more = false
      for (const q of queries(f, list)) {
        let after: string | undefined
        do {
          const r = await search({ limit: 200, filterGroups: q, properties: PROPS, ...(after ? { after } : {}) })
          const hits = ((r.results ?? []) as { id: string; properties: Record<string, string | null> }[]).filter(x => reachable(x.properties) && !not.has(x.properties.email?.split('@')[1]?.toLowerCase() ?? '')).map(({ id, properties: p }): Hit => {
            const k = linkedinKey(p.linkedin) ?? linkedinKey(p.hs_linkedin_url)
            return { id, title: p.jobtitle, country: p.country, input: Object.fromEntries(Object.entries({ linkedinUrl: k && linkedinUrl(k), firstName: p.firstname, lastName: p.lastname, email: p.email, jobTitle: p.jobtitle, company: p.company, country: p.country }).filter(([, v]) => v)) as PersonInput }
          })
          if (hits.length && !take(hits)) return false
          after = r.paging?.next?.after
        } while (after && Number(after) < 10_000)
        if (after) more = true
      }
      return more
    },
  }
}

async function engineFor(at: Place, s: Scope): Promise<Engine> {
  if (at === 'apollo') return apolloEngine(s)
  const cats = await categories()
  return hubspotEngine(s, names => names.map(n => cats.find(c => c.l2 === n)?.hubspot_l2 ?? n))
}

export interface Preview { total: number; about: boolean; sentence: string; sample: { name: string; title: string | null; company: string | null; why: string[] }[]; filters: Effect[]; fixes: Effect[]; blame: string | null; notes: string[] }

/** Something must narrow the search, or it would mean everyone in the world. */
export const tooWide = (f: Filters, at: Place): string | null => active(f, at).length ? null : at === 'hubspot' ? 'Choose at least one filter that HubSpot can use: a job title, level, country, Trescon category, or your company list.' : 'Choose at least one filter that Apollo can use: a job title, level, country, company size, industry, keyword, or your company list.'

export async function preview(r: RequestRow, at: Place, f: Filters): Promise<Preview> {
  const s = await scopeOf(r), e = await engineFor(at, s), on = active(f, at), notes: string[] = []
  const sample: Hit[] = []
  const [counted] = await Promise.all([e.count(f), e.page(f, hits => { sample.push(...hits.filter(h => !s.skip(h.input)).slice(0, 8 - sample.length)); return false })])
  const total = Math.max(counted, sample.length)   // someone who fits two titles can be taken off twice in a big HubSpot search
  // A long list of titles and companies would take HubSpot minutes to count again for every filter.
  const queries = at === 'hubspot' ? (Math.ceil(f.titles.length / 3) + Math.max(1, f.titles.length)) * Math.ceil((f.listOnly ? s.at.length : 1) / 100) * on.length : 0
  const x = queries > 80 ? { filters: [], fixes: [] } : await effects(f, at, total, e.count)
  if (queries > 80) notes.push('There are too many titles and companies here to show what each filter does on its own.')
  if (f.listOnly && s.noSite) notes.push(`${s.noSite} of the ${s.listed} companies have no website yet, so they were not searched. Find their websites first.`)
  if (at === 'hubspot' && f.sizes.length) notes.push('Company size was not used: HubSpot does not hold it for most contacts.')
  if (at === 'hubspot' && f.seniorities.includes('Head')) notes.push('HubSpot has no level called Head, so Director was used for it.')
  if (at === 'hubspot' && !f.l2.length && (f.industries.length || f.keywords.length)) notes.push('Industry was not used: HubSpot is searched by Trescon category, and none is chosen.')
  if (at === 'apollo' && f.l2.length && !f.industries.length && !f.keywords.length) notes.push('Trescon categories were not used: Apollo needs an industry or a keyword, and none is chosen.')
  if (s.excluded || s.excludedPeople) notes.push(`Excluded companies (${s.excluded.toLocaleString('en-GB')}) and people (${s.excludedPeople.toLocaleString('en-GB')}) for this event are left out.`)
  return {
    total, about: at === 'hubspot' && f.titles.length > 1, sentence: sentence(f, at, s.at.length), notes, ...x,
    blame: total ? null : x.fixes[0]?.label ?? (on.length === 1 ? FILTER_LABEL[on[0]] : null),
    sample: sample.map(h => ({ name: [h.input.firstName, h.input.lastName].filter(Boolean).join(' '), title: h.title, company: h.input.company ?? null, why: why(f, at, h) })),
  }
}

/** Could a last name Apollo half hides be this one? "Ka***i" fits Karimi, not Khan. */
export function fitsMask(last: string | null | undefined, masked: string | undefined): boolean {
  const [a, b] = (masked ?? '').toLowerCase().split(/\*+/), l = String(last ?? '').trim().toLowerCase()
  return !!l && b !== undefined && !!(a + b) && l.length >= a.length + b.length && l.startsWith(a) && l.endsWith(b)
}
export const MOST = 5000
/** Adds people from exactly this search, skipping those already on the list, until there are `limit` new ones. */
export async function addFound(r: RequestRow, at: Place, f: Filters, limit: number, staffId: string): Promise<{ added: number; repeated: number; excluded: number; unusable: number; cut: string | null; sentence: string }> {
  const s = await scopeOf(r), e = await engineFor(at, s), want = Math.min(Math.max(1, limit), MOST), take = new Map<string, PersonInput>(), seen = new Set<string>()
  const there = await allRows<{ key: string; input: PersonInput }>((a, b) => supabaseAdmin.from('ld_request_people').select('key, input').eq('request_id', r.id).order('id').range(a, b)), have = new Set(there.map(x => x.key))
  // Someone already added from HubSpot would cost a credit in Apollo only to be found a repeat. First name, company and what Apollo shows of the last name settle it.
  const spot = (p: PersonInput) => `${nameKey(p.firstName)}|${companyKey(p.company)}`, named = new Map<string, string[]>()
  for (const { input: p } of there) if (p.firstName && p.lastName && p.company) named.set(spot(p), [...named.get(spot(p)) ?? [], p.lastName])
  let repeated = 0, excluded = 0, unusable = 0, cut: string | null = null
  const end = Date.now() + 70_000   // a web request may not take longer than about 100 seconds
  try {
    const more = await e.page(f, hits => {
      for (const h of hits) {
        if (take.size >= want) return false
        if (seen.has(h.id)) continue
        seen.add(h.id)
        const k = personKey(h.input)
        if (!k) unusable++; else if (have.has(k) || take.has(k) || (h.masked && named.get(spot(h.input))?.some(l => fitsMask(l, h.masked)))) repeated++; else if (s.skip(h.input)) excluded++; else take.set(k, h.input)
      }
      if (Date.now() > end) { cut = take.size ? 'This is a long search, so it was stopped part of the way. Press the button again for the rest.' : 'This is a long search, and everyone in the part that was read is already on the list or left out. Add a filter to reach the others.'; return false }
      return take.size < want
    })
    if (more && take.size < want) cut = `${at === 'apollo' ? 'Apollo shows only the first 50,000' : 'HubSpot shows only the first 10,000'} people of a search. Add a filter to reach the others.`
  } catch (err) {
    if (!take.size) throw err   // nothing to keep; otherwise what was found so far is added, and the rest is said to be missing
    cut = `${at === 'apollo' ? 'Apollo' : 'HubSpot'} stopped answering part of the way. Press the button again for the rest.`
  }
  // People from Apollo whom we already hold: using their link means their details are not bought again.
  const ids = [...take.values()].map(p => p.apolloId).filter((x): x is string => !!x), held = new Map<string, string>()
  for (const part of parts(ids, 200)) for (const c of ok(await supabaseAdmin.from('ld_contacts').select('apollo_person_id, linkedin_key').in('apollo_person_id', part).not('linkedin_key', 'is', null)) ?? []) held.set(c.apollo_person_id, c.linkedin_key)
  const rows = [...take.values()].map(p => p.apolloId && held.has(p.apolloId) ? { ...p, linkedinUrl: linkedinUrl(held.get(p.apolloId)!) } : p)
  const out = await addPeople(r, rows, staffId), words = sentence(f, at, s.at.length)
  await audit(r.id, staffId, 'found_people', { people: out.added, note: words, filters: f, place: at }, r.event_id)
  return { added: out.added, repeated: repeated + out.repeated, excluded: excluded + out.excluded, unusable, cut, sentence: words }
}
