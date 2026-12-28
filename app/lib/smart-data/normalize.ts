// Pure helpers for matching people and companies. No I/O.

/* LinkedIn's encoded profile IDs (/in/ACwAAA…) are case-sensitive. One that has been lower-cased no longer opens. */
const ENCODED = /^ac[ow]aa[\w-]{25,}$/i
export const isBrokenLinkedin = (url: string | null | undefined) => {
  const slug = String(url ?? '').match(/linkedin\.com\/in\/([^/?#\s]+)/i)?.[1] ?? ''
  return ENCODED.test(slug) && !/^AC[ow]AA/.test(slug)
}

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
const FILLER = set('and of for a an group holding holdings international global worldwide services service solutions technologies technology tech consulting management enterprises industries india uae ksa')
/* Words many different companies share. On their own they do not show that two companies are the same. */
const WEAK = set('bank banking islamic commercial national first central state federal city capital finance financial insurance investment investments invest ventures partners digital data media energy health healthcare medical hospital university college school institute ministry department government authority council foundation association airlines airways hotel hotels real estate properties property development trading general new united arab emirates dubai abu dhabi sharjah saudi arabia arabian qatar oman kuwait bahrain egypt indonesia malaysia singapore philippines africa asia gulf middle east london american british')
const wordsOf = (s: string | null | undefined, ...drop: Set<string>[]) => nameKey(s).split(' ').filter(w => w && !drop.some(d => d.has(w)))

/** One key per company name: "Acme Ltd" and "ACME" are the same question, so they are not paid for twice. */
export const companyKey = (s: string | null | undefined) => wordsOf(s, LEGAL).join(' ') || nameKey(s)

/** Is the company a provider returned the one that was asked for? Compares names, then the website or email domain. */
export function sameCompany(asked: { name?: string | null; domain?: string | null }, found: { name?: string | null; domain?: string | null }): boolean {
  if (asked.domain && found.domain && (asked.domain === found.domain || found.domain.endsWith(`.${asked.domain}`) || asked.domain.endsWith(`.${found.domain}`))) return true
  const within = (x: string[], y: string[]) => { const [s, l] = x.length <= y.length ? [x, y] : [y, x]; return s.length > 0 && s.every(w => l.includes(w)) }
  const all = wordsOf(asked.name, LEGAL), a = wordsOf(asked.name, LEGAL, FILLER), b = wordsOf(found.name, LEGAL, FILLER)
  if (!all.length) return false
  const strongA = a.filter(w => !WEAK.has(w)), strongB = b.filter(w => !WEAK.has(w)), allB = wordsOf(found.name, LEGAL)
  if (all.length >= 3 && ` ${allB.join(' ')} `.includes(` ${all.join(' ')} `)) return true
  if (strongA.length && strongB.length ? within(strongA, strongB) : within(a, b) && (a.length === b.length || Math.min(a.length, b.length) >= 3)) return true
  const short = [all, a, nameKey(asked.name).split(' ')].filter(w => w.length > 1).map(w => w.map(x => x[0]).join('')).filter(x => x.length > 1)
  if (allB.length && (allB.join('') === all.join('') || (allB.length === 1 && allB[0].length > 2 && short.includes(allB[0])))) return true
  const label = found.domain?.split('.')[0].replace(/-/g, '') ?? ''
  return !!label && [a.join(''), all.join(''), strongA[0], ...short].includes(label)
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
