// Release 3: works out a likely address from how confirmed addresses at the same company are written. Pure.
// What comes out is only a suggestion. The engine checks it, and uses it only when the check says good.
export const FINDER = 'email finder'
export interface Colleague { firstName: string | null; lastName: string | null; email: string; status: string }

const PUBLIC = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|gmx|mail|rediffmail|qq|163|126|yandex|zoho)\./
const letters = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z\s-]/g, '').trim()
/** The ways a name of several words is shortened in addresses: all of it, or its first or last word. */
function forms(name: string | null, end: 'first' | 'last'): string[] {
  const w = letters(name ?? '').split(/[\s-]+/).filter(Boolean)
  return w.length ? [...new Set([w.join(''), end === 'first' ? w[0] : w[w.length - 1]])].filter(x => x.length > 1) : []
}
/* `short` ones use an initial, so two colleagues can share them. They need a company that writes nearly everyone that way. */
const PATTERNS: { key: string; short?: true; make: (f: string, l: string) => string }[] = [
  ...['.', '_', '-', ''].map(s => ({ key: `first${s}last`, make: (f: string, l: string) => `${f}${s}${l}` })), ...['.', '_', ''].map(s => ({ key: `last${s}first`, make: (f: string, l: string) => `${l}${s}${f}` })),
  ...['.', ''].flatMap(s => [{ key: `f${s}last`, short: true as const, make: (f: string, l: string) => `${f[0]}${s}${l}` }, { key: `first${s}l`, short: true as const, make: (f: string, l: string) => `${f}${s}${l[0]}` }]),
]
const domainOfEmail = (e: string) => e.split('@')[1] ?? ''

/** At most two addresses, best first, or the reason there are none. */
export function suggest(person: { firstName?: string | null; lastName?: string | null }, colleagues: Colleague[]): { addresses: string[]; why: string } {
  const none = (why: string) => ({ addresses: [], why }), first = forms(person.firstName ?? null, 'first'), last = forms(person.lastName ?? null, 'last')
  if (!first.length || !last.length) return none('The name cannot be written in an address.')
  const good = colleagues.filter(c => c.status === 'good' && !PUBLIC.test(domainOfEmail(c.email)))
  const uses = new Map<string, number>(); for (const c of good) uses.set(domainOfEmail(c.email), (uses.get(domainOfEmail(c.email)) ?? 0) + 1)
  const domain = [...uses].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (!domain) return none('No confirmed address is held for this company.')
  // A server that accepts every address cannot confirm a suggestion, so none is paid for.
  if (colleagues.some(c => c.status === 'risky' && domainOfEmail(c.email) === domain)) return none('This company\'s mail server accepts every address, so a suggestion could not be confirmed.')
  const votes = new Map<string, number>(); let read = 0
  for (const c of good.filter(x => domainOfEmail(x.email) === domain)) {
    const local = c.email.split('@')[0], f = forms(c.firstName, 'first'), l = forms(c.lastName, 'last')
    if (!f.length || !l.length) continue
    read++
    for (const p of PATTERNS) if (f.some(a => l.some(b => p.make(a, b) === local))) votes.set(p.key, (votes.get(p.key) ?? 0) + 1)
  }
  const usable = PATTERNS.map(p => ({ ...p, n: votes.get(p.key) ?? 0 })).filter(p => p.short ? p.n >= 3 && p.n / read >= 0.8 : p.n >= 2 && p.n / read >= 0.3).sort((a, b) => b.n - a.n)
  if (!usable.length) return none('The addresses held for this company do not follow one clear pattern.')
  const held = new Set(colleagues.map(c => c.email)), out: string[] = []
  for (const p of usable) for (const f of first) for (const l of last) {
    const e = `${p.make(f, l)}@${domain}`
    if (held.has(e)) return none(`${e} already belongs to a colleague.`)
    if (!out.includes(e)) out.push(e)
  }
  return { addresses: out.slice(0, 2), why: `Written like ${usable[0].n} confirmed addresses at the same company.${usable[0].short ? ' It uses an initial, so a colleague with a similar name could own it. Check it before it is sent.' : ''}` }
}
