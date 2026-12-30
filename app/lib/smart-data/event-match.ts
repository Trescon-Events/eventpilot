// Suggests which HubSpot target value belongs to an event (PRD phase 2A, 2.1). It only suggests: a person confirms every one. Pure.
export type Variant = 'free' | 'paid'
export interface Candidate { id: string; label: string }
export interface Match { id: string; variant: Variant | null; score: number; why: string }

/* Short names the team uses, written out. "Summit" and "show" are used for the same event, so they count as one word. */
const LONG: [RegExp, string][] = [
  [/\bwais\b/g, 'world ai show'], [/\bwc[s]?s\b/g, 'world cyber security show'], [/\bwcxs\b/g, 'world cx show'], [/\bwfs\b/g, 'world fintech show'], [/\bwps\b/g, 'world police show'],
  [/\bdfs\b/g, 'dubai fintech show'], [/\bbss\b/g, 'bengaluru skill show'], [/\bfiff\b/g, 'future islamic finance forum'], [/\bftf\b/g, 'future tokenization forum'], [/\bdfws\b/g, 'dubai family wealth show'],
  [/\bai\s?infra\s?next\b|\bai+nfranext\b/g, 'ai infranext'], [/\bbfsi\b/g, 'banking financial services'], [/\brt\b/g, 'roundtable'], [/\brml\b|\broutemobile\b/g, 'route mobile'], [/\bkore\.?ai\b/g, 'kore'],
  [/\bin\s?-?house\b/g, ''], [/\bsummit\b/g, 'show'], [/\bcybersecurity\b/g, 'cyber security'],
]
/* Where: country, and the city when it is named. */
const PLACE: Record<string, [string, string?]> = {
  'kuala lumpur': ['malaysia', 'kl'], kl: ['malaysia', 'kl'], malaysia: ['malaysia'], jakarta: ['indonesia', 'jakarta'], jkt: ['indonesia', 'jakarta'], indonesia: ['indonesia'], manila: ['philippines', 'manila'], philippines: ['philippines'], phillippines: ['philippines'], ph: ['philippines'],
  singapore: ['singapore'], sg: ['singapore'], bangkok: ['thailand', 'bangkok'], thailand: ['thailand'], vietnam: ['vietnam'], 'abu dhabi': ['uae', 'abu dhabi'], dubai: ['uae', 'dubai'], uae: ['uae'], riyadh: ['saudi', 'riyadh'], jeddah: ['saudi', 'jeddah'], ksa: ['saudi'], 'saudi arabia': ['saudi'], saudi: ['saudi'],
  doha: ['qatar', 'doha'], qatar: ['qatar'], oman: ['oman'], egypt: ['egypt'], mumbai: ['india', 'mumbai'], delhi: ['india', 'delhi'], hyderabad: ['india', 'hyderabad'], bengaluru: ['india', 'bengaluru'], bangalore: ['india', 'bengaluru'], bng: ['india', 'bengaluru'], gurgaon: ['india', 'gurgaon'], india: ['india'],
  london: ['uk', 'london'], 'new york': ['usa', 'new york'], 'san francisco': ['usa', 'san francisco'], munich: ['germany', 'munich'], sydney: ['australia', 'sydney'], syd: ['australia', 'sydney'], melbourne: ['australia', 'melbourne'], perth: ['australia', 'perth'], japan: ['japan'], tky: ['japan', 'tokyo'], tokyo: ['japan', 'tokyo'], nigeria: ['nigeria'],
  apac: ['apac'], asean: ['asean'], mena: ['mena'], mea: ['mea'], asia: ['asia'], africa: ['africa'],
}
const PLACES = Object.keys(PLACE).sort((a, b) => b.length - a.length), PLACE_RE = new RegExp(`\\b(${PLACES.join('|')})\\b`, 'g')
const MONTH = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/g
/* Words that say little about which event it is. */
const LIGHT = new Set(['world', 'show', 'ai', 'services', 'dubai', 'and', 'life', 'sciences', 'public', 'future', 'planned'])

export interface Read { words: Set<string>; places: [string, string?][]; year: number | null; month: string | null; variant: Variant | null }
export function readName(name: string): Read {
  let s = name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/\bwais(?=\d\d\b)/g, 'wais ')
  const variant = /\bpaid\b/.test(s) ? 'paid' : /\bfree\b/.test(s) ? 'free' : null
  const full = s.match(/\b20(\d\d)\b/), short = s.match(/\b2\d\b/), year = full ? 2000 + +full[1] : short ? 2000 + +short[0] : null
  const month = s.match(MONTH)?.[0].slice(0, 3) ?? null
  s = s.replace(/\b(20)?2\d\b/g, ' ')
  for (const [from, to] of LONG) s = s.replace(from, to)
  s = s.replace(/\b(free|paid)\b/g, ' ').replace(MONTH, ' ')
  const places: [string, string?][] = [...s.matchAll(PLACE_RE)].map(m => PLACE[m[1]])
  const rest = s.replace(PLACE_RE, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return { words: new Set(rest.split(' ').filter(w => w && !/^(the|of|and|for|in|with|target|event)$/.test(w))), places, year, month, variant }
}
/** 1 the same places, 0.85 a city and its country, 0.7 only one names a place, 0 another place. "Dubai FinTech Summit India" is not "Dubai FinTech Summit". */
function samePlace(a: Read['places'], b: Read['places']): number {
  if (!a.length && !b.length) return 1
  if (!a.length || !b.length) return 0.7
  const near = (x: [string, string?], y: [string, string?]) => (x[0] !== y[0] ? 0 : x[1] === y[1] ? 1 : x[1] && y[1] ? 0 : 0.85), one = (l: Read['places'], m: Read['places']) => Math.min(...l.map(x => Math.max(...m.map(y => near(x, y)))))
  return Math.min(one(a, b), one(b, a))
}
export function closeness(a: Read, b: Read): number {
  const place = samePlace(a.places, b.places)
  if (!place || !a.words.size || !b.words.size) return 0
  const w = (x: string) => (x === 'annual' || x === 'finale' ? 0.5 : LIGHT.has(x) ? 1 : 3), sum = (s: Iterable<string>) => [...s].reduce((n, x) => n + w(x), 0)
  const both = sum([...a.words].filter(x => b.words.has(x)))
  return ((2 * both) / (sum(a.words) + sum(b.words))) * place
}

/** The best value for an event: one Free and one Paid when both exist, otherwise one. A value for another year is only used when there is nothing better. */
export function suggest(event: { name: string; year: number | null }, values: Candidate[], least = 0.8): Match[] {
  const e = readName(event.name), year = e.year ?? event.year, best = new Map<Variant | null, Match & { rank: number }>()
  for (const v of values) {
    const r = readName(v.label), score = closeness(e, r)
    if (score < least) continue
    const old = r.year !== null && year !== null && r.year !== year, rank = score - (old ? 0.3 + Math.abs(r.year! - year!) / 100 : r.year === null ? 0.01 : 0) - (r.month && e.month && r.month !== e.month ? 0.15 : 0), had = best.get(r.variant)
    if (had && had.rank >= rank) continue
    best.set(r.variant, { id: v.id, variant: r.variant, score: Math.round(score * 100) / 100, rank, why: `${score > 0.99 ? 'Same name' : 'Similar name'}${old ? `, but made for ${r.year}` : r.month && e.month && r.month !== e.month ? ', but another month' : ''}` })
  }
  const top = Math.max(0, ...[...best.values()].map(m => m.rank))
  // A clearly weaker one beside a good one is noise, not a second choice.
  return [...best.values()].filter(m => m.rank >= top - 0.1).filter(m => m.variant || ![...best.values()].some(x => x.variant && x.rank >= m.rank)).map(m => ({ id: m.id, variant: m.variant, score: m.score, why: m.why }))
}
