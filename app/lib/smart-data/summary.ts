// The plain-English summary of a request, made from the saved choices, so what the requester confirms is what DRT gets. Pure.
import type { Brief } from './requests'

export const PURPOSE_LABEL: Record<string, string> = { delegate: 'Delegates', bespoke_delegate: 'Bespoke delegates', speaker: 'Speakers', sponsor: 'Sponsors', partner: 'Partners', media: 'Media', investor: 'Investors', startup: 'Startups', other: 'Other' }
export const HAS: Record<string, string> = { companies: 'A company list', directory: 'A directory or exhibitor link', file: 'A file (Excel, CSV, PDF or Word)', linkedin: 'LinkedIn links or a list of people', description: 'Only a description' }
export const SENIORITIES = ['Owner or founder', 'C-level', 'Partner', 'VP', 'Head', 'Director', 'Manager', 'Senior', 'Entry level']
export const SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1,000', '1,001-5,000', '5,001-10,000', '10,001+']
export const USE_LABEL: Record<string, string> = { at: 'Find people at these companies', exclude: 'Exclude these companies', similar: 'Find companies similar to these' }

export interface Asked { event: string; purpose: string; brief: Pick<Brief, 'l1' | 'l2' | 'titles' | 'seniorities' | 'countries' | 'sizes' | 'description' | 'directory'>; wanted: number | null; neededBy: string | null; wantsPhone: boolean; people: number; companies: { at: number; exclude: number; similar: number }; /** such as "Delegate Target: WAIS KL - Free" */ target?: string; phoneReason?: string | null }
const or = (a: string[]) => a.length < 2 ? a[0] ?? '' : `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}`
const n = (x: number, one: string, many: string) => `${x.toLocaleString('en-GB')} ${x === 1 ? one : many}`

export function summary(a: Asked): string[] {
  const b = a.brief, out: string[] = [], who = b.titles.length ? or(b.titles) : 'people'
  const wider = b.l1.filter(x => !!x && !b.l2.length)
  out.push(`${a.purpose === 'other' ? 'Contacts' : PURPOSE_LABEL[a.purpose] ?? 'Contacts'} for ${a.event}.`)
  if (a.target) out.push(`In HubSpot they get ${a.target}.`)
  if (a.people) out.push(`Complete the details of the ${n(a.people, 'person', 'people')} given.`)
  const search = b.titles.length || b.seniorities.length || b.l2.length || b.l1.length || b.countries.length || b.sizes.length || a.companies.at || a.companies.similar
  if (search) out.push(`Find ${a.wanted ? `about ${a.wanted.toLocaleString('en-GB')} ` : ''}${who}${b.seniorities.length ? ` at the level of ${or(b.seniorities)}` : ''}${b.l2.length ? `, in ${or(b.l2)}` : wider.length ? `, in ${or(wider)}` : ''}${b.countries.length ? `, based in ${or(b.countries)}` : ''}${b.sizes.length ? `, at companies with ${or(b.sizes)} employees` : ''}.`)
  if (a.companies.at) out.push(`Look at the ${n(a.companies.at, 'company', 'companies')} given.`)
  if (a.companies.similar) out.push(`Find companies similar to the ${n(a.companies.similar, 'example', 'examples')} given.`)
  if (a.companies.exclude) out.push(`Leave out ${n(a.companies.exclude, 'company', 'companies')}.`)
  if (b.directory) out.push(`Use this directory: ${b.directory}`)
  if (b.description) out.push(`In your words: "${b.description}"`)
  out.push(a.wantsPhone ? 'Phone numbers are wanted too. Each one costs about 6 times as much as an email.' + (a.phoneReason ? ` Reason: "${a.phoneReason}"` : '') : 'Email addresses only, no phone numbers.')
  out.push(a.neededBy ? `Needed by ${a.neededBy.split('-').reverse().join('/')}.` : 'No date given.')
  return out
}
