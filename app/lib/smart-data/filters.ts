// The search filters for one request: what may be in them, how they read in words, and what each one costs in results. Pure.
import INDUSTRIES from './apollo-industries.json'
import { SENIORITIES, SIZES } from './summary'
import { nameKey } from './normalize'

/** Apollo's own industries, with the ids its search needs. Each was tried on 29 December 2026; the ids in the old app found nobody. */
export const INDUSTRY_ID = INDUSTRIES as Record<string, string>
export const INDUSTRY_NAMES = Object.keys(INDUSTRY_ID)

export interface Filters { titles: string[]; seniorities: string[]; countries: string[]; sizes: string[]; /** Apollo's industries */ industries: string[]; /** for sectors Apollo has no industry for */ keywords: string[]; /** Trescon's own categories, used in HubSpot */ l2: string[]; /** only at the companies listed on the request */ listOnly: boolean }
export type FilterKey = 'titles' | 'seniorities' | 'countries' | 'sizes' | 'sector' | 'companies'
export type Place = 'hubspot' | 'apollo'
export const FILTER_LABEL: Record<FilterKey, string> = { titles: 'Job titles', seniorities: 'Level', countries: 'Country', sizes: 'Company size', sector: 'Industry', companies: 'Your company list' }
export const EMPTY: Filters = { titles: [], seniorities: [], countries: [], sizes: [], industries: [], keywords: [], l2: [], listOnly: false }

/** Only values that can really be searched for are kept. Anything else is dropped, never passed on. */
export function cleanFilters(raw: unknown, categories: string[]): Filters {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = (k: string, from?: string[]) => {
    const all = (Array.isArray(o[k]) ? o[k] as unknown[] : []).map(x => String(x ?? '').trim().slice(0, 100)).filter(Boolean)
    const real = from ? all.map(x => from.find(f => nameKey(f) === nameKey(x)) ?? '').filter(Boolean) : all
    return real.filter((x, i) => real.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 50)
  }
  return { titles: list('titles'), seniorities: list('seniorities', SENIORITIES), countries: list('countries'), sizes: list('sizes', SIZES), industries: list('industries', INDUSTRY_NAMES), keywords: list('keywords'), l2: list('l2', categories), listOnly: o.listOnly === true }
}

/** The filters that really take part in a search at this place. HubSpot holds no company size, and uses Trescon's categories. */
export function active(f: Filters, at: Place): FilterKey[] {
  const sector = at === 'hubspot' ? f.l2.length : f.industries.length + f.keywords.length
  return ([['companies', f.listOnly], ['titles', f.titles.length], ['seniorities', f.seniorities.length], ['countries', f.countries.length], ['sizes', at === 'apollo' && f.sizes.length], ['sector', sector]] as const).filter(([, on]) => on).map(([k]) => k)
}
export function without(f: Filters, ...keys: FilterKey[]): Filters {
  const o = { ...f }
  for (const k of keys) { if (k === 'sector') { o.industries = []; o.keywords = []; o.l2 = [] } else if (k === 'companies') o.listOnly = false; else o[k] = [] }
  return o
}

const or = (a: string[]) => a.length < 2 ? a[0] ?? '' : `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}`
/** The search in one sentence, made from exactly the filters that take part. */
export function sentence(f: Filters, at: Place, companies: number): string {
  const on = new Set(active(f, at)), sector = at === 'hubspot' ? f.l2 : [...f.industries, ...f.keywords.map(k => `"${k}"`)]
  return [
    on.has('titles') ? `People with a title like ${or(f.titles)}` : 'People', on.has('seniorities') && `at the level of ${or(f.seniorities)}`, on.has('countries') && `based in ${or(f.countries)}`,
    on.has('companies') && `at the ${companies.toLocaleString('en-GB')} ${companies === 1 ? 'company' : 'companies'} listed`, on.has('sizes') && `at companies with ${or(f.sizes)} employees`, on.has('sector') && `in ${or(sector)}`,
  ].filter(Boolean).join(', ') + `. Searched in ${at === 'hubspot' ? 'HubSpot' : 'Apollo'}.`
}

export interface Effect { keys: FilterKey[]; label: string; /** how many people there would be without it */ total: number }
/** How many people each filter keeps out. When nobody is left, says which filter (or pair) is responsible. */
export async function effects(f: Filters, at: Place, total: number, count: (f: Filters) => Promise<number>): Promise<{ filters: Effect[]; fixes: Effect[] }> {
  const keys = active(f, at), name = (k: FilterKey[]) => k.map(x => FILTER_LABEL[x]).join(' and ')
  if (keys.length < 2) return { filters: [], fixes: [] }   // without its only filter, a search would return everyone
  const ask = (sets: FilterKey[][]) => Promise.all(sets.map(async k => ({ keys: k, label: name(k), total: await count(without(f, ...k)) })))
  const filters = await ask(keys.map(k => [k]))
  if (total > 0) return { filters, fixes: [] }
  let fixes = filters.filter(x => x.total > 0)
  if (!fixes.length && keys.length > 2) fixes = (await ask(keys.flatMap((a, i) => keys.slice(i + 1).map(b => [a, b])))).filter(x => x.total > 0)
  return { filters, fixes: fixes.sort((a, b) => a.total - b.total).slice(0, 4) }   // the smallest change to the result first
}

/** Why this person is in the result, saying only what can be seen. */
export function why(f: Filters, at: Place, p: { title?: string | null; country?: string | null }): string[] {
  const out: string[] = [], on = active(f, at), words = nameKey(p.title).split(' ')
  if (on.includes('titles')) {
    const hit = f.titles.find(t => nameKey(t).split(' ').every(w => words.includes(w)))
    out.push(hit ? `Title contains "${hit}"` : 'Title is similar to one you asked for')
  }
  if (on.includes('countries') && p.country) out.push(`Based in ${p.country}`)
  const rest = on.filter(k => k !== 'titles' && !(k === 'countries' && p.country))
  if (rest.length) out.push(`${rest.map((k, i) => i ? FILTER_LABEL[k].toLowerCase() : FILTER_LABEL[k]).join(', ')}: matched by ${at === 'hubspot' ? 'HubSpot' : 'Apollo'}`)
  return out
}
