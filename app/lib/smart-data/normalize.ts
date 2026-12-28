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

const FILLER = new Set('the and of for a co company corp corporation inc incorporated ltd limited llc llp plc pvt private pte pt tbk gmbh ag sa spa bv nv fze fzco fzc dmcc group holding holdings international global worldwide services service solutions technologies technology tech consulting management enterprises india uae ksa'.split(' '))
/** Is the company a provider returned the one that was asked for? Compares names, then the website or email domain. */
export function sameCompany(asked: { name?: string | null; domain?: string | null }, found: { name?: string | null; domain?: string | null }): boolean {
  if (asked.domain && found.domain && (asked.domain === found.domain || found.domain.endsWith(`.${asked.domain}`))) return true
  const words = nameKey(asked.name).split(' ').filter(Boolean), main = words.filter(w => !FILLER.has(w)), want = main.length ? main : words
  if (!want.length) return false
  const got = nameKey(found.name).split(' ').filter(Boolean)
  if (want.some(w => got.includes(w)) || (got.length > 0 && got.join('') === words.join(''))) return true
  const label = found.domain?.split('.')[0].replace(/-/g, '') ?? ''
  return !!label && [want.join(''), words.join(''), want[0], ...(words.length > 1 ? [words.map(w => w[0]).join(''), want.map(w => w[0]).join('')].filter(x => x.length > 1) : [])].includes(label)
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
