// Which companies in a search by name look like they belong to the same group as one we have. Ported from Lead Finder. Pure.
// The name is the only evidence, so nothing here is certain: DRT looks through the list, and doubtful ones are not ticked.
import { companyKey, isGeneral } from './normalize'

export interface Org { id: string; name: string; domain: string | null; country: string | null; size: number | null }
export interface Sister { name: string; domain: string; country: string | null; info: string; keep: boolean }

/** The group's own name: "Tata Group" and "Tata Holdings" are both "tata". */
export const groupName = (name: string): string => { const k = companyKey(name), short = k.split(' ').filter(w => !['group', 'holding', 'holdings'].includes(w)).join(' '); return short || k }
/** The part of the name the group shares. A list may say "Emirates NBD Bank PJSC", but emiratesnbd.com shows that the brand is "Emirates NBD". */
export function brandOf(c: { name: string; domain: string | null }): string {
  const words = companyKey(c.name).split(' '), site = c.domain?.split('.')[0].replace(/-/g, '')
  const n = words.findIndex((_, i) => words.slice(0, i + 1).join('') === site)
  return groupName(n < 0 ? c.name : words.slice(0, n + 1).join(' '))
}
/** One short word, such as GMR, or general words, such as Emirates, start the names of many unrelated companies. */
const vague = (group: string) => (!group.includes(' ') && group.length < 6) || isGeneral(group)
const place = (s: string | null) => (s ?? '').trim().toLowerCase()

export function sistersOf(base: { name: string; domain: string | null; country: string | null }, found: Org[]): { list: Sister[]; noSite: string[]; tiny: number } {
  const group = brandOf(base), out = { list: [] as Sister[], noSite: [] as string[], tiny: 0 }
  if (!group) return out
  const home = place(found.find(o => base.domain && o.domain === base.domain)?.country ?? base.country), seen = new Set([base.domain])
  for (const o of found) {
    const k = groupName(o.name)
    // Whole words: "abs cbn news" belongs to "abs cbn", "abs cbnx" does not.
    if (k !== group && !companyKey(o.name).startsWith(`${group} `)) continue
    if (o.domain && seen.has(o.domain)) continue
    // Agents and franchisees list themselves under the brand, as "Ayala Land by ...".
    if (o.size !== null && o.size < 2) { out.tiny++; continue }
    if (!o.domain) { if (companyKey(o.name) !== companyKey(base.name) && !out.noSite.includes(o.name)) out.noSite.push(o.name); continue }
    seen.add(o.domain)
    const why = vague(group) ? `Check: many companies have a name like ${base.name}` : home && o.country && place(o.country) !== home ? `Check: not in the same country as ${base.name}` : null
    out.list.push({ name: o.name, domain: o.domain, country: o.country, keep: !why, info: why ?? [`Same name as ${base.name}`, o.size ? `${o.size.toLocaleString('en-GB')} employees` : ''].filter(Boolean).join(', ') })
  }
  return out
}
