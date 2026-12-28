/* Turns the unpacked Lovable tables into files ready to load into the ld_ tables (PRD 9.2), plus a before/after count.
   Reads and writes only the export folder, which holds personal data and stays outside git. Loads nothing itself:
     node scripts/smart-data/unpack-lovable-backup.mjs <backup> <export>/tables
     npx tsx scripts/smart-data/import-lovable.ts <export>
     cd <export>/import && psql "$URL" -v ON_ERROR_STOP=1 -f load.sql
   IDs come from the old records, so loading twice adds nothing. Soult is left out. Nothing goes to HubSpot. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { linkedinKey, linkedinUrl, isBrokenLinkedin, nameKey, emailOf, domainOf, phoneOf } from '../../app/lib/smart-data/normalize'
import { categoryName, checkerStatus, cautious, importedEmail, namesFit, recordedStatus, websiteConfirmed, type Check } from '../../app/lib/smart-data/import-rules'

const root = process.argv[2]
if (!root) throw new Error('Give the export folder')
const out = path.join(root, 'import')
fs.mkdirSync(out, { recursive: true, mode: 0o700 })

type Row = Record<string, string | null>
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ESC: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v' }
const unescape = (s: string) => (s === '\\N' ? null : s.includes('\\') ? s.replace(/\\(.)/g, (_, c: string) => ESC[c] ?? c) : s)
/* Split on newline only: these files also hold other line separators inside values, which readline would break on. */
async function* read(table: string): AsyncGenerator<Row> {
  const cols: string[] = JSON.parse(fs.readFileSync(path.join(root, 'tables', `${table}.columns.json`), 'utf8'))
  let rest = ''
  for await (const chunk of fs.createReadStream(path.join(root, 'tables', `${table}.copy`), { encoding: 'utf8', highWaterMark: 1 << 20 })) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()!
    for (const l of lines) {
      const v = l.split('\t')
      if (v.length !== cols.length) throw new Error(`${table}: a row has ${v.length} columns, not ${cols.length}`)
      yield Object.fromEntries(cols.map((c, i) => [c, unescape(v[i])]))
    }
  }
  if (rest) throw new Error(`${table} is cut short`)
}
const props = (r: Row): Json => JSON.parse(r.property_values || '{}')
const text = (v: unknown): string | null => { const s = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\0/g, '').trim() : ''; return s || null }
const uuid = (s: string) => { const h = createHash('md5').update(`smart-data-import:${s}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}` }
const newest = (...d: (string | null | undefined)[]) => d.filter((x): x is string => !!x).sort().at(-1) ?? null
const compact = (o: Json) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)))
const first = <T,>(xs: Iterable<T | null | undefined>): T | null => { for (const x of xs) if (x) return x; return null }
const add = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }

/* Postgres COPY text */
type Cell = string | number | boolean | null | undefined | string[] | Json
const cell = (v: Cell): string => {
  if (v === null || v === undefined) return '\\N'
  const s = Array.isArray(v) ? `{${v.map(x => `"${String(x).replace(/["\\]/g, '\\$&')}"`).join(',')}}` : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
}
const loads: { table: string; cols: string[] }[] = []
function writer(table: string, cols: string[]) {
  const fd = fs.openSync(path.join(out, `${table}.copy`), 'w', 0o600)
  let buf: string[] = [], n = 0
  loads.push({ table, cols })
  const flush = () => { fs.writeSync(fd, buf.join('')); buf = [] }
  return { row(o: Record<string, Cell>) { buf.push(cols.map(c => cell(o[c])).join('\t') + '\n'); n++; if (buf.length >= 5000) flush() }, end() { flush(); fs.closeSync(fd); return n } }
}
const report: Json = { before: {}, after: {}, merged: {}, notes: {} }
const note = (k: string, n = 1) => { report.notes[k] = (report.notes[k] ?? 0) + n }

async function main() {
  // People: match old users to staff by email.
  const staff: { id: string; email: string | null; name: string; department: string | null; is_active: boolean; account_type: string }[] = JSON.parse(fs.readFileSync(path.join(root, 'staff.json'), 'utf8'))
  const staffByEmail = new Map(staff.map(s => [s.email?.toLowerCase(), s]))
  const rolesOf = new Map<string, string[]>()
  for await (const r of read('user_roles')) add(rolesOf, r.user_id!, r.role_name!)
  const staffOfUser = new Map<string, string>(), soult = new Set<string>(), unmatched: string[] = [], lookupRole: string[] = []
  for await (const p of read('profiles')) {
    const roles = rolesOf.get(p.id!) ?? []
    if (/soult/i.test(p.email!) || roles.includes('soult_user')) { soult.add(p.id!); continue }
    const s = staffByEmail.get(p.email!.toLowerCase())
    if (s) staffOfUser.set(p.id!, s.id)
    if (s?.is_active && s.account_type === 'internal') { if (s.department !== 'Marketing') lookupRole.push(s.id) }
    else unmatched.push(`${p.first_name ?? ''} ${p.last_name ?? ''} <${p.email}>`)
  }

  // Categories: Lovable's live list, with HubSpot's exact values and HubSpot's L1.
  const hub: Json = JSON.parse(fs.readFileSync(path.join(root, 'hubspot-categories.json'), 'utf8'))
  const usage: Record<string, Record<string, number>> = JSON.parse(fs.readFileSync(path.join(root, 'hubspot-l2-l1-usage.json'), 'utf8'))
  const l1Fallback: Record<string, string> = JSON.parse(fs.readFileSync(path.join(__dirname, 'l1-to-hubspot.json'), 'utf8'))
  const hubL2 = new Map<string, string>(hub['contacts.sub_industry_l2'].options.flatMap((o: Json) => [[nameKey(o.label), o.value], [nameKey(o.value), o.value]]))
  const hubL1 = new Set<string>(hub['contacts.industry_sector_l1'].options.map((o: Json) => o.value))
  const l1Name = new Map<string, string>(), l2ByKey = new Map<string, string>()
  for await (const r of read('l1_categories')) l1Name.set(r.id!, r.name!)
  const cats = writer('ld_categories', ['id', 'l1', 'l2', 'hubspot_l2'])
  const catTable: string[] = ['L2\tL1 in Smart Data\tL1 proposed (HubSpot)\tWhy\tIn HubSpot']
  report.before.l2 = 0
  for await (const r of read('l2_classifications')) {
    report.before.l2++
    const l2 = categoryName(r.name!), key = nameKey(l2)
    if (l2ByKey.has(key)) continue
    const old = l1Name.get(r.l1_id!) ?? 'Others', value = hubL2.get(key) ?? null
    const seen = Object.entries(usage[value ?? ''] ?? {}).sort((a, b) => b[1] - a[1]), total = seen.reduce((n, x) => n + x[1], 0)
    const clear = total >= 5 && seen[0][1] / total >= 0.8 && hubL1.has(seen[0][0])
    const l1 = clear ? seen[0][0] : l1Fallback[old] ?? (hubL1.has(old) ? old : null)
    if (!l1 || !hubL1.has(l1)) throw new Error(`No HubSpot L1 for ${old}`)
    l2ByKey.set(key, l2)
    cats.row({ id: uuid(`l2:${key}`), l1, l2, hubspot_l2: value })
    catTable.push([l2, old, l1, clear ? `used by ${Math.round(100 * seen[0][1] / total)}% of ${total} HubSpot records` : 'closest match', value ? 'yes' : 'NO'].join('\t'))
  }
  report.after.l2 = cats.end()
  fs.writeFileSync(path.join(root, 'category-proposal.tsv'), catTable.join('\n'), { mode: 0o600 })
  const l2Of = (v: unknown) => [...new Set(String(v ?? '').split(';').map(s => s.trim()).filter(Boolean).flatMap(s => { const m = l2ByKey.get(nameKey(categoryName(s))); if (!m) note('L2 values not on the category list, left out'); return m ? [m] : [] }))]

  // Companies
  interface Company { id: string; name: string; domain: string | null; website: string | null; country: string | null; industry: string | null; size: string | null; l2: string[]; enriched: string | null; created: string; updated: string; extra: Json; source: string; legacy: string | null }
  const companyExtra = (p: Json) => compact({ city: text(p.companyCity), state: text(p.companyState), address: text(p.companyAddress), phone: phoneOf(p.companyPhone), linkedin: text(p.companyLinkedinUrl), keywords: text(p.keywords), technologies: Array.isArray(p.technologies) ? p.technologies : text(p.technologies), founded: text(p.foundedYear), revenue: text(p.annualRevenue), funding: text(p.totalFunding), latest_funding: text(p.latestFunding), facebook: text(p.facebookUrl), twitter: text(p.twitterUrl) })
  const sure: Company[] = [], unsure: Company[] = []
  report.before.companies = 0
  for await (const r of read('company_records')) {
    report.before.companies++
    const p = props(r), domain = domainOf(r.domain), ok = websiteConfirmed(p.websiteFinderConfidence, p.websiteFinderSource) && !!domain
    const c: Company = { id: r.id!, name: text(r.name) ?? r.domain!, domain, website: text(r.website), country: text(p.companyCountry), industry: text(p.industry), size: text(p.employees), l2: l2Of(p.subIndustryL2), enriched: r.last_enriched_at, created: r.created_at!, updated: r.updated_at!, extra: companyExtra(p), source: 'smart_data', legacy: r.id }
    ;(ok ? sure : unsure).push(c)
  }
  // A guessed website is confirmed when someone at the company has a deliverable address on it.
  const contactRows: { r: Row; p: Json }[] = [], provenBy = new Map<string, Set<string>>()
  for await (const r of read('contact_records')) {
    const p = props(r); contactRows.push({ r, p })
    const s = recordedStatus(p.zbStatus), d = emailOf(p.email)?.split('@')[1]
    if (d && r.company_record_id && (s === 'good' || s === 'risky')) { const set = provenBy.get(r.company_record_id) ?? new Set(); set.add(d); provenBy.set(r.company_record_id, set) }
  }
  report.before.contacts = contactRows.length
  const companies = new Map<string, Company>(), byDomain = new Map<string, Company>(), byName = new Map<string, Company[]>(), companyNow = new Map<string, string>()
  const mergeCompany = (keep: Company, c: Company) => {
    const newer = (c.enriched ?? '') > (keep.enriched ?? '')
    const [a, b] = newer ? [c, keep] : [keep, c]
    Object.assign(keep, { name: a.name, website: a.website ?? b.website, country: a.country ?? b.country, industry: a.industry ?? b.industry, size: a.size ?? b.size, l2: a.l2.length ? a.l2 : b.l2, extra: { ...b.extra, ...a.extra }, enriched: newest(keep.enriched, c.enriched), updated: newest(keep.updated, c.updated)!, created: [keep.created, c.created].sort()[0] })
  }
  const keepCompany = (c: Company) => { companies.set(c.id, c); companyNow.set(c.id, c.id); if (c.domain) byDomain.set(c.domain, c); add(byName, nameKey(c.name), c) }
  for (const c of sure.sort((a, b) => a.created.localeCompare(b.created))) {
    const twin = byDomain.get(c.domain!)
    if (twin) { mergeCompany(twin, c); companyNow.set(c.id, twin.id); report.merged.companies = (report.merged.companies ?? 0) + 1 } else keepCompany(c)
  }
  const unsureTwin = new Map<string, Company>()
  for (const c of unsure.sort((a, b) => a.created.localeCompare(b.created))) {
    const guess = c.domain, twin = guess ? byDomain.get(guess) : undefined
    if (twin && namesFit(twin.name, c.name)) { mergeCompany(twin, c); companyNow.set(c.id, twin.id); report.merged.companies = (report.merged.companies ?? 0) + 1; continue }
    if (guess && !twin && provenBy.get(c.id)?.has(guess)) { note('guessed websites confirmed by a deliverable email'); keepCompany(c); continue }
    const k = `${nameKey(c.name)}|${guess}`, same = unsureTwin.get(k)
    c.domain = null; c.website = null
    if (guess) { c.extra.unconfirmed_website = guess; note('guessed websites kept aside, not used') }
    if (same) { mergeCompany(same, c); companyNow.set(c.id, same.id); report.merged.companies = (report.merged.companies ?? 0) + 1 } else { unsureTwin.set(k, c); keepCompany(c) }
  }

  // Email checks with their true dates
  const checks = new Map<string, Check>()
  for await (const r of read('research_cache')) if (r.cache_type === 'email_verifier') {
    const v = JSON.parse(r.result_data ?? '{}'), e = emailOf(v.email)
    if (!e) continue
    const c = { status: checkerStatus(v.status, v.subStatus), at: text(v.verifiedAt) ?? r.researched_at }
    const had = checks.get(e)
    if (!had || (c.at ?? '') > (had.at ?? '')) checks.set(e, c)
  }

  // Contacts: same LinkedIn link, same Apollo person or same email is one person; then same name and company when nothing disagrees.
  interface C { r: Row; p: Json; id: string; key: string | null; raw: string; broken: boolean; email: string | null; name: string; apollo: string | null; company: string }
  const cs: C[] = contactRows.map(({ r, p }) => ({ r, p, id: r.id!, key: linkedinKey(r.linkedin_url) ?? linkedinKey(p.personLinkedinUrl), raw: (r.linkedin_url!.match(/\/in\/([^/?#]+)/)?.[1] ?? r.linkedin_url!).toLowerCase(), broken: isBrokenLinkedin(r.linkedin_url), email: emailOf(p.email), name: nameKey(`${p.firstName ?? ''} ${p.lastName ?? ''}`), apollo: text(p.apollo_person_id), company: nameKey(p.companyName) }))
  const parent = new Map(cs.map(c => [c.id, c.id])), byId = new Map(cs.map(c => [c.id, c]))
  const rootOf = (x: string): string => { let y = x; while (parent.get(y) !== y) y = parent.get(y)!; let z = x; while (parent.get(z) !== y) { const n = parent.get(z)!; parent.set(z, y); z = n } return y }
  const review: string[] = ['Why\tName A\tCompany A\tLinkedIn A\tName B\tCompany B\tLinkedIn B']
  const suggest = (why: string, a: C, b: C) => { note('possible duplicates left for a person to decide'); review.push([why, a.name, a.company, a.r.linkedin_url, b.name, b.company, b.r.linkedin_url].join('\t')) }
  function join(label: string, key: (c: C) => string | null, fits: (a: C, b: C) => boolean) {
    const seen = new Map<string, C>()
    report.merged[label] = 0
    for (const c of cs) {
      const k = key(c)
      if (!k) continue
      const o = seen.get(k)
      if (!o) { seen.set(k, c); continue }
      if (rootOf(o.id) === rootOf(c.id)) continue
      if (fits(o, c)) { parent.set(rootOf(c.id), rootOf(o.id)); report.merged[label]++ } else suggest(label, o, c)
    }
  }
  const sameName = (a: C, b: C) => namesFit(a.name, b.name)
  join('contacts, same LinkedIn link', c => c.key ?? c.raw, () => true)
  join('contacts, same Apollo person', c => c.apollo, sameName)
  join('contacts, same email', c => c.email, sameName)
  const groups = () => { const g = new Map<string, C[]>(); for (const c of cs) add(g, rootOf(c.id), c); return g }
  const g1 = groups()
  join('contacts, same name and company', c => (c.name.includes(' ') && c.company ? `${c.name}|${c.company}` : null), (a, b) => {
    const all = [...g1.get(rootOf(a.id)) ?? [a], ...g1.get(rootOf(b.id)) ?? [b]], distinct = (f: (c: C) => string | null) => new Set(all.map(f).filter(Boolean)).size
    return distinct(c => c.key) <= 1 && distinct(c => c.email) <= 1 && distinct(c => c.apollo) <= 1
  })

  // Paid phone numbers, with type, date and do-not-call from Apollo's own replies
  interface Phone { phone: string; kind: string | null; dnc: boolean; source: string; at: string | null }
  const revealed = new Map<string, Phone[]>()
  report.before.phoneReveals = 0
  for await (const r of read('apollo_phone_reveals')) {
    report.before.phoneReveals++
    const raw = JSON.parse(r.raw_payload || '{}'), detail = new Map<string, Json>()
    for (const n of raw?.people?.[0]?.phone_numbers ?? []) { const p = phoneOf(n.sanitized_number ?? n.raw_number); if (p) detail.set(p, n) }
    const list = [...new Set([...detail.keys(), ...(JSON.parse(r.phones || '[]') as string[]).map(phoneOf)])].filter((x): x is string => !!x)
    for (const phone of list) {
      const n = detail.get(phone), v: Phone = { phone, kind: n?.type_cd ?? null, dnc: n?.dnc_status_cd === 'found', source: 'apollo', at: r.fulfilled_at ?? r.requested_at }
      for (const k of [r.contact_record_id && `id:${r.contact_record_id}`, linkedinKey(r.linkedin_url) && `li:${linkedinKey(r.linkedin_url)}`, r.apollo_person_id && `ap:${r.apollo_person_id}`]) if (k) add(revealed, k, v)
    }
  }

  // Write contacts
  const contacts = writer('ld_contacts', ['id', 'first_name', 'last_name', 'full_name', 'name_key', 'job_title', 'seniority', 'company_id', 'linkedin_url', 'linkedin_key', 'country', 'city', 'apollo_person_id', 'tags', 'extra', 'source', 'legacy_id', 'enriched_at', 'last_used_at', 'created_at', 'updated_at'])
  const emails = writer('ld_emails', ['id', 'contact_id', 'email', 'status', 'source', 'checked_at', 'checks'])
  const phones = writer('ld_phones', ['id', 'contact_id', 'phone', 'kind', 'do_not_call', 'source', 'checked_at'])
  const TAGS: Record<string, string> = { delegateTarget: 'delegate', bespokeDelegateTarget: 'bespoke delegate', vendorTarget: 'vendor', investorTarget: 'investor', speakerTarget: 'speaker', partnershipTarget: 'partner', mediaTarget: 'media' }
  const contactByKey = new Map<string, string>(), contactByRaw = new Map<string, string>(), contactByEmail = new Map<string, string>()
  const emailTally: Record<string, number> = {}
  let reused = 0
  const seniority = (v: unknown) => text(v)?.toLowerCase().replace(/[^a-z]+/g, '_') ?? null
  const linked = new Map<string, Json[]>()

  for (const [id, group] of groups()) {
    group.sort((a, b) => (b.r.last_enriched_at ?? '').localeCompare(a.r.last_enriched_at ?? '') || (b.r.updated_at ?? '').localeCompare(a.r.updated_at ?? ''))
    const pick = (f: (c: C) => string | null) => first(group.map(f))
    const named = group.find(c => text(c.p.firstName) && text(c.p.lastName)) ?? group.find(c => text(c.p.firstName) || text(c.p.lastName))
    const firstName = text(named?.p.firstName), lastName = text(named?.p.lastName)
    const title = (c: C) => (c.p.title && typeof c.p.title === 'object' ? c.p.title : { title: c.p.title, seniority: c.p.seniority }) as Json
    const key = pick(c => c.key)

    // Company: the linked record, else its confirmed website, else the only company of that name, else a new one.
    let companyId: string | null = null
    for (const c of group) {
      companyId = (c.r.company_record_id && companyNow.get(c.r.company_record_id)) || (domainOf(c.p.website) && byDomain.get(domainOf(c.p.website)!)?.id) || null
      if (companyId) break
    }
    if (!companyId) {
      const src = group.find(c => text(c.p.companyName))
      if (src) {
        const k = nameKey(src.p.companyName), same = byName.get(k) ?? []
        if (k && same.length === 1) companyId = same[0].id
        else if (k && same.length === 0) {
          const c: Company = { id: uuid(`company:${k}`), name: text(src.p.companyName)!, domain: null, website: null, country: null, industry: null, size: null, l2: [], enriched: src.r.last_enriched_at, created: src.r.created_at!, updated: src.r.updated_at!, extra: {}, source: 'smart_data', legacy: null }
          keepCompany(c); companyId = c.id; note('companies created from a name on a contact')
        } else note('contacts whose company name fits more than one company, left unlinked')
      }
    }
    if (companyId) for (const c of group) if (companyNow.get(c.r.company_record_id ?? '') === companyId || nameKey(c.p.companyName) === nameKey(companies.get(companyId)!.name)) add(linked, companyId, c.p)

    const tags = [...new Set(group.flatMap(c => Object.entries(TAGS).flatMap(([f, label]) => (Array.isArray(c.p[f]) ? c.p[f] : c.p[f] ? [c.p[f]] : []).map((x: unknown) => text(x)).filter((x: string | null): x is string => !!x).map((x: string) => `${label}: ${x}`))))]
    const otherLinks = [...new Set(group.map(c => c.key).filter((k): k is string => !!k && k !== key))].map(linkedinUrl)
    if (!key) note('contacts whose LinkedIn link lost its capitals and no longer opens')
    const full = `${firstName ?? ''} ${lastName ?? ''}`.trim()
    const enriched = newest(...group.map(c => c.r.last_enriched_at)), updated = newest(...group.map(c => c.r.updated_at))!
    contacts.row({
      id, first_name: firstName, last_name: lastName, full_name: full, name_key: nameKey(full), job_title: pick(c => text(title(c).title)), seniority: pick(c => seniority(title(c).seniority)),
      company_id: companyId, linkedin_url: key && linkedinUrl(key), linkedin_key: key, country: pick(c => text(c.p.contactCountry)), city: pick(c => text(c.p.contactCity)), apollo_person_id: pick(c => c.apollo),
      tags, extra: compact({ state: pick(c => text(c.p.contactState)), departments: pick(c => text(c.p.departments)), other_links: otherLinks, broken_linkedin: key ? null : group[0].r.linkedin_url }),
      source: 'smart_data', legacy_id: id, enriched_at: enriched, last_used_at: newest(enriched, updated)!, created_at: group.map(c => c.r.created_at!).sort()[0], updated_at: updated,
    })
    for (const c of group) { if (c.key) contactByKey.set(c.key, id); contactByRaw.set(c.raw, id) }

    const found = new Map<string, Check>()
    for (const c of group) for (const [f, main] of [['email', true], ['email2', false]] as const) {
      const e = emailOf(c.p[f])
      if (!e) { if (text(c.p[f])) note('email values that are not an address, left out'); continue }
      const a = main ? recordedStatus(c.p.zbStatus) : null, b = main ? recordedStatus(c.p.emailVerificationStatus) : null
      const status = a && b ? cautious(a, b) : a ?? b
      const v = importedEmail(status ? { status, at: c.r.last_enriched_at } : null, checks.get(e) ?? null), had = found.get(e)
      if (!had || (had.at ?? '') < (v.at ?? '')) found.set(e, v)
    }
    for (const [email, v] of found) {
      emails.row({ id: uuid(`email:${id}:${email}`), contact_id: id, email, status: v.status, source: 'smart_data', checked_at: v.at, checks: v.at ? 1 : 0 })
      emailTally[v.status] = (emailTally[v.status] ?? 0) + 1
      if ((v.status === 'good' || v.status === 'risky') && v.at && Date.parse(v.at) > Date.now() - 90 * 864e5) reused++
      if (!contactByEmail.has(email)) contactByEmail.set(email, id)
    }

    const nums = new Map<string, Phone>()
    const keep = (v: Phone) => { const had = nums.get(v.phone); if (!had) nums.set(v.phone, { ...v }); else { had.dnc ||= v.dnc; had.kind ??= v.kind; had.at = newest(had.at, v.at) } }
    for (const c of group) for (const k of [`id:${c.id}`, c.key && `li:${c.key}`, c.apollo && `ap:${c.apollo}`]) if (k) (revealed.get(k) ?? []).forEach(keep)
    for (const c of group) for (const i of [1, 2, 3, 4]) {
      const v = text(c.p[`phoneNumber${i}`]), phone = phoneOf(v)
      if (phone) keep({ phone, kind: null, dnc: false, source: 'smart_data', at: null }); else if (v) note('phone values that are not a number, left out')
    }
    for (const v of nums.values()) phones.row({ id: uuid(`phone:${id}:${v.phone}`), contact_id: id, phone: v.phone, kind: v.kind, do_not_call: v.dnc, source: v.source, checked_at: v.at })
  }
  report.after.contacts = contacts.end(); report.after.emails = emails.end(); report.after.phones = phones.end(); report.after.emailStatus = emailTally
  report.after['good or risky emails checked in the last 90 days'] = reused

  // Companies last: contacts fill the gaps in them.
  const co = writer('ld_companies', ['id', 'name', 'name_key', 'domain', 'website', 'country', 'industry', 'size_range', 'l2', 'extra', 'source', 'legacy_id', 'enriched_at', 'last_used_at', 'created_at', 'updated_at'])
  for (const c of companies.values()) {
    const ps = linked.get(c.id) ?? [], from = (f: string) => first(ps.map(p => text(p[f])))
    const l2 = c.l2.length ? c.l2 : [...new Set(ps.flatMap(p => l2Of(p.subIndustryL2)))]
    co.row({ id: c.id, name: c.name, name_key: nameKey(c.name), domain: c.domain, website: c.domain ? c.website ?? `https://${c.domain}` : null, country: c.country ?? from('companyCountry'), industry: c.industry ?? from('industry'), size_range: c.size ?? from('employees'), l2, extra: { ...compact(Object.assign({}, ...ps.slice().reverse().map(companyExtra))), ...c.extra }, source: c.source, legacy_id: c.legacy, enriched_at: c.enriched, last_used_at: newest(c.enriched, c.updated)!, created_at: c.created, updated_at: c.updated })
  }
  report.after.companies = co.end()

  // Lookup history. The old app marked every lookup complete, even with nothing found, so no result is claimed.
  const lookups = writer('ld_lookups', ['id', 'staff_id', 'input', 'contact_id', 'created_at'])
  report.before.lookups = 0
  const contactOf = (url: string | null) => { const k = linkedinKey(url); return (k && contactByKey.get(k)) || contactByRaw.get((url?.match(/\/in\/([^/?#]+)/)?.[1] ?? '').toLowerCase()) || null }
  for await (const r of read('extractions')) {
    if (r.source_type !== 'smart_lookup') continue
    report.before.lookups++
    if (soult.has(r.user_id!)) { note('Soult lookups left out'); continue }
    const staffId = staffOfUser.get(r.user_id!) ?? staffByEmail.get(r.user_email?.toLowerCase() ?? '')?.id ?? null
    if (!staffId) note('lookups by people with no staff record (kept without a name)')
    lookups.row({ id: r.id, staff_id: staffId, input: { linkedinUrl: r.source_name, imported: true }, contact_id: contactOf(r.source_name), created_at: r.created_at })
  }
  report.after.lookups = lookups.end()

  // Credit log. The old app logged fixed amounts, so every figure is marked as an estimate.
  const credit = writer('ld_credit_log', ['id', 'provider', 'operation', 'call_key', 'status', 'credits', 'estimated', 'staff_id', 'contact_id', 'created_at', 'finished_at'])
  report.before.creditLog = 0
  for await (const r of read('contact_enrichment_costs')) {
    report.before.creditLog++
    if (r.tool === 'soult_lookup' || soult.has(r.user_id ?? '')) { note('Soult credit rows left out'); continue }
    const email = emailOf(JSON.parse(r.metadata || '{}').email)
    credit.row({ id: r.id, provider: r.provider, operation: r.operation, call_key: `lovable:${r.id}`, status: 'ok', credits: r.credits, estimated: true, staff_id: staffOfUser.get(r.user_id ?? '') ?? null, contact_id: contactOf(r.linkedin_url) ?? (email && contactByEmail.get(email)) ?? null, created_at: r.created_at, finished_at: r.created_at })
  }
  report.after.creditLog = credit.end()

  const roles = writer('ld_roles', ['staff_id', 'role'])
  for (const id of new Set(lookupRole)) roles.row({ staff_id: id, role: 'lookup' })
  report.after.lookupUsers = roles.end()
  report.unmatchedUsers = unmatched

  const order = ['ld_categories', 'ld_companies', 'ld_contacts', 'ld_emails', 'ld_phones', 'ld_lookups', 'ld_credit_log', 'ld_roles']
  const sql = order.map(t => { const l = loads.find(x => x.table === t)!, cols = l.cols.join(', '); return `create temp table tmp_${t} on commit drop as select ${cols} from ${t} with no data;\n\\copy tmp_${t} (${cols}) from '${t}.copy'\ninsert into ${t} (${cols}) select ${cols} from tmp_${t} on conflict do nothing;` })
  fs.writeFileSync(path.join(out, 'load.sql'), `-- Made by scripts/smart-data/import-lovable.ts. All or nothing; safe to run twice.\n\\set ON_ERROR_STOP on\nbegin;\nset local statement_timeout = 0;\n${sql.join('\n')}\ncommit;\n${order.map(t => `select '${t}' as "table", count(*) from ${t};`).join('\n')}\n`, { mode: 0o600 })
  fs.writeFileSync(path.join(root, 'possible-duplicates.tsv'), review.join('\n'), { mode: 0o600 })
  fs.writeFileSync(path.join(root, 'import-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 })
  console.log(JSON.stringify({ ...report, unmatchedUsers: unmatched.length }, null, 2))
}
void main()
