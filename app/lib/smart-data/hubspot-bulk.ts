// Sends people to HubSpot in batches (PRD 5.2). Finds the record first, then creates or updates; never "upsert", which cannot fill gaps safely.
// Every step can be repeated: a second run finds what the first one made. Storage and the HubSpot call are passed in, so the rules are tested without HubSpot.
import type { HubSpotCall } from '@/app/lib/hubspot/crm-client'
import { RateLimited } from './ledger'
import { clearlyDifferent, linkedinKey, sameCompany } from './normalize'
import { changesFor, COMPANY_FIELDS, CONTACT_FIELDS, propertyFor, type Changes, type Existing, type Mapping, type PropertyDef, type Values } from './hubspot-fields'

export const CHUNK = 50   // the most HubSpot reads at once when the dates of earlier changes are asked for
export interface Outgoing { id: string; email: string; linkedinUrl: string; list: 'ready' | 'risky'; checkedAt: string | null; values: Values; company: { domain: string; /** our record, and its HubSpot id when we know it */ id?: string; hubspotId?: string | null; /** DRT said HubSpot has no company for this one yet */ asNew?: boolean; checkedAt: string | null; values: Values }; keepHubspotEmail: boolean }
export type Plan =
  | { action: 'create'; changes: Changes }
  | { action: 'update' | 'same'; hubspotId: string; hasCompany: boolean; changes: Changes; /** HubSpot keeps another address than the one we checked */ otherEmail?: boolean; /** the most recent email to this address bounced */ bounced?: boolean }
  | { action: 'review'; hubspotId: string; why: string }
  | { action: 'company'; hubspotId?: string; why: string }
  | { action: 'skip'; hubspotId?: string; why: string }
export interface SendResult { id: string; hubspotId?: string; companyId?: string; action: 'create' | 'update' | 'same' | 'review' | 'company' | 'skip' | 'failed'; why?: string; /** put in the risky list because the most recent email bounced */ bounced?: boolean }
export interface SendStore {
  /** Remembers the HubSpot id at once: HubSpot's search does not show a new company for some seconds. */
  company?(id: string, hubspotId: string): Promise<void>
  /** Written before HubSpot is changed, so an old value can never be lost. Returns a way to take the note back if the change is refused. */
  log(entries: { personId: string | null; object: 'contact' | 'company'; hubspotId: string; action: 'create' | 'update'; changes: Changes }[]): Promise<() => Promise<void>>
}
type Rec = { id: string; properties: Record<string, string | null>; propertiesWithHistory?: Record<string, { value?: string | null; timestamp: string }[]> }

const CHECKS = ['email', 'hs_email_optout', 'hs_email_hard_bounce_reason_enum', 'associatedcompanyid', 'linkedin', 'hs_linkedin_url']
export const blockedWhy = (p: Record<string, string | null>) => p.hs_email_optout === 'true' ? 'Unsubscribed in HubSpot' : p.hs_email_hard_bounce_reason_enum ? 'Email has hard bounced in HubSpot' : null
/* HubSpot counts bounces and deliveries, and dates each change of the count. A soft bounce (a full mailbox, a server that was down) stops nobody by itself. */
export const BOUNCE_DATES = ['hs_email_bounce', 'hs_email_delivered']
/** Did the most recent marketing email to this address bounce? */
export function lastBounced(history: Record<string, { value?: string | null; timestamp: string }[]> | undefined): boolean {
  const [bounce, delivered] = BOUNCE_DATES.map(p => { const h = history?.[p]?.[0]; return h && Number(h.value) > 0 ? Date.parse(h.timestamp) || 0 : 0 })
  return bounce > delivered
}
export const BOUNCED = 'The most recent email to this person bounced, so they are marked risky'
const plain = (c: Changes) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.new]))
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))

export function makeHubSpot(call: HubSpotCall, mapping: Mapping, defs: { contact: Record<string, PropertyDef>; company: Record<string, PropertyDef> }) {
  async function must(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown) {
    const r = await call(method, path, body)
    if (r.status === 429) throw new RateLimited('HubSpot')
    if (r.status >= 300) throw new Error(`HubSpot ${method} ${path} failed (${r.status}): ${String(r.body?.message ?? '').slice(0, 200)}`)
    return r.body
  }
  const contactProps = [...new Set([...CHECKS, ...CONTACT_FIELDS.map(f => propertyFor('contact', f, mapping)).filter((p): p is string => !!p)])]
  const dated = CONTACT_FIELDS.filter(f => f.rule === 'update').map(f => propertyFor('contact', f, mapping)).filter((p): p is string => !!p)
  const companyProps = [...new Set(['domain', ...COMPANY_FIELDS.map(f => propertyFor('company', f, mapping)).filter((p): p is string => !!p)])]
  const existing = (r: Rec): Existing => ({ id: r.id, properties: r.properties, changedAt: Object.fromEntries(dated.map(p => [p, r.propertiesWithHistory?.[p]?.[0]?.timestamp])) })
  const readContacts = async (ids: string[], by?: 'email'): Promise<Rec[]> => ids.length ? (await must('POST', '/crm/v3/objects/contacts/batch/read', { properties: contactProps, propertiesWithHistory: [...new Set([...dated, ...BOUNCE_DATES])], ...(by ? { idProperty: by } : {}), inputs: ids.map(id => ({ id })) })).results ?? [] : []

  /** Our check says nothing about an address we did not check, so its result is not written and the contact is not listed as safe. */
  const checkedOnly = ['emailStatus', 'emailCheckedOn'].map(k => propertyFor('contact', CONTACT_FIELDS.find(f => f.key === k)!, mapping))
  function against(p: Outgoing, r: Rec): Extract<Plan, { changes: Changes; hubspotId: string }> {
    const has = r.properties.email?.toLowerCase(), otherEmail = !!has && has !== p.email, bounced = has === p.email && lastBounced(r.propertiesWithHistory)
    const changes = changesFor('contact', bounced ? { ...p.values, emailStatus: 'Risky' } : p.values, p.checkedAt, existing(r), mapping, defs.contact)
    if (!has) changes.email = { old: null, new: p.email }
    if (otherEmail) for (const k of checkedOnly) if (k) delete changes[k]
    return { action: Object.keys(changes).length ? 'update' : 'same', hubspotId: r.id, hasCompany: !!r.properties.associatedcompanyid, changes, otherEmail, bounced }
  }

  /** The HubSpot company of each person's website. `other` holds the websites where HubSpot only has companies with a clearly different name: nothing is written to those. */
  const madeHere = new Map<string, string>()
  async function findCompanies(people: Outgoing[]): Promise<{ recs: Map<string, Rec>; other: Map<string, string[]> }> {
    const want = new Map(people.map(p => [p.company.domain, p.company])), recs = new Map<string, Rec>(), other = new Map<string, string[]>(), named = new Map<string, Rec[]>()
    // One we made, or that was chosen for this company before, needs no comparing.
    const known = new Map<string, string[]>()
    for (const [d, c] of want) { const id = c.hubspotId ?? madeHere.get(d); if (id) known.set(id, [...known.get(id) ?? [], d]) }
    if (known.size) for (const r of (await must('POST', '/crm/v3/objects/companies/batch/read', { properties: companyProps, inputs: [...known.keys()].map(id => ({ id })) })).results as Rec[] ?? []) for (const d of known.get(r.id) ?? []) recs.set(d, r)
    const unknown = [...want.keys()].filter(d => !recs.has(d))
    let after: string | undefined
    if (unknown.length) do {   // a website such as linkedin.com can be on many companies
      const page = await must('POST', '/crm/v3/objects/companies/search', { limit: 200, properties: [...new Set(['name', ...companyProps])], filterGroups: [{ filters: [{ propertyName: 'domain', operator: 'IN', values: unknown }] }], ...(after ? { after } : {}) })
      for (const r of page.results as Rec[] ?? []) { const d = String(r.properties.domain ?? '').toLowerCase(); if (want.has(d)) named.set(d, [...named.get(d) ?? [], r]) }
      after = page.paging?.next?.after
    } while (after && Number(after) < 2000)
    for (const [d, list] of named) {
      const c = want.get(d)!, ours = typeof c.values.name === 'string' ? c.values.name : null, equal = list.find(r => sameCompany({ name: ours }, { name: r.properties.name })), hit = equal ?? (c.asNew ? undefined : list.find(r => !clearlyDifferent(ours, r.properties.name)))
      if (hit) recs.set(d, hit); else if (!c.asNew) other.set(d, [...new Set(list.map(r => r.properties.name ?? 'no name'))])
    }
    return { recs, other }
  }

  /** What sending would do for each person. Reads only. */
  const plan = async (people: Outgoing[]): Promise<Map<string, Plan>> => (await inspect(people)).plans
  async function inspect(people: Outgoing[]): Promise<{ plans: Map<string, Plan>; recs: Map<string, Rec> }> {
    const plans = await contactPlans(people), going = people.filter(p => !['skip', 'review'].includes(plans.get(p.id)!.action))
    if (!going.length) return { plans, recs: new Map() }
    const { recs, other } = await findCompanies(going)
    for (const p of going) { const names = other.get(p.company.domain), a = plans.get(p.id)!; if (names) plans.set(p.id, { action: 'company', ...('hubspotId' in a ? { hubspotId: a.hubspotId } : {}), why: `HubSpot has ${names.slice(0, 3).map(n => `"${n}"`).join(', ')} at ${p.company.domain}, not "${p.company.values.name}". Choose the right company` }) }
    return { plans, recs }
  }
  async function contactPlans(people: Outgoing[]): Promise<Map<string, Plan>> {
    const out = new Map<string, Plan>(), byEmail = new Map((await readContacts([...new Set(people.map(p => p.email))], 'email')).map(r => [String(r.properties.email).toLowerCase(), r]))
    const seen = new Set<string>()
    const rest: Outgoing[] = []
    for (const p of people) {
      if (seen.has(p.email)) { out.set(p.id, { action: 'skip', why: 'Another person in this request has the same email' }); continue }
      seen.add(p.email)
      const r = byEmail.get(p.email)
      if (!r) { rest.push(p); continue }
      const why = blockedWhy(r.properties)
      out.set(p.id, why ? { action: 'skip', hubspotId: r.id, why } : against(p, r))
    }
    // Not known by email: is the same LinkedIn profile there under another address?
    const byLink = new Map<string, string[]>()
    for (const part of chunks(rest, 20)) {
      const links = part.flatMap(p => { const k = linkedinKey(p.linkedinUrl)!; const enc = encodeURIComponent(k); return [...new Set([k, enc.toLowerCase()])].flatMap(s => [`https://www.linkedin.com/in/${s}`, `https://www.linkedin.com/in/${s}/`, `https://linkedin.com/in/${s}`, `http://www.linkedin.com/in/${s}`, `www.linkedin.com/in/${s}`]) })
      for (const values of chunks(links, 100)) {
        const hits: Rec[] = (await must('POST', '/crm/v3/objects/contacts/search', { limit: 200, properties: ['linkedin', 'hs_linkedin_url'], filterGroups: ['linkedin', 'hs_linkedin_url'].map(propertyName => ({ filters: [{ propertyName, operator: 'IN', values }] })) })).results ?? []
        for (const h of hits) for (const k of new Set([h.properties.linkedin, h.properties.hs_linkedin_url].map(linkedinKey))) if (k) byLink.set(k, [...new Set([...byLink.get(k) ?? [], h.id])])
      }
    }
    const linked = new Map<string, Rec>()
    for (const ids of chunks([...new Set([...byLink.values()].flat())], CHUNK)) for (const r of await readContacts(ids)) linked.set(r.id, r)
    for (const p of rest) {
      const hits = (byLink.get(linkedinKey(p.linkedinUrl)!) ?? []).map(id => linked.get(id)).filter((r): r is Rec => !!r)
      const stop = hits.map(h => blockedWhy(h.properties)).find(Boolean), r = hits.find(h => !h.properties.email) ?? hits[0]
      if (stop) out.set(p.id, { action: 'skip', hubspotId: hits[0].id, why: stop })
      else if (!r) out.set(p.id, { action: 'create', changes: { email: { old: null, new: p.email }, ...changesFor('contact', p.values, p.checkedAt, null, mapping, defs.contact) } })
      else if (r.properties.email && !p.keepHubspotEmail) out.set(p.id, { action: 'review', hubspotId: r.id, why: `HubSpot has this LinkedIn profile as ${r.properties.email}` })
      else out.set(p.id, against(p, r))
    }
    return out
  }

  /** Fills in the company of each website, created when there is none. One that HubSpot refuses stops only its own people. */
  async function companies(people: Outgoing[], recs: Map<string, Rec>, store: SendStore): Promise<{ ids: Map<string, string>; bad: Map<string, string> }> {
    const want = new Map(people.map(p => [p.company.domain, p.company])), ids = new Map<string, string>(), bad = new Map<string, string>()
    async function write(method: 'POST' | 'PATCH', path: string, d: string, changes: Changes): Promise<Rec | null> {
      const r = await call(method, path, { properties: plain(changes) })
      if (r.status === 429) throw new RateLimited('HubSpot')
      if (r.status >= 500) throw new Error(`HubSpot failed (${r.status})`)
      if (r.status < 300) return r.body
      bad.set(d, `HubSpot refused the company: ${r.body?.message ?? r.status}`)
      return null
    }
    async function adopt(d: string, r: Rec) {
      const c = want.get(d)!, changes = changesFor('company', c.values, c.checkedAt, { id: r.id, properties: r.properties }, mapping, defs.company)
      ids.set(d, r.id)
      if (c.id && c.hubspotId !== r.id) await store.company?.(c.id, r.id)
      if (!Object.keys(changes).length) return
      const takeBack = await store.log([{ personId: null, object: 'company', hubspotId: r.id, action: 'update', changes }])
      if (!await write('PATCH', `/crm/v3/objects/companies/${r.id}`, d, changes)) await takeBack()
    }
    for (const [d, r] of recs) if (want.has(d)) await adopt(d, r)
    for (const [d, c] of want) if (!ids.has(d)) {
      const changes: Changes = { ...changesFor('company', c.values, c.checkedAt, null, mapping, defs.company), domain: { old: null, new: d } }, r = await write('POST', '/crm/v3/objects/companies', d, changes)
      if (!r) continue
      const id = String(r.id)
      ids.set(d, id); madeHere.set(d, id)
      if (c.id) await store.company?.(c.id, id)
      await store.log([{ personId: null, object: 'company', hubspotId: id, action: 'create', changes }])
    }
    return { ids, bad }
  }

  async function send(people: Outgoing[], lists: { ready: string; risky: string }, store: SendStore): Promise<SendResult[]> {
    const { plans, recs } = await inspect(people), results: SendResult[] = [], done: { p: Outgoing; hubspotId: string; action: 'create' | 'update' | 'same'; link: boolean; otherEmail?: boolean; bounced?: boolean }[] = []
    const fail = (p: Outgoing, why: string) => results.push({ id: p.id, action: 'failed', why: why.slice(0, 300) })
    let going = people.filter(p => { const a = plans.get(p.id)!; if (a.action !== 'review' && a.action !== 'skip' && a.action !== 'company') return true; results.push({ id: p.id, hubspotId: a.hubspotId, action: a.action, why: a.why }); return false })
    if (!going.length) return results
    const { ids: company, bad } = await companies(going, recs, store)
    going = going.filter(p => { const why = bad.get(p.company.domain); if (why) fail(p, why); return !why })
    if (!going.length) return results

    async function update(items: { p: Outgoing; plan: Extract<Plan, { hubspotId: string; changes: Changes }> }[]) {
      const real = items.filter(x => Object.keys(x.plan.changes).length)
      const entry = (x: typeof items[number]) => ({ personId: x.p.id, object: 'contact' as const, hubspotId: x.plan.hubspotId, action: 'update' as const, changes: x.plan.changes })
      const ok = (x: typeof items[number]) => done.push({ p: x.p, hubspotId: x.plan.hubspotId, action: x.plan.action as 'update' | 'same', link: !x.plan.hasCompany, otherEmail: x.plan.otherEmail, bounced: x.plan.bounced })
      items.filter(x => !real.includes(x)).forEach(ok)
      if (!real.length) return
      const takeBack = await store.log(real.map(entry))
      const r = await call('POST', '/crm/v3/objects/contacts/batch/update', { inputs: real.map(x => ({ id: x.plan.hubspotId, properties: plain(x.plan.changes) })) })
      if (r.status === 200 || r.status === 201) { real.forEach(ok); return }
      if (r.status === 429 || r.status >= 500) throw r.status === 429 ? new RateLimited('HubSpot') : new Error(`HubSpot failed (${r.status})`)
      // One bad value refuses the whole batch, so go one by one: only the bad ones fail.
      await takeBack()
      for (const x of real) {
        const undo = await store.log([entry(x)]), one = await call('PATCH', `/crm/v3/objects/contacts/${x.plan.hubspotId}`, { properties: plain(x.plan.changes) })
        if (one.status < 300) ok(x)
        else if (one.status === 429) throw new RateLimited('HubSpot')
        else { await undo(); fail(x.p, `HubSpot refused the update: ${one.body?.message ?? one.status}`) }
      }
    }
    const made = async (p: Outgoing, hubspotId: string, changes: Changes) => { await store.log([{ personId: p.id, object: 'contact', hubspotId, action: 'create', changes }]); done.push({ p, hubspotId, action: 'create', link: true }) }

    const fresh = going.flatMap(p => { const a = plans.get(p.id)!; return a.action === 'create' ? [{ p, changes: a.changes }] : [] }), late: Outgoing[] = []
    if (fresh.length) {
      const r = await call('POST', '/crm/v3/objects/contacts/batch/create', { inputs: fresh.map(x => ({ properties: plain(x.changes) })) })
      if (r.status === 429) throw new RateLimited('HubSpot')
      if (r.status >= 500) throw new Error(`HubSpot failed (${r.status})`)
      if (r.status === 200 || r.status === 201) {
        const id = new Map((r.body.results as Rec[]).map(x => [String(x.properties.email).toLowerCase(), x.id]))
        for (const x of fresh) { const h = id.get(x.p.email); if (h) await made(x.p, h, x.changes); else fail(x.p, 'HubSpot did not confirm this contact') }
      } else for (const x of fresh) {
        const one = await call('POST', '/crm/v3/objects/contacts', { properties: plain(x.changes) })
        if (one.status < 300) await made(x.p, String(one.body.id), x.changes)
        else if (one.status === 429) throw new RateLimited('HubSpot')
        // The address is another contact's second email: that contact is this person.
        else if (one.status === 409 && /Existing ID:\s*(\d+)/i.test(String(one.body?.message))) late.push({ ...x.p, id: `${x.p.id}|${/Existing ID:\s*(\d+)/i.exec(one.body.message)![1]}` })
        else fail(x.p, `HubSpot refused the contact: ${one.body?.message ?? one.status}`)
      }
    }
    await update(going.flatMap(p => { const a = plans.get(p.id)!; return a.action === 'update' || a.action === 'same' ? [{ p, plan: a }] : [] }))
    if (late.length) {
      const recs = new Map((await readContacts(late.map(p => p.id.split('|')[1]))).map(r => [r.id, r]))
      const again: Parameters<typeof update>[0] = []
      for (const x of late) {
        const [id, hid] = x.id.split('|'), p = { ...x, id }, r = recs.get(hid), why = r && blockedWhy(r.properties)
        if (!r) { fail(p, 'HubSpot says this contact exists, but it could not be read'); continue }
        if (why) { results.push({ id, hubspotId: hid, action: 'skip', why }); continue }
        again.push({ p, plan: against(p, r) })
      }
      await update(again)
    }

    const links = done.filter(d => d.link && company.has(d.p.company.domain))
    if (links.length) {
      const path = '/crm/v4/associations/contacts/companies/batch/associate/default', body = (some: typeof links) => ({ inputs: some.map(d => ({ from: { id: d.hubspotId }, to: { id: company.get(d.p.company.domain) } })) })
      const all = await call('POST', path, body(links))
      if (all.status === 429) throw new RateLimited('HubSpot')
      if (all.status >= 500) throw new Error(`HubSpot failed (${all.status})`)
      // One company deleted a moment ago refuses the whole batch.
      if (all.status >= 300) for (const d of links) { const one = await call('POST', path, body([d])); if (one.status === 429) throw new RateLimited('HubSpot'); if (one.status >= 300) { done.splice(done.indexOf(d), 1); fail(d.p, `HubSpot did not link the company: ${one.body?.message ?? one.status}`) } }
    }
    for (const list of ['ready', 'risky'] as const) {
      const ids = [...new Set(done.filter(d => (d.otherEmail || d.bounced ? 'risky' : d.p.list) === list).map(d => d.hubspotId))]
      if (ids.length) await must('PUT', `/crm/v3/lists/${lists[list]}/memberships/add`, ids)
    }
    results.push(...done.map(d => ({ id: d.p.id, hubspotId: d.hubspotId, companyId: company.get(d.p.company.domain), action: d.action, ...(d.bounced ? { bounced: true, why: BOUNCED } : {}) })))
    return results
  }

  /** A contact list with this name. If the name is taken by something else, the request number is added. */
  async function makeList(name: string, number: number): Promise<string> {
    for (const n of [name, `${name} (request ${number})`]) {
      const r = await call('POST', '/crm/v3/lists', { name: n, objectTypeId: '0-1', processingType: 'MANUAL' })
      if (r.status < 300) return String(r.body.list?.listId ?? r.body.listId)
      if (r.status === 429) throw new RateLimited('HubSpot')
      if (r.status !== 400 && r.status !== 409) throw new Error(`HubSpot could not create the list (${r.status}): ${String(r.body?.message ?? '').slice(0, 200)}`)
    }
    // Both names exist, so the numbered one was made by an earlier try of this very request.
    const r = await must('GET', `/crm/v3/lists/object-type-id/0-1/name/${encodeURIComponent(`${name} (request ${number})`)}`)
    return String(r.list?.listId ?? r.listId)
  }

  /** Puts back the values we replaced, but only where nobody has changed them since. */
  async function restore(object: 'contact' | 'company', entries: { hubspotId: string; changes: Changes }[]): Promise<void> {
    for (const e of entries) {
      const props = Object.keys(e.changes).filter(p => p !== 'email' && p !== 'domain'), type = object === 'contact' ? 'contacts' : 'companies'
      const r = await call('GET', `/crm/v3/objects/${type}/${e.hubspotId}?properties=${props.join(',')}`)
      if (r.status === 404) continue
      if (r.status === 429) throw new RateLimited('HubSpot')
      if (r.status >= 300) throw new Error(`HubSpot failed (${r.status})`)
      const back = Object.fromEntries(props.filter(p => (r.body.properties[p] ?? null) === e.changes[p].new).map(p => [p, e.changes[p].old ?? '']))
      if (Object.keys(back).length) await must('PATCH', `/crm/v3/objects/${type}/${e.hubspotId}`, { properties: back })
    }
  }
  async function listExists(id: string): Promise<boolean> {
    const r = await call('GET', `/crm/v3/lists/${id}`)
    if (r.status === 404) return false
    if (r.status === 429) throw new RateLimited('HubSpot')
    if (r.status >= 300) throw new Error(`HubSpot failed (${r.status})`)
    return !r.body?.list?.deletedAt
  }
  const removeFromList = (list: string, ids: string[]) => must('PUT', `/crm/v3/lists/${list}/memberships/remove`, ids)
  return { plan, send, makeList, listExists, restore, removeFromList }
}

/** The definitions of the mapped fields: HubSpot's type and choices. */
export async function readDefs(call: HubSpotCall, mapping: Mapping) {
  const one = async (object: 'contact' | 'company') => {
    const names = [...new Set((object === 'contact' ? CONTACT_FIELDS : COMPANY_FIELDS).map(f => propertyFor(object, f, mapping)).filter((p): p is string => !!p))]
    const r = await call('POST', `/crm/v3/properties/${object === 'contact' ? 'contacts' : 'companies'}/batch/read`, { archived: false, inputs: names.map(name => ({ name })) })
    if (r.status === 429) throw new RateLimited('HubSpot')
    if (r.status >= 300) throw new Error(`HubSpot fields could not be read (${r.status})`)
    return Object.fromEntries((r.body.results as (PropertyDef & { name: string })[]).map(p => [p.name, { type: p.type, fieldType: p.fieldType, options: p.options ?? [] }])) as Record<string, PropertyDef>
  }
  const [contact, company] = await Promise.all([one('contact'), one('company')])
  return { contact, company }
}
