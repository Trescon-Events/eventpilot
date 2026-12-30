import { datesIn } from './seo-audit-parse'

/* The forms of a website: which HubSpot forms its pages use, compared with what was approved for every Trescon event form (wording approved by legal and Madhu, December 2026). Pure rules; reading is in site-forms-store.ts.
   EventPilot only reads: every finding says what to change in HubSpot or on the website, and a person does it. The HubSpot account is shared with Magure; their forms are never judged. */

export const PRIVACY_TEXT = 'I agree to Trescon’s Privacy Policy and Terms, and to hearing from Trescon about my enquiry or registration.'
export const OPTIN_TEXT = 'I consent to receive information about upcoming events managed by Trescon. Unsubscribe any time.'
const LINKS = ['tresconglobal.com/privacy-policy', 'tresconglobal.com/general-terms-conditions']

export type Kind = 'general' | 'speaker' | 'sponsorship' | 'media' | 'association' | 'onboarding' | 'updates' | 'other'
export const KIND_NAME: Record<Kind, string> = { general: 'General enquiry', speaker: 'Speaker enquiry', sponsorship: 'Sponsorship enquiry', media: 'Media enquiry', association: 'Association enquiry', onboarding: 'Onboarding', updates: 'Keep me posted', other: 'Other' }
/** The enquiry forms an edition normally has. */
export const USUAL: Kind[] = ['general', 'speaker', 'sponsorship', 'media', 'association']
export function kindOf(name: string): Kind {
  const t = name.toLowerCase().replace(/[-_/]+/g, ' ')
  if (/onboarding|on boarding/.test(t)) return 'onboarding'
  if (/keep me posted|newsletter|subscribe/.test(t)) return 'updates'
  if (/association/.test(t)) return 'association'
  if (/media|press/.test(t)) return 'media'
  if (/speaker/.test(t)) return 'speaker'
  if (/sponsor|exhibit/.test(t)) return 'sponsorship'
  return /general|contact|\benquir/.test(t) ? 'general' : 'other'
}

export type FormField = { name: string; label: string; required: boolean; hidden: boolean; value: string; ticked: boolean }
export type FormDef = { id: string; fields: FormField[]; message: string; notes: string; redirect: string; captcha: boolean }
export type FormListing = { id: string; name: string; notified: number | null; updatedAt: string | null }
export type Finding = { key: string; level: 'fix' | 'look'; title: string; detail: string; todo: string }
export type Expect = { site: string; brand: string; country?: string; interestArea: string; host: string; base: string; homeDates: string[]; otherPlaces: string[] }

const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#xa0;|&#160;/gi, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;|&rsquo;/g, '’').replace(/'/g, '’').replace(/\s+/g, ' ').replace(/ ([,.;:])/g, '$1').trim()
const same = (a: string, b: string) => plain(a).toLowerCase() === plain(b).toLowerCase()

/** What HubSpot gives every visitor's browser when it shows the form. Unknown shape = null, never a guess. */
export function readDef(json: unknown): FormDef | null {
  type F = { name?: string; label?: string; required?: boolean; hidden?: boolean; defaultValue?: string; selectedOptions?: string[]; dependentFieldFilters?: { dependentFormField?: F }[] }
  const f = (json as { form?: { guid?: string; formFieldGroups?: { fields?: F[]; richText?: { content?: string } }[]; inlineMessage?: string; redirectUrl?: string; captchaEnabled?: boolean } } | null)?.form
  if (!f?.guid || !Array.isArray(f.formFieldGroups)) return null
  const flat = (x: F): F[] => [x, ...(x.dependentFieldFilters ?? []).flatMap(d => (d.dependentFormField ? flat(d.dependentFormField) : []))]
  const fields = f.formFieldGroups.flatMap(g => (g.fields ?? []).flatMap(flat)).filter(x => x.name)
    .map(x => ({ name: x.name!, label: x.label ?? '', required: !!x.required, hidden: !!x.hidden, value: String(x.defaultValue ?? ''), ticked: x.defaultValue === 'true' || (x.selectedOptions ?? []).includes('true') }))
  return { id: f.guid, fields, message: plain(f.inlineMessage ?? ''), notes: plain(f.formFieldGroups.map(g => g.richText?.content ?? '').join(' ')), redirect: f.redirectUrl ?? '', captcha: !!f.captchaEnabled }
}

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** HubSpot forms named in a page or a script: formId:"…", data-form-id="…", and links to HubSpot's own form pages. Other numbers of the same shape (tickets, pictures) are not forms. */
export function formIdsIn(text: string): string[] {
  const named = new RegExp(`form(?:[-_]?id|guid)\\\\*["']?\\s*[:=,]\\s*\\\\*["'\`{]*(${ID})`, 'gi'), linked = new RegExp(`(?:hsforms\\.(?:com|net)|hs-sites\\.com|forms\\.hubspot\\.com)/[^"'\\s]*?(${ID})`, 'gi')
  return [...new Set([...text.matchAll(named), ...text.matchAll(linked)].map(m => m[1].toLowerCase()))]
}
/** Scripts a page or script loads, as paths on the same website. */
export function scriptsIn(text: string, at: string, base: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/["'(]((?:https?:\/\/|\/|\.\/|assets\/|_next\/)[^"'()\s\\]*?\.m?js)(?:\?[^"'()\s]*)?["')]/g)) {
    try { const from = new URL(at), u = m[1].startsWith('assets/') || m[1].startsWith('_next/') ? new URL(base + m[1], from) : new URL(m[1], from); if (u.host === from.host) out.add(u.pathname) } catch { /* not an address */ }
  }
  return [...out]
}

export const isMagure = (name: string) => /magure/i.test(name)
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export function checkForm(def: FormDef, x: Expect, listing?: FormListing | null, pages: string[] = []): Finding[] {
  const out: Finding[] = [], add = (level: Finding['level'], key: string, title: string, detail: string, todo: string) => out.push({ key, level, title, detail, todo })
  const field = (n: string) => def.fields.find(f => f.name === n), source = field('consent_source_form')?.value ?? '', name = listing?.name ?? source

  const country = field('form_event_country')
  if (x.country && country?.value && country.value !== x.country) add('fix', 'country', `This form belongs to ${country.value}, not ${x.country}`, `Everyone who fills it in on ${x.site} is counted under ${country.value}, and gets ${country.value} updates if they ticked "keep me posted".`, `Use the ${x.country} form on this page instead. Do not change this form if the ${country.value} website uses it too.`)
  else if (x.country && !country?.value) add('fix', 'country', 'The country is missing', `Contacts from this form are not counted for ${x.site}.`, `Add the hidden field "Form event country" with the value ${x.country}.`)
  const brand = field('form_event_brand')
  if (brand?.value !== x.brand) add('fix', 'brand', brand?.value ? `The event brand is "${brand.value}"` : 'The event brand is missing', `Contacts from this form do not appear in the ${x.brand} figures.`, `Set the hidden field "Form event brand" to ${x.brand}.`)
  const area = field('form_interest_area')
  if (area?.value !== x.interestArea) add('fix', 'area', area?.value ? `The interest area is "${area.value}"` : 'The interest area is missing', 'People who tick "keep me posted" are not subscribed to the right topic.', `Set the hidden field "Form interest area" to ${x.interestArea}.`)

  const agree = field('agreed_to_privacy_policy_and_terms')
  if (!agree) add('fix', 'privacy', 'The privacy and terms tick is missing', 'Visitors can send the form without agreeing.', `Add the required tick with the approved text: "${PRIVACY_TEXT}"`)
  else {
    if (!agree.required) add('fix', 'privacy-required', 'The privacy and terms tick is not required', 'Visitors can send the form without agreeing.', 'Make this field required.')
    if (!same(agree.label, PRIVACY_TEXT) || LINKS.some(l => !agree.label.includes(l))) add('fix', 'privacy-text', 'The privacy and terms text is not the approved one', `It says: "${plain(agree.label)}"`, `Use the approved text, with links to the Privacy Policy and Terms on tresconglobal.com: "${PRIVACY_TEXT}"`)
    if (agree.ticked) add('fix', 'privacy-ticked', 'The privacy and terms tick is already ticked', 'Visitors have to tick it themselves.', 'Remove the default tick.')
  }
  const opt = field('marketing_optin')
  if (!opt) add('fix', 'optin', 'The "keep me posted" tick is missing', 'Nobody who uses this form can agree to event emails.', `Add the optional tick with the approved text: "${OPTIN_TEXT}"`)
  else {
    if (opt.required) add('fix', 'optin-required', 'The "keep me posted" tick is required', 'Consent to event emails has to be a free choice.', 'Make this field optional.')
    if (opt.ticked) add('fix', 'optin-ticked', 'The "keep me posted" tick is already ticked', 'Consent to event emails has to be given by the visitor.', 'Remove the default tick.')
    if (!same(opt.label, OPTIN_TEXT)) add('fix', 'optin-text', 'The "keep me posted" text is not the approved one', `It says: "${plain(opt.label)}"`, `Use the approved text: "${OPTIN_TEXT}"`)
  }
  if (!source) add('fix', 'source', 'The form does not record its own name', 'Later, nobody can tell which form a contact used.', `Add the hidden field "Consent source form" with the value ${listing?.name ?? 'of the form’s name'}.`)
  else if (listing && listing.name !== source) add('look', 'source-name', 'The recorded name is not the form’s name', `The form is called "${listing.name}" but records "${source}". This happens when a form is copied.`, `Set the hidden field "Consent source form" to ${listing.name}.`)
  if (!field('consent_wording_version')?.value) add('look', 'version', 'The wording version is missing', 'There is no record of which consent text people saw.', 'Add the hidden field "Consent wording version" with the same value as the other forms.')
  const shown = def.fields.filter(f => /^(consent_source_form|consent_wording_version|form_interest_area|form_event_country|form_event_brand)$/.test(f.name) && !f.hidden)
  if (shown.length) add('fix', 'visible', 'Internal fields are visible to visitors', shown.map(f => f.label || f.name).join(', '), 'Make these fields hidden.')

  if (listing?.notified === 0) add('fix', 'notify', 'Nobody is told when this form is sent', 'Enquiries arrive in HubSpot, but no email goes out.', 'Add the enquiry address of this edition under Options in the HubSpot form.')
  if (!def.message && !def.redirect) add('look', 'thanks', 'There is no thank-you message', 'Visitors do not see that the form was sent.', 'Add a thank-you message.')
  if (def.redirect) { try { const u = new URL(def.redirect); if (u.hostname.replace(/^www\./, '') !== x.host || !`${u.pathname}/`.startsWith(x.base)) add('look', 'redirect', 'After sending, visitors go to another website', def.redirect, `Send them to a page of ${x.site}, or show a thank-you message.`) } catch { add('look', 'redirect', 'The page after sending is not a valid address', def.redirect, 'Correct it or show a thank-you message.') } }
  const words = `${def.message} ${def.notes}`, dates = [...new Set(datesIn(words).map(d => d.iso))].filter(d => !x.homeDates.includes(d))
  if (x.homeDates.length && dates.length) add('fix', 'date', 'The form shows a different event date', `The form says ${dates.map(day).join(', ')}. The home page says ${x.homeDates.map(day).join(', ')}.`, 'Correct the date in the form.')
  const others = x.otherPlaces.filter(p => new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu').test(words))
  if (others.length) add('look', 'place', `The text mentions ${others.join(' and ')}`, 'It may have been copied from another edition.', 'Read the thank-you message and the notes in the form.')
  if (!def.captcha) add('look', 'captcha', 'Spam protection is off', 'Robots can send this form.', 'Switch on CAPTCHA in the HubSpot form.')

  const kind = kindOf(name)
  for (const p of pages) { const k = kindOf(p); if (k !== 'other' && k !== 'updates' && kind !== 'other' && k !== kind && /enquir|contact/i.test(p)) { add('look', 'kind', `The page ${p} uses the ${KIND_NAME[kind].toLowerCase()} form`, 'The enquiry is recorded as another type and may reach other people.', `Use a ${KIND_NAME[k].toLowerCase()} form on this page, or leave it if this is on purpose.`); break } }
  return out
}

/** Forms in HubSpot that look like they belong to this edition: same year and place in the name ('WAIS27-Dubai-BFSI-Media-Enquiry'). Suggestions only, a person decides. */
export function suggestForms(all: FormListing[], short: string, place: string, year: string, used: string[]): FormListing[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(), words = norm(place).split(' ').filter(w => w.length > 2), tag = `${short}${year.slice(2)}`.toLowerCase()
  if (!words.length || !year) return []
  return all.filter(f => !used.includes(f.id) && !isMagure(f.name)).filter(f => { const n = norm(f.name); return n.startsWith(tag) && words.every(w => n.includes(w)) }).sort((a, b) => a.name.localeCompare(b.name))
}
