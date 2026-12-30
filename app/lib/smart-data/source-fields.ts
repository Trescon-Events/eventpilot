// What Apollo and Lusha send, and which Smart Data field each piece goes into (Madhu, 30 Dec 2026). Pure.
// The provider's own names are fixed. Which Smart Data field they fill can be changed on the Field mapping page.
export type Of = 'person' | 'company'
export interface SmartField { key: string; label: string; of: Of; /** the name under which it is kept in `extra`; without it the field has its own column */ extra?: string; /** belongs to the job, so it goes when the person changes employer */ job?: true; /** made by a person on the Field mapping page */ own?: true }
export const SMART_FIELDS: SmartField[] = [
  { key: 'jobTitle', label: 'Job title', of: 'person', job: true }, { key: 'seniority', label: 'Seniority', of: 'person', job: true }, { key: 'department', label: 'Department', of: 'person', extra: 'departments', job: true },
  { key: 'country', label: 'Country', of: 'person' }, { key: 'state', label: 'State or region', of: 'person', extra: 'state' }, { key: 'city', label: 'City', of: 'person' }, { key: 'headline', label: 'Headline', of: 'person', extra: 'headline', job: true },
  { key: 'industry', label: 'Industry', of: 'company' }, { key: 'size', label: 'Company size', of: 'company' }, { key: 'companyCountry', label: 'Company country', of: 'company' },
  { key: 'companyState', label: 'Company state or region', of: 'company', extra: 'state' }, { key: 'companyCity', label: 'Company city', of: 'company', extra: 'city' }, { key: 'companyLinkedin', label: 'Company LinkedIn page', of: 'company', extra: 'linkedin' },
  { key: 'description', label: 'Company description', of: 'company', extra: 'description' }, { key: 'founded', label: 'Year founded', of: 'company', extra: 'founded' }, { key: 'revenue', label: 'Yearly revenue', of: 'company', extra: 'revenue' },
  { key: 'funding', label: 'Total funding', of: 'company', extra: 'funding' }, { key: 'keywords', label: 'Keywords', of: 'company', extra: 'keywords' }, { key: 'technologies', label: 'Technologies', of: 'company', extra: 'technologies' },
]
export interface Incoming { key: string; of: Of; /** the provider's name for people, and its place in the answer */ apollo: [string, string] | null; lusha: [string, string] | null; to: string | null; /** used to recognise people and companies, so it cannot be pointed elsewhere */ fixed?: string }
export const INCOMING: Incoming[] = [
  { key: 'firstName', of: 'person', apollo: ['First name', 'first_name'], lusha: ['First name', 'firstName'], to: null, fixed: 'First name' },
  { key: 'lastName', of: 'person', apollo: ['Last name', 'last_name'], lusha: ['Last name', 'lastName'], to: null, fixed: 'Last name' },
  { key: 'email', of: 'person', apollo: ['Email', 'email'], lusha: ['Work email', 'emails'], to: null, fixed: 'Email' },
  { key: 'linkedin', of: 'person', apollo: ['LinkedIn link', 'linkedin_url'], lusha: ['LinkedIn link', 'socialLinks.linkedin'], to: null, fixed: 'LinkedIn link' },
  { key: 'phones', of: 'person', apollo: ['Phone numbers', 'contact.phone_numbers'], lusha: ['Phone numbers', 'phones'], to: null, fixed: 'Phone numbers' },
  { key: 'title', of: 'person', apollo: ['Title', 'title'], lusha: ['Job title', 'jobTitle.title'], to: 'jobTitle' },
  { key: 'seniority', of: 'person', apollo: ['Seniority', 'seniority'], lusha: ['Seniority', 'jobTitle.seniority'], to: 'seniority' },
  { key: 'departments', of: 'person', apollo: ['Departments', 'departments'], lusha: ['Departments', 'jobTitle.departments'], to: 'department' },
  { key: 'country', of: 'person', apollo: ['Country', 'country'], lusha: ['Country', 'location.country'], to: 'country' },
  { key: 'city', of: 'person', apollo: ['City', 'city'], lusha: ['City', 'location.city'], to: 'city' },
  { key: 'state', of: 'person', apollo: ['State', 'state'], lusha: ['State', 'location.state'], to: null },
  { key: 'headline', of: 'person', apollo: ['Headline', 'headline'], lusha: null, to: null },
  { key: 'companyName', of: 'company', apollo: ['Company name', 'organization.name'], lusha: ['Company name', 'company.name'], to: null, fixed: 'Company name' },
  { key: 'companyWebsite', of: 'company', apollo: ['Company website', 'organization.primary_domain'], lusha: ['Company website', 'company.domain'], to: null, fixed: 'Company website' },
  { key: 'companyIndustry', of: 'company', apollo: ['Industry', 'organization.industry'], lusha: ['Industry', 'company.industry'], to: 'industry' },
  { key: 'companyEmployees', of: 'company', apollo: ['Number of employees', 'organization.estimated_num_employees'], lusha: null, to: 'size' },
  { key: 'companyCountry', of: 'company', apollo: ['Company country', 'organization.country'], lusha: null, to: 'companyCountry' },
  { key: 'companyState', of: 'company', apollo: ['Company state', 'organization.state'], lusha: null, to: null },
  { key: 'companyCity', of: 'company', apollo: ['Company city', 'organization.city'], lusha: null, to: null },
  { key: 'companyLinkedin', of: 'company', apollo: ['Company LinkedIn', 'organization.linkedin_url'], lusha: null, to: null },
  { key: 'companyDescription', of: 'company', apollo: ['Short description', 'organization.short_description'], lusha: null, to: null },
  { key: 'companyFounded', of: 'company', apollo: ['Year founded', 'organization.founded_year'], lusha: null, to: null },
  { key: 'companyRevenue', of: 'company', apollo: ['Yearly revenue', 'organization.annual_revenue'], lusha: null, to: null },
  { key: 'companyFunding', of: 'company', apollo: ['Total funding', 'organization.total_funding_printed'], lusha: null, to: null },
  { key: 'companyKeywords', of: 'company', apollo: ['Keywords', 'organization.keywords'], lusha: null, to: null },
  { key: 'functions', of: 'person', apollo: ['Functions', 'functions'], lusha: null, to: null },
  { key: 'subdepartments', of: 'person', apollo: ['Sub-departments', 'subdepartments'], lusha: null, to: null },
  { key: 'companyPhone', of: 'company', apollo: ['Company phone', 'organization.phone'], lusha: null, to: null },
  { key: 'companyAddress', of: 'company', apollo: ['Postal address', 'organization.raw_address'], lusha: null, to: null },
  { key: 'companyFundingStage', of: 'company', apollo: ['Latest funding stage', 'organization.latest_funding_stage'], lusha: null, to: null },
  { key: 'companyTechnologies', of: 'company', apollo: ['Technologies', 'organization.technology_names'], lusha: null, to: null },
]
/** What was changed from the lists above, all in one record:
 *  "title" → Smart Data field, or null for "not kept"; "own.person.my_x" → the name of a Smart Data field someone made;
 *  "path.apollo.title" → where Apollo sends it now, after a rename; "new.in_x" → "apollo|organization.x", a provider field that appeared later;
 *  "ignore.apollo.x" → "yes", a new provider field nobody wants. */
export type Sources = Record<string, string | null>
export const ownFields = (s: Sources): SmartField[] => Object.entries(s).flatMap(([k, label]) => { const m = k.match(/^own\.(person|company)\.(my_\w+)$/); return m && label ? [{ key: m[2], label, of: m[1] as Of, extra: m[2], own: true as const, ...(m[1] === 'person' ? { job: true as const } : {}) }] : [] })
export const allSmart = (s: Sources) => [...SMART_FIELDS, ...ownFields(s)]
/** Without the settings, a field someone made is known by its name only, which is enough to store it. */
export const smartField = (key: string | null | undefined): SmartField | undefined => SMART_FIELDS.find(f => f.key === key) ?? (key && /^my_\w+$/.test(key) ? { key, label: key, of: 'person', extra: key, job: true, own: true } : undefined)
export const sentence = (path: string) => { const w = path.split('.').pop()!.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return w[0].toUpperCase() + w.slice(1) }
export const ofPath = (path: string): Of => /^(organization|company)\./.test(path) ? 'company' : 'person'
export const newKey = (provider: string, path: string) => `in_${provider}_${path.replace(/\W+/g, '_')}`
export const allIncoming = (s: Sources): Incoming[] => [...INCOMING, ...Object.entries(s).flatMap(([k, v]): Incoming[] => {
  const [provider, path] = k.startsWith('new.') ? (v ?? '').split('|') : []
  if (!path || (provider !== 'apollo' && provider !== 'lusha')) return []
  const at: [string, string] = [sentence(path), path]
  return [{ key: k.slice(4), of: ofPath(path), apollo: provider === 'apollo' ? at : null, lusha: provider === 'lusha' ? at : null, to: null }]
})]
/** Where the provider sends it: its usual place, or the one chosen after the provider renamed it. */
export const pathOf = (i: Incoming, provider: 'apollo' | 'lusha', s: Sources): string | null => i[provider] ? s[`path.${provider}.${i.key}`] ?? i[provider][1] : null
export function goesTo(i: Incoming, s: Sources): string | null {
  const to = !i.fixed && i.key in s ? s[i.key] : i.to
  return allSmart(s).some(f => f.key === to && f.of === i.of) ? to : null
}
export const effectiveSources = (s: Sources): Record<string, string | null> => Object.fromEntries(allIncoming(s).filter(i => !i.fixed).map(i => [`source.${i.key}`, goesTo(i, s)]))

/** Why this choice cannot be made, or null. */
export function sourceProblem(key: string, to: string | null, s: Sources): string | null {
  const i = allIncoming(s).find(x => x.key === key), f = allSmart(s).find(x => x.key === to && x.of === i?.of) ?? allSmart(s).find(x => x.key === to)
  if (!i) return 'Unknown field.'
  if (i.fixed) return 'This field is used to recognise people and companies, so it cannot be changed.'
  if (to === null) return null
  if (!f || f.of !== i.of) return 'Choose one of the Smart Data fields in the list.'
  const other = allIncoming(s).find(x => x.key !== key && x.of === i.of && goesTo(x, s) === to)
  return other ? `"${f.label}" is already filled from "${other.apollo?.[0] ?? other.lusha?.[0]}". Set that one to "Not kept" first.` : null
}

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const at = (o: Json, path: string): unknown => path.split('.').reduce<any>((x, k) => x?.[k], o) // eslint-disable-line @typescript-eslint/no-explicit-any
function text(v: unknown): string | null {
  const s = Array.isArray(v) ? v.filter(x => typeof x === 'string' || typeof x === 'number').join(', ') : typeof v === 'string' || typeof v === 'number' ? String(v) : ''
  return s.trim().slice(0, 2000) || null
}
/** After a provider renamed a field that we read by name (such as the email), puts it back where we look for it. */
export function repaired(answer: Json, provider: 'apollo' | 'lusha', s: Sources): Json {
  let out = answer
  for (const i of INCOMING) {
    const usual = i[provider]?.[1], now = pathOf(i, provider, s)
    if (!i.fixed || !usual || !now || now === usual) continue
    const put = (o: Json, [k, ...rest]: string[], v: unknown): Json => ({ ...o, [k]: rest.length ? put(o?.[k] ?? {}, rest, v) : v })
    out = put(out, usual.split('.'), at(answer, now) ?? at(answer, usual))
  }
  return out
}
/** Which fields an answer has, and which of them hold something. Names only, never what is in them. */
const INSIDE = ['organization', 'company', 'jobTitle', 'location', 'socialLinks']
export function shapeOf(answer: Json): { keys: string[]; filled: string[] } {
  const keys: string[] = [], filled: string[] = []
  const look = (o: Json, before: string) => { for (const [k, v] of Object.entries(o)) {
    const path = before + k
    if (!/^[\w.]{1,80}$/.test(path)) continue
    if (!before && INSIDE.includes(k) && v && typeof v === 'object' && !Array.isArray(v)) { look(v, `${k}.`); continue }
    keys.push(path)
    if (text(v) !== null || (Array.isArray(v) && v.length)) filled.push(path)
  } }
  look(answer, '')
  if (Array.isArray(answer.contact?.phone_numbers)) { keys.push('contact.phone_numbers'); if (answer.contact.phone_numbers.length) filled.push('contact.phone_numbers') }
  return { keys: keys.slice(0, 300).sort(), filled: filled.slice(0, 300).sort() }
}
/** The changeable part of a provider's answer, under the names of the Smart Data fields. */
export function spread(answer: Json, provider: 'apollo' | 'lusha', s: Sources): Record<Of, Record<string, string>> {
  const out: Record<Of, Record<string, string>> = { person: {}, company: {} }
  for (const i of allIncoming(s)) {
    const to = goesTo(i, s), from = pathOf(i, provider, s), v = to && from ? text(at(answer, from)) : null
    if (to && v) out[i.of][to] = v
  }
  return out
}
/** The part that is kept in `extra`, under Smart Data's names. */
export const keptOnly = (v: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(v).filter(([k]) => smartField(k)?.extra))
/** The same, under the names used in the record. */
export const extraOf = (kept: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(Object.entries(kept ?? {}).flatMap(([k, v]) => { const e = smartField(k)?.extra; return e && v ? [[e, v]] : [] }))
export const JOB_EXTRA = SMART_FIELDS.filter(f => f.job && f.extra).map(f => f.extra!)
export const withoutJob = (kept: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(Object.entries(kept ?? {}).filter(([k]) => !smartField(k)?.job))

/** Apollo writes "c_suite, master_information_technology". People read "C-Suite, Information Technology". */
export function departmentLabel(v: unknown): string | null {
  const one = (s: string) => /^c[_ -]?suite$/i.test(s) ? 'C-Suite' : /_/.test(s) || s === s.toLowerCase() ? s.replace(/^master_/i, '').replace(/_/g, ' ').replace(/(^|\s)\p{Ll}/gu, x => x.toUpperCase()).replace(/\bAnd\b/g, 'and') : s
  return [...new Set(String(v ?? '').split(',').map(x => x.trim()).filter(Boolean).map(one))].join(', ') || null
}
