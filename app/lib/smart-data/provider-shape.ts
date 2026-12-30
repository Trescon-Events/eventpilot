// Has Apollo or Lusha renamed, dropped or added a field? Worked out from the answers we already paid for, so it costs nothing. Pure.
import { allIncoming, goesTo, pathOf, type Sources } from './source-fields'

export interface SeenRow { provider: string; path: string; keys_before: number; filled_before: number; keys_now: number; filled_now: number; first_seen: string }
/** gone: the field is no longer in the answers. empty: it is there, but always empty now. never: we expect it and it never came. new: a field we did not know. */
export interface Finding { kind: 'gone' | 'empty' | 'never' | 'new'; provider: 'apollo' | 'lusha'; path: string; incoming: string | null; used: boolean }
/** Enough answers to close the week. With fewer, the count goes on until there are. */
export const ENOUGH = 20
const NAME: Record<string, string> = { apollo: 'Apollo', lusha: 'Lusha' }
export const providerName = (p: string) => NAME[p] ?? p

/** `known`: since when a provider's usual fields are known. Before that, nothing counts as new. */
export function compare(rows: SeenRow[], s: Sources, known: Record<string, string>): Finding[] {
  const out: Finding[] = []
  for (const provider of ['apollo', 'lusha'] as const) {
    const at = (source: string) => { const mine = rows.filter(r => r.provider === source), a = mine.find(r => r.path === ''); return { mine, before: a?.keys_before ?? 0, now: a?.keys_now ?? 0 } }
    const main = at(provider), phones = at('lusha phones'), all = allIncoming(s)
    for (const i of all) {
      const path = pathOf(i, provider, s)
      if (!path) continue
      const { mine, before, now } = provider === 'lusha' && path === 'phones' ? phones : main, r = mine.find(x => x.path === path), used = !!i.fixed || !!goesTo(i, s)
      const add = (kind: Finding['kind']) => out.push({ kind, provider, path, incoming: i.key, used })
      // Rare fields need more answers before their absence means anything.
      if (r && before && r.keys_before / before >= 0.5 && r.keys_now === 0 && r.keys_before / before * now >= 5) add('gone')
      else if (r && before && r.filled_now === 0 && r.filled_before / before * now >= 6) add('empty')
      else if (used && before + now >= 50 && !(r && r.filled_before + r.filled_now) && path !== 'contact.phone_numbers') add('never')
    }
    if (!known[provider]) continue
    const paths = new Set(all.map(i => pathOf(i, provider, s))), usual = new Set(all.map(i => i[provider]?.[1]))
    for (const r of main.mine) if (r.path && r.first_seen > known[provider] && r.keys_now + r.keys_before >= 3 && !paths.has(r.path) && !usual.has(r.path) && !s[`ignore.${provider}.${r.path}`]) out.push({ kind: 'new', provider, path: r.path, incoming: null, used: false })
  }
  return out
}
export const findingKey = (f: Finding) => `${f.kind}|${f.provider}|${f.path}`
export function say(f: Finding, label: string): string {
  const p = providerName(f.provider)
  if (f.kind === 'new') return `${p} now also sends "${f.path}".`
  if (f.kind === 'gone') return `${p} no longer sends "${label}" (${f.path}). It may have been renamed.`
  if (f.kind === 'empty') return `${p} still has "${label}" (${f.path}), but it has been empty in every recent answer.`
  return `${p} has never sent "${label}" (${f.path}), although we expect it.`
}
