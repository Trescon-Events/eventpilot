// Turns the rows of an uploaded or pasted list into people or companies. Pure: runs in the browser.
import { emailOf, isSalesNavigator, linkedinKey } from './normalize'

export type ListKind = 'people' | 'companies'
export const COLUMNS: Record<ListKind, Record<string, string>> = {
  people: { firstName: 'First name', lastName: 'Last name', fullName: 'Full name', jobTitle: 'Job title', company: 'Company', domain: 'Company website', email: 'Email', country: 'Country', linkedinUrl: 'LinkedIn link' },
  companies: { name: 'Company', domain: 'Website', country: 'Country' },
}
// In order: "company linkedin url" and "company country" must not be taken for the person's own.
const GUESS: Record<ListKind, [string, RegExp][]> = {
  people: [
    ['', /company.*linkedin|linkedin.*company|company (country|city|phone|size|address)/], ['linkedinUrl', /linked ?in|profile (url|link)|sales nav/], ['email', /e ?mail/], ['firstName', /^(first|given) ?name|^fname/], ['lastName', /^(last|family) ?name|^surname|^lname/],
    ['domain', /website|domain|company url/], ['jobTitle', /title|designation|position|^role/], ['company', /company|organi[sz]ation|employer|account/], ['country', /country|^location/], ['fullName', /^(full )?name|contact name|^person/],
  ],
  companies: [['', /linkedin/], ['domain', /website|domain|url/], ['country', /country|location/], ['name', /company|organi[sz]ation|account|^name|exhibitor|sponsor/]],
}
const isLink = (s: string) => !!linkedinKey(s) || isSalesNavigator(s)
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim()

/** Which column holds what. A list with no heading row is recognised by what is in it. */
export function guessColumns(rows: unknown[][], kind: ListKind): { header: boolean; columns: string[] } {
  const first = (rows[0] ?? []).map(clean), used = new Set<string>()
  const width = Math.max(0, ...rows.slice(0, 50).map(r => r.length))
  const named = first.map(h => {
    const k = GUESS[kind].find(([, re]) => re.test(h.toLowerCase().replace(/[_\-.]+/g, ' ')))?.[0] ?? ''
    if (!k || used.has(k) || isLink(h) || emailOf(h)) return ''
    used.add(k)
    return k
  })
  if (used.size && !first.some(h => isLink(h) || emailOf(h))) return { header: true, columns: Array.from({ length: width }, (_, i) => named[i] ?? '') }
  const columns = Array.from({ length: width }, (_, i) => {
    const cells = rows.slice(0, 50).map(r => clean(r[i])).filter(Boolean), most = (f: (s: string) => boolean) => cells.length > 0 && cells.filter(f).length > cells.length / 2
    if (kind === 'companies') return most(s => /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s)) ? 'domain' : i === 0 ? 'name' : ''
    return most(isLink) ? 'linkedinUrl' : most(s => !!emailOf(s)) ? 'email' : ''
  })
  return { header: false, columns: columns.map((c, i) => columns.indexOf(c) === i ? c : '') }
}

export function toRows(rows: unknown[][], header: boolean, columns: string[]): Record<string, string>[] {
  return rows.slice(header ? 1 : 0).map(r => {
    const o: Record<string, string> = {}
    columns.forEach((c, i) => { const v = clean(r[i]); if (c && v) o[c] = v })
    if (o.fullName) { const p = o.fullName.split(' '); o.firstName ||= p[0]; if (p.length > 1) o.lastName ||= p.slice(1).join(' '); delete o.fullName }
    return o
  }).filter(o => Object.keys(o).length)
}
/** Pasted text: one row per line, with tabs or commas between the columns as copied from a sheet. */
export const fromText = (text: string): string[][] => { const lines = text.split(/\r?\n/).filter(l => l.trim()), tabs = lines.some(l => l.includes('\t')); return lines.map(l => (tabs ? l.split('\t') : l.split(/[,;]/)).map(c => c.trim())) }
