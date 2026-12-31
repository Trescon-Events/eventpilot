// Which HubSpot field each detail goes to, and what may happen to a value that is already there (PRD 5.2). Pure.
// The table is shown in Settings and nothing is sent until a module admin has approved it.
import { TARGETS, TARGET_LABEL } from './target-rules'

export type Rule = 'fill' | 'update' | 'add' | 'set'
export const RULE_LABEL: Record<Rule, string> = { fill: 'Only when empty in HubSpot', update: 'When empty, or when ours was checked more recently', add: 'Added to what is there', set: 'Always our latest' }
export interface FieldDef { key: string; label: string; property: string | null; rule: Rule; note?: string; /** one of HubSpot's own fields: shown, and never pointed elsewhere (Madhu, 30 Dec 2026) */ native?: true; /** the Smart Data field it comes from, when the name differs or it is not in the same list */ from?: string; /** not sent until switched on */ off?: true; /** a Smart Data field someone made */ own?: true; /** always sent: without it people could not be found, listed or left alone */ always?: true }

export const CONTACT_FIELDS: FieldDef[] = [
  { key: 'firstName', label: 'First name', property: 'firstname', rule: 'fill', native: true, always: true },
  { key: 'lastName', label: 'Last name', property: 'lastname', rule: 'fill', native: true, always: true },
  { key: 'jobTitle', label: 'Job title', property: 'jobtitle', rule: 'update', native: true },
  { key: 'company', label: 'Company name', property: 'company', rule: 'update', native: true },
  { key: 'website', label: 'Company website', property: 'website', rule: 'update', native: true },
  { key: 'country', label: 'Country', property: 'country', rule: 'update', native: true },
  { key: 'countryList', label: 'Country (the "Country-list" dropdown)', property: 'country_list', rule: 'update', from: 'country', note: 'Left empty when HubSpot has no such country.' },
  { key: 'city', label: 'City', property: 'city', rule: 'fill', native: true },
  { key: 'linkedin', label: 'LinkedIn link', property: 'linkedin', rule: 'fill' },
  { key: 'linkedinNative', label: 'LinkedIn link (HubSpot\'s own field)', property: 'hs_linkedin_url', rule: 'fill', native: true },
  { key: 'l1', label: 'Sector (L1)', property: 'industry_sector_l1', rule: 'fill', note: 'HubSpot allows only one L1 per contact, so an existing one stays.' },
  { key: 'l2', label: 'Sub-sectors (L2)', property: 'sub_industry_l2', rule: 'add' },
  { key: 'industry', label: 'Industry', property: 'industry_field', rule: 'fill' },
  { key: 'seniority', label: 'Seniority', property: 'hs_seniority', rule: 'fill', native: true },
  { key: 'department', label: 'Department', property: 'trescon_department', rule: 'fill' },
  { key: 'state', label: 'State or region', property: 'state', rule: 'fill', native: true, off: true },
  { key: 'headline', label: 'Headline', property: null, rule: 'fill', off: true },
  { key: 'mobile', label: 'Mobile phone', property: 'mobilephone', rule: 'fill', native: true },
  { key: 'phone', label: 'Other phone', property: 'phone', rule: 'fill', native: true },
  // The marketing lists are built on these. Values are added to what is there, never replaced.
  ...TARGETS.map((f): FieldDef => ({ key: `target_${f}`, label: TARGET_LABEL[f], property: f === 'partner' ? 'partnership_target' : `${f}_target`, rule: 'add', always: true, note: 'The target value of the event.' })),
  { key: 'source', label: 'Source', property: 'lead_source', rule: 'add', note: 'Sends "DRT Bulk Upload", an option HubSpot already has.' },
  { key: 'tags', label: 'Event, purpose and request tags', property: null, rule: 'add', always: true, note: 'Needs a new HubSpot field: "Smart Data tags" (multi-line text).' },
  { key: 'emailCheckedOn', label: 'Email checked on', property: null, rule: 'set', always: true, note: 'Needs a new HubSpot field: "Email checked on" (date).' },
  { key: 'enrichedOn', label: 'Details checked on', property: null, rule: 'set', always: true, note: 'Needs a new HubSpot field: "Details checked on" (date).' },
  { key: 'doNotCall', label: 'Do not call', property: null, rule: 'set', always: true, note: 'Needs a new HubSpot field: "Do not call (data provider)" (yes/no). Only ever set to yes.' },
]
export const COMPANY_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Company name', property: 'name', rule: 'fill', native: true, always: true },
  { key: 'domain', label: 'Website domain', property: 'domain', rule: 'fill', native: true, always: true },
  { key: 'country', label: 'Country', property: 'country', rule: 'fill', native: true, from: 'companyCountry' },
  { key: 'size', label: 'Company size', property: 'numberofemployees', rule: 'fill', native: true },
  { key: 'companyState', label: 'Company state or region', property: 'state', rule: 'fill', native: true, off: true },
  { key: 'companyCity', label: 'Company city', property: 'city', rule: 'fill', native: true, off: true },
  { key: 'companyLinkedin', label: 'Company LinkedIn page', property: 'linkedin_company_page', rule: 'fill', native: true, off: true },
  { key: 'description', label: 'Company description', property: 'description', rule: 'fill', native: true, off: true },
  { key: 'founded', label: 'Year founded', property: 'founded_year', rule: 'fill', native: true, off: true },
  { key: 'revenue', label: 'Yearly revenue', property: 'annualrevenue', rule: 'fill', native: true, off: true },
  { key: 'funding', label: 'Total funding', property: null, rule: 'fill', off: true },
  { key: 'keywords', label: 'Keywords', property: null, rule: 'fill', off: true },
  { key: 'technologies', label: 'Technologies', property: null, rule: 'fill', off: true },
  { key: 'l1', label: 'Sector (L1)', property: 'industry_sector', rule: 'fill' },
  { key: 'l2', label: 'Sub-sectors (L2)', property: 'sub_industry_l2', rule: 'add' },
]
/* Never writable from here, whatever the settings say. */
export const NEVER = /^(email|hubspot_owner_id|hubspot_team_id|lifecyclestage|.*lifecycle_?_?stage.*|hs_lead_status|hs_email_.*|hs_marketable.*|hs_legal_basis|hs_object_id|.*consent.*|.*opt_?out.*|cf_dnc_.*|cf_lead_source)$/i

/** "contact.industry" → property name, or null for none chosen; "on.contact.industry" → "yes" or "no", the Send to HubSpot switch. */
export type Mapping = Record<string, string | null>
export interface PropertyDef { type: string; fieldType: string; options: { label: string; value: string }[]; /** what a person chose for our words that HubSpot does not have, by optionKey; empty means: leave it empty */ chosen?: Record<string, string> }
export type Values = Record<string, string | string[] | null | undefined>
export interface Existing { id: string; properties: Record<string, string | null>; changedAt?: Record<string, string | undefined> }
export type Changes = Record<string, { old: string | null; new: string }>

/** The HubSpot field that was chosen, whether or not it is switched on. */
export const chosenProperty = (object: 'contact' | 'company', f: FieldDef, m: Mapping): string | null => {
  const p = !f.native && `${object}.${f.key}` in m ? m[`${object}.${f.key}`] : f.property
  return p && !NEVER.test(p) ? p : null
}
export const isOn = (object: 'contact' | 'company', f: FieldDef, m: Mapping) => !!f.always || (m[`on.${object}.${f.key}`] ?? (f.off ? 'no' : 'yes')) === 'yes'
/** The HubSpot field it is sent to, or null when it is not sent. */
export const propertyFor = (object: 'contact' | 'company', f: FieldDef, m: Mapping): string | null => isOn(object, f, m) ? chosenProperty(object, f, m) : null
/** Every field of a list, with the ones people made ("own.contact.my_x" → its name). They are not sent until a HubSpot field is chosen. */
export const fieldsOf = (object: 'contact' | 'company', m: Mapping): FieldDef[] => [...(object === 'contact' ? CONTACT_FIELDS : COMPANY_FIELDS), ...Object.entries(m).flatMap(([k, label]): FieldDef[] => k.startsWith(`own.${object}.`) && label ? [{ key: k.slice(5 + object.length), label, property: null, rule: 'fill', off: true, own: true }] : [])]
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** "IT & services" and "IT AND SERVICES" are the same choice. */
export const optionKey = (s: string) => norm(s.replace(/&/g, ' and '))
const SAME_OPTION: Record<string, string> = { csuite: 'executive', founder: 'owner', intern: 'entry', vicepresident: 'vp', head: 'director' }   // Head: Madhu, 30 Dec 2026

/** HubSpot's own value for a dropdown choice. Null when it has no such choice: a made-up option would be refused. */
export function optionFor(def: PropertyDef, value: string): string | null {
  const exact = def.options.find(o => o.value === value)   // two values may differ only in a dash
  if (exact) return exact.value
  const v = optionKey(value), hit = (x: string) => def.options.find(o => optionKey(o.value) === x || optionKey(o.label) === x)?.value
  const person = def.chosen?.[v]
  if (person === '') return null
  if (person && def.options.some(o => o.value === person)) return person
  return hit(v) ?? (SAME_OPTION[v] ? hit(SAME_OPTION[v]) : undefined) ?? null
}
const isUrl = (s: string) => /^(https?:\/\/)?(www\.)?[a-z0-9-]+\.[a-z]/i.test(s)
const same = (a: string, b: string) => norm(isUrl(a) ? a.replace(/^https?:\/\//i, '').replace(/^www\./i, '') : a) === norm(isUrl(b) ? b.replace(/^https?:\/\//i, '').replace(/^www\./i, '') : b)

/** The kinds of field that can be made in HubSpot from the Field mapping page: its type, its form, and our words. */
export const HUB_KINDS = { text: ['string', 'text', 'One line of text'], long: ['string', 'textarea', 'Several lines of text'], number: ['number', 'number', 'Number'], select: ['enumeration', 'select', 'Dropdown, one choice'], date: ['date', 'date', 'Date'] } as const
export type HubKind = keyof typeof HUB_KINDS

/** What to write to one record. Our empty values are never written, and nothing is ever removed. */
export function changesFor(object: 'contact' | 'company', values: Values, checkedAt: string | null, existing: Existing | null, m: Mapping, defs: Record<string, PropertyDef>): Changes {
  const out: Changes = {}
  for (const f of fieldsOf(object, m)) {
    const prop = propertyFor(object, f, m), raw = values[f.key]
    if (!prop || raw == null || (Array.isArray(raw) ? !raw.length : !raw.trim())) continue
    const def = defs[prop]
    if (!def) continue
    const list = (Array.isArray(raw) ? raw : [raw]).map(v => def.type === 'enumeration' ? optionFor(def, v) : def.type === 'number' ? (/^\d+(\.\d+)?$/.test(v.trim()) ? v.trim() : null) : v.trim()).filter((v): v is string => !!v)
    if (!list.length) continue
    const old = existing?.properties[prop]?.trim() || null
    const many = def.fieldType === 'checkbox', sep = many ? ';' : '\n'
    let next: string
    if (f.rule === 'add') {
      const have = old ? old.split(sep).map(x => x.trim()).filter(Boolean) : []
      const more = list.filter(v => !have.some(h => h === v))
      if (!more.length) continue
      if (!many && def.type === 'enumeration') { if (old) continue; next = more[0] }   // a single-choice field holds one value
      else next = [...have, ...more].join(sep)
    } else {
      next = list[0]
      if (old && same(old, next)) continue
      if (old && f.rule === 'fill') continue
      if (old && f.rule === 'update') { const seen = existing?.changedAt?.[prop]; if (!checkedAt || (seen && Date.parse(seen) >= Date.parse(checkedAt))) continue }
    }
    out[prop] = { old, new: next }
  }
  return out
}
export const HUBSPOT_PORTAL = process.env.HUBSPOT_PORTAL_ID || '2953901'
