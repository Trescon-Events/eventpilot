// Pure helpers for matching people and companies. No I/O.

/* LinkedIn's encoded profile IDs (/in/ACwAAA…) are case-sensitive. One that has been lower-cased no longer opens. */
const ENCODED = /^ac[ow]aa[\w-]{25,}$/i
export const isBrokenLinkedin = (url: string | null | undefined) => {
  const slug = String(url ?? '').match(/linkedin\.com\/in\/([^/?#\s]+)/i)?.[1] ?? ''
  return ENCODED.test(slug) && !/^AC[ow]AA/.test(slug)
}

/** An internal ID in place of the public name in the link. It opens, but it is not the normal profile link HubSpot needs. */
export const isEncodedLinkedin = (url: string | null | undefined) => ENCODED.test(String(url ?? '').match(/linkedin\.com\/in\/([^/?#\s]+)/i)?.[1] ?? '')

/** The profile slug of a normal LinkedIn link, lower-case (encoded IDs keep their case).
 *  Null for anything else: company pages, Sales Navigator links, encoded IDs that lost their capitals. */
export function linkedinKey(url: string | null | undefined): string | null {
  const m = String(url ?? '').trim().match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#\s]+)/i)
  if (!m) return null
  let slug = m[1]
  try { slug = decodeURIComponent(slug) } catch { /* keep the encoded form */ }
  if (ENCODED.test(slug)) return isBrokenLinkedin(url) ? null : slug
  return slug.toLowerCase()
}
export const linkedinUrl = (key: string) => `https://www.linkedin.com/in/${encodeURIComponent(key)}`
export const isSalesNavigator = (url: string) => /linkedin\.com\/sales\//i.test(url)

export const nameKey = (s: string | null | undefined) =>
  String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const set = (s: string) => new Set(s.split(' '))
const LEGAL = set('the co company corp corporation inc incorporated ltd limited llc llp plc pvt private pte pt tbk pjsc psc qpsc saog gmbh ag sa spa bv nv fze fzco fzc fz dmcc com')
const FILLER = set('and of for a an group holding holdings international global worldwide services service solutions technologies technology tech consulting management enterprises industries')
/* Words many different companies share. On their own they do not show that two companies are the same. */
const WEAK = set('bank banking islamic commercial national first central state federal city capital finance financial insurance investment investments invest ventures partners digital data media energy health healthcare medical hospital university college school institute ministry department government authority council foundation association airlines airways hotel hotels real estate properties property development trading general new united police municipality chamber commerce customs court courts port ports airport airports air post tourism culture free zone stock exchange petroleum oil gas power water electricity telecom steel cement')
const PLACE = set('india indian uae ksa arab emirates dubai abu dhabi sharjah saudi arabia arabian qatar oman kuwait bahrain egypt indonesia malaysia singapore philippines africa asia gulf middle east london american british')
const wordsOf = (s: string | null | undefined, ...drop: Set<string>[]) => nameKey(s).split(' ').filter(w => w && !drop.some(d => d.has(w)))

/** One key per company name: "Acme Ltd" and "ACME" are the same question, so they are not paid for twice. */
/** Only words many companies share, such as "Emirates" or "National". */
export const isGeneral = (s: string) => s.split(' ').every(w => PLACE.has(w) || WEAK.has(w) || FILLER.has(w))
export const companyKey = (s: string | null | undefined) => wordsOf(s, LEGAL).join(' ') || nameKey(s)

/** Two names that sameCompany accepts always share one of these. Used to narrow a long list before comparing. */
export function companyTokens(c: { name?: string | null; domain?: string | null }): string[] {
  const all = wordsOf(c.name, LEGAL), a = wordsOf(c.name, LEGAL, FILLER), full = nameKey(c.name).split(' ').filter(Boolean)
  return [...new Set([...all, all.join(''), a.join(''), ...[all, a, full].map(w => w.map(x => x[0]).join('')), c.domain?.split('.')[0].replace(/-/g, '') ?? ''].filter(x => x.length > 1))]
}

/** Is the company a provider returned the one that was asked for? Compares names, then the website or email domain. */
export function sameCompany(asked: { name?: string | null; domain?: string | null }, found: { name?: string | null; domain?: string | null }): boolean {
  if (asked.domain && found.domain && (asked.domain === found.domain || found.domain.endsWith(`.${asked.domain}`) || asked.domain.endsWith(`.${found.domain}`))) return true
  const equal = (x: string[], y: string[]) => x.length > 0 && x.every(w => y.includes(w)) && y.every(w => x.includes(w))
  const all = wordsOf(asked.name, LEGAL), a = wordsOf(asked.name, LEGAL, FILLER), b = wordsOf(found.name, LEGAL, FILLER), allB = wordsOf(found.name, LEGAL)
  if (!all.length) return false
  if (all.length >= 3 && `${allB.join(' ')} `.startsWith(`${all.join(' ')} `)) return true
  // Dubai Police and Abu Dhabi Police, Air India and Air Arabia: two different places are two different organisations.
  const placeA = a.filter(w => PLACE.has(w)), placeB = b.filter(w => PLACE.has(w)), [few, many] = placeA.length <= placeB.length ? [placeA, placeB] : [placeB, placeA]
  if (few.length && !few.every(w => many.includes(w))) return false
  // "Acme Dubai" is Acme, but "Dubai Bank" is not "Abu Dhabi Bank": the place counts when no other word is distinctive.
  const coreA = a.filter(w => !PLACE.has(w)), coreB = b.filter(w => !PLACE.has(w)), distinctive = coreA.find(w => !WEAK.has(w))
  if (distinctive ? equal(coreA, coreB) : equal(a, b)) return true
  const short = [all, a, nameKey(asked.name).split(' ')].filter(w => w.length > 1).map(w => w.map(x => x[0]).join('')).filter(x => x.length > 1)
  if (allB.length && (allB.join('') === all.join('') || (allB.length === 1 && allB[0].length > 2 && short.includes(allB[0])))) return true
  const label = found.domain?.split('.')[0].replace(/-/g, '') ?? ''
  return !!label && [a.join(''), all.join(''), distinctive, ...short].includes(label)
}

/* More words that prove nothing when two companies share them. Only for clearlyDifferent. */
const COMMON = set('industry software system systems business marketing event events network networks research engineering agency studio summit conference security center centre club academy online care smart world first one best team limited public')
/** Two names for one website that cannot be the same company, such as "Trescon" and "Brics Chamber of Commerce". The website already points to one company, so
 *  any telling word, short form or beginning in common is enough to let it pass: "Aon" and "Aon Insurance" are not clearly different. */
export function clearlyDifferent(ours: string | null | undefined, theirs: string | null | undefined): boolean {
  if (!nameKey(ours) || !nameKey(theirs)) return false
  if (sameCompany({ name: ours }, { name: theirs }) || sameCompany({ name: theirs }, { name: ours })) return false
  const x = wordsOf(ours, LEGAL), y = wordsOf(theirs, LEGAL), telling = (w: string) => w.length > 2 && !COMMON.has(w) && !WEAK.has(w) && !PLACE.has(w) && !FILLER.has(w), begins = (a: string, b: string) => Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a))
  const tx = x.filter(telling), ty = y.filter(telling), jx = x.join(''), jy = y.join('')
  if (tx.some(a => ty.some(b => a === b || begins(a, b))) || (x[0] === y[0] && !COMMON.has(x[0]) && !WEAK.has(x[0]) && !PLACE.has(x[0]) && !FILLER.has(x[0]) && x[0] !== 'ai')) return false
  if ([...tx, jx].some(a => telling(a) && a.length > 4 && jy.includes(a)) || [...ty, jy].some(b => telling(b) && b.length > 4 && jx.includes(b))) return false
  const initials = (s: string | null | undefined) => [wordsOf(s, LEGAL), wordsOf(s, LEGAL, set('and of for the')), nameKey(s).split(' ')].filter(w => w.length > 1).map(w => w.map(c => c[0]).join('')).filter(i => i.length > 1)
  if (initials(ours).some(i => y.includes(i)) || initials(theirs).some(i => x.includes(i))) return false
  // Neither has a telling word ("Dubai Chamber", "Dubai Chamber of Commerce"): the shorter must be inside the longer.
  if (!tx.length && !ty.length) { const plain = (w: string[]) => w.filter(k => !FILLER.has(k)), [few, many] = [plain(x), plain(y)].sort((a, b) => a.length - b.length); return !(few.length > 0 && few.every(w => many.includes(w))) }
  return true
}

/** Could these two names be one person? The words that differ must be short forms of each other, so "Mohammed Ali" is not "Mohammed Khan". */
export function samePersonName(x: string, y: string): boolean {
  const a = nameKey(x).split(' ').filter(Boolean), b = nameKey(y).split(' ').filter(Boolean)
  if (!a.length || !b.length || a.join('') === b.join('')) return true
  const shared = a.filter(w => w.length > 1 && b.includes(w))
  if (!shared.length) return false
  const [s, l] = [a.filter(w => !b.includes(w)), b.filter(w => !a.includes(w))].sort((p, q) => p.length - q.length)
  const alike = (p: string, q: string) => p[0] === q[0] && (Math.min(p.length, q.length) <= 2 || p.slice(0, 3) === q.slice(0, 3))
  return s.every(w => l.some(v => alike(w, v)))
}

/** Certainly one person: the same full name, or the same LinkedIn profile. A missing name proves nothing. For worked-out addresses, where a
 *  colleague's is the main risk: Mohsin Khan and Mohammed Khan are both mkhan@. */
export function surelySame(x: { firstName?: string | null; lastName?: string | null; linkedinUrl?: string | null }, y: typeof x): boolean {
  const kx = linkedinKey(x.linkedinUrl), ky = linkedinKey(y.linkedinUrl)
  if (kx && ky) return kx === ky
  const full = (p: typeof x) => p.firstName && p.lastName ? nameKey(`${p.firstName} ${p.lastName}`) : ''
  return !!full(x) && full(x) === full(y)
}

export function emailOf(s: string | null | undefined): string | null {
  const e = String(s ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null
}

/** One stored form per number: + and digits only. Null when it cannot be a phone number. */
export function phoneOf(s: string | null | undefined): string | null {
  const main = String(s ?? '').replace(/\s*(?:ext\.?|x|#)\s*\d+\s*$/i, '').trim()
  const digits = main.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return null
  return (main.startsWith('+') ? '+' : '') + digits
}

export function domainOf(s: string | null | undefined): string | null {
  const host = String(s ?? '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '').replace(/:\d+$/, '')
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null
}
