// Turns an encoded LinkedIn link into the person's normal one, by a public web search (ported from Lead Finder). LinkedIn itself is never read.
// A search result is only used when its own listing shows the person's name and employer: a wrong link looks just like a right one later.
import type { WebHit } from '@/app/lib/proposals/search'
import { isEncodedLinkedin, linkedinKey, linkedinUrl, nameKey } from './normalize'

const SUFFIX = new Set('inc incorporated llc ltd limited corp corporation co company gmbh group plc sa ag srl pty holdings technologies technology solutions services global international the and of'.split(' '))
const keywords = (company: string) => nameKey(company).split(' ').filter(w => w.length >= 2 && !SUFFIX.has(w))

/** Only the parts of a listing that name an employer: "at X", "Experience: X", or the words after the person's own name. */
function employerPhrases(text: string, person: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/\bat\s+([^.,·|]{2,60})/gi)) out.push(m[1])
  for (const m of text.matchAll(/:\s*([^·|]{2,80})/g)) out.push(m[1])
  for (const m of text.matchAll(new RegExp(`${person.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.?\\s*[-–|]?\\s*([^.]{2,80})`, 'gi'))) out.push(m[1])
  return out.map(nameKey)
}

export function listingFits(hit: Pick<WebHit, 'title' | 'snippet'>, first: string, last: string, company: string): boolean {
  const title = ` ${nameKey(hit.title)} `
  if (![first, last].every(n => { const k = nameKey(n); return k && title.includes(` ${k} `) })) return false
  const words = keywords(company)
  if (!words.length) return false
  return employerPhrases(`${hit.title} . ${hit.snippet}`, `${first} ${last}`).some(p => words.every(w => ` ${p} `.includes(` ${w} `)))
}

export async function findProfileLink(p: { firstName?: string | null; lastName?: string | null; company?: string | null }, search: (q: string, n?: number) => Promise<WebHit[]>): Promise<string | null> {
  const first = p.firstName?.trim(), last = p.lastName?.trim(), company = p.company?.trim()
  if (!first || !last || !company) return null   // a name alone cannot tell two people apart
  const fits = new Set<string>()
  for (const hit of await search(`"${first} ${last}" "${company}" site:linkedin.com/in`, 8)) {
    const key = linkedinKey(hit.link)
    if (key && !isEncodedLinkedin(hit.link) && listingFits(hit, first, last, company)) fits.add(key)
  }
  return fits.size === 1 ? linkedinUrl([...fits][0]) : null   // two different profiles that both fit: a person must choose
}
