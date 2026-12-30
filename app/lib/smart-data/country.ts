// One table from a country as we hold it to HubSpot's "Country-list" dropdown (PRD phase 2A, 3.6). Pure.
// Both sides are read into the same two-letter code, with the reader Speaker Proposals already uses. The extra names are HubSpot's own odd spellings.
import { countryCode } from '@/app/lib/proposals/countries'
import { wordKey } from './value-list'

const EXTRA: Record<string, string> = {
  'antigua & deps': 'ag', burkina: 'bf', 'burkina faso': 'bf', congo: 'cg', 'congo {democratic rep}': 'cd', 'democratic republic of the congo': 'cd', 'dr congo': 'cd', 'myanmar, (burma)': 'mm', myanmar: 'mm', burma: 'mm', 'republic of the union of myanmar': 'mm',
  'russian federation': 'ru', macedonia: 'mk', 'north macedonia': 'mk', swaziland: 'sz', eswatini: 'sz', 'saint vincent & the grenadines': 'vc', 'sao tome & principe': 'st', 'st kitts & nevis': 'kn', 'st lucia': 'lc', 'trinidad & tobago': 'tt', 'east timor': 'tl', 'cape verde': 'cv',
  'bosnia and herzegovina': 'ba', 'bosnia & herzegovina': 'ba', 'brunei darussalam': 'bn', brunei: 'bn', 'republic of indonesia': 'id', 'the gambia': 'gm', gambia: 'gm', 'the bahamas': 'bs', "côte d'ivoire": 'ci', 'republic of korea': 'kr', 'republic of ireland': 'ie', 'the netherlands': 'nl', 'the philippines': 'ph', 'kingdom of saudi arabia': 'sa', palestine: 'ps', palestinian: 'ps', other: '',
}
const codeOf = (s: string): string | null => { const k = wordKey(s); return k in EXTRA ? EXTRA[k] || null : countryCode(s) }

/** HubSpot's option for this country, or null: the dropdown is then left empty and DRT decides. `chosen` holds what DRT decided before. */
export function countryOption(country: string | null | undefined, options: string[], chosen: Record<string, string> = {}): string | null {
  const k = wordKey(country ?? '')
  if (!k) return null
  if (chosen[k] && options.includes(chosen[k])) return chosen[k]
  const exact = options.find(o => wordKey(o) === k)
  if (exact) return exact
  const code = codeOf(country!)
  return code ? options.find(o => codeOf(o) === code) ?? null : null
}
