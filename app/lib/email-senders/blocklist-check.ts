import { Resolver } from 'node:dns/promises'

/* Domain blocklist check: free DNS lookups against the public domain blocklists (read-only). Our mail goes out from Microsoft's IPs, so the domain lists are the ones that matter. Some lists refuse queries from busy shared resolvers; those answers are recorded as "unchecked", never as "listed". */
export type ListStatus = 'clear' | 'listed' | 'unchecked'
export type ListResult = { list: string; name: string; status: ListStatus; code?: string; note?: string }
export type BlocklistResult = { results: ListResult[]; listed: ListResult[]; ok: boolean | null; points: number; findings: { level: 'ok' | 'warn' | 'bad'; text: string; fix?: string }[] }
export const BLOCKLIST_MAX = 25

const LISTS = [
  { zone: 'dbl.spamhaus.org', name: 'Spamhaus DBL' },
  { zone: 'multi.surbl.org', name: 'SURBL' },
  { zone: 'multi.uribl.com', name: 'URIBL' },
]
/* A 127.x answer means "listed" except these refusal codes, which mean the list would not answer us. */
const REFUSED = new Set(['127.255.255.252', '127.255.255.254', '127.255.255.255', '127.0.0.1'])

export function classify(_zone: string, answers: string[] | null): { status: ListStatus; code?: string; note?: string } {
  if (answers === null) return { status: 'clear' }
  const refused = answers.find(a => REFUSED.has(a))
  if (refused) return { status: 'unchecked', note: 'The list refused this lookup (shared resolver).' }
  const hit = answers.find(a => a.startsWith('127.'))
  return hit ? { status: 'listed', code: hit } : { status: 'clear' }
}

export async function lookupBlocklists(domain: string): Promise<ListResult[]> {
  const r = new Resolver({ timeout: 4000, tries: 2 })
  return Promise.all(LISTS.map(async l => {
    try { return { list: l.zone, name: l.name, ...classify(l.zone, await r.resolve4(`${domain}.${l.zone}`)) } }
    catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'ENOTFOUND' || code === 'ENODATA') return { list: l.zone, name: l.name, status: 'clear' as const }
      return { list: l.zone, name: l.name, status: 'unchecked' as const, note: 'Lookup failed or timed out.' }
    }
  }))
}

export function scoreBlocklists(results: ListResult[]): BlocklistResult {
  const listed = results.filter(r => r.status === 'listed')
  const checked = results.filter(r => r.status !== 'unchecked')
  const findings: BlocklistResult['findings'] = []
  for (const l of listed) findings.push({ level: 'bad', text: `${l.name} lists this domain (code ${l.code}). Mail from it is likely to be filtered as spam.`, fix: `Stop sending from this domain, then request delisting on the ${l.name} website after fixing the cause (usually unverified lists or complaints).` })
  for (const l of results.filter(r => r.status === 'unchecked')) findings.push({ level: 'warn', text: `${l.name} could not be checked. ${l.note ?? ''}`.trim() })
  if (!listed.length && checked.length) findings.push({ level: 'ok', text: `Not listed on ${checked.length} of ${results.length} checked blocklists.` })
  const points = listed.length ? 0 : results.length ? Math.round((BLOCKLIST_MAX * checked.length) / results.length) : 0
  return { results, listed, ok: listed.length ? false : checked.length ? true : null, points, findings }
}
