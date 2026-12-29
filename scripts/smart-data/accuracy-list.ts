/* The same 50 test contacts as a DRT-style list (PRD section 10): an Excel file with names and companies, and one with LinkedIn links.
     npx tsx --env-file=.env.local scripts/smart-data/accuracy-list.ts <export folder> [credit cap for new calls]
   The Excel files are read as the upload box reads them, and each row goes through the real engine. Answers bought by accuracy-test.ts are reused.
   Nothing goes to a database. HubSpot is left out, because it already knows the answer. The folder holds personal data and stays outside git. */
import fs from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { enrich, queryFrom, type EnrichResult } from '../../app/lib/smart-data/engine'
import { NotCharged, type LedgerRow, type LedgerStore, type Paid } from '../../app/lib/smart-data/ledger'
import { domainOf, emailOf, linkedinKey, nameKey } from '../../app/lib/smart-data/normalize'
import { liveProviders, type FoundPerson, type PersonQuery, type Providers } from '../../app/lib/smart-data/providers'
import { guessColumns, toRows } from '../../app/lib/smart-data/read-list'

const [root, capArg] = process.argv.slice(2), cap = Number(capArg ?? 0)
type C = Record<string, string | null>
type Saved = { credits: number; value?: unknown; error?: string }
const json = <T,>(f: string, or: T): T => fs.existsSync(path.join(root, f)) ? JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')) : or
const write = (f: string, s: string) => fs.writeFileSync(path.join(root, f), s, { mode: 0o600 })
const set = json<C[]>('accuracy-test-set.json', []), old = json<Record<string, Saved>>('accuracy-results.json', {}), mine = json<Record<string, Saved>>('accuracy-list-results.json', {})
const live = liveProviders(), used = { new: 0, reused: 0 }
let reserved = 0

/** An answer from an earlier run, or a new call within the cap. */
async function ask<T>(key: string, before: string | null, most: number, run: () => Promise<Paid<T>>): Promise<Paid<T>> {
  const had = (before ? old[before] : undefined) ?? mine[key]
  if (had && !had.error) { used.reused++; return { credits: had.credits, value: (had.value ?? null) as T } }
  if (!cap || used.new + reserved + most > cap) throw new NotCharged('Stopped: the credit cap of this test is reached')
  reserved += most
  try { const r = await run(); used.new += most ? r.credits : 0; mine[key] = { credits: r.credits, value: r.value }; write('accuracy-list-results.json', JSON.stringify(mine)); return r }
  finally { reserved -= most }
}
const who = (q: PersonQuery): [string, string | null] => {
  const link = linkedinKey(q.linkedinUrl), c = link ? set.find(x => linkedinKey(x.linkedin) === link) : set.find(x => nameKey(`${x.firstname} ${x.lastname}`) === nameKey(`${q.firstName} ${q.lastName}`) && nameKey(x.company) === nameKey(q.company))
  return [link ?? nameKey(`${q.firstName} ${q.lastName} ${q.company}`), c ? `${link ? 'link' : 'name'}|${c.hs_object_id}` : null]
}
const providers: Providers = {
  ...live,
  apolloMatch: q => { const [k, c] = who(q); return ask<FoundPerson | null>(`apollo|${k}`, c && `apollo-email-${c}`, 1, () => live.apolloMatch(q)) },
  lushaEmail: q => { const [k, c] = who(q); return ask<FoundPerson | null>(`lusha|${k}`, c && `lusha-email-${c}`, 3, () => live.lushaEmail(q)) },
  millionVerifier: e => ask(`mv|${e}`, `mv|${e}`, 0, () => live.millionVerifier(e)),
  zeroBounce: e => ask(`zb|${e}`, `zb|${e}`, 0, () => live.zeroBounce(e)),
}
function ledger(): LedgerStore {
  const rows: (LedgerRow & { key: string; dead?: boolean })[] = []
  return { live: async k => rows.find(r => r.key === k && r.status !== 'failed' && !r.dead) ?? null, begin: async m => { rows.push({ id: String(rows.length), key: m.callKey, status: 'pending', response: null, createdAt: new Date().toISOString() }); return String(rows.length - 1) }, finish: async (id, p) => { Object.assign(rows[+id], p) }, supersede: async id => { rows[+id].dead = true }, setRef: async (id, ref) => { rows[+id].ref = ref } }
}

/** Writes the list as a real .xlsx file and reads it back as ListInput does. */
function throughExcel(name: string, rows: unknown[][]): Record<string, string>[] {
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'List')
  const file = path.join(root, name); fs.writeFileSync(file, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), { mode: 0o600 })
  const back = XLSX.read(fs.readFileSync(file), { type: 'buffer', dense: true }), sheet = XLSX.utils.sheet_to_json<unknown[]>(back.Sheets[back.SheetNames[0]], { header: 1, raw: false, defval: '' }).filter(r => r.some(c => String(c ?? '').trim()))
  const g = guessColumns(sheet, 'people'); console.log(name, 'columns read as:', g.columns.map((c, i) => `${rows[0][i]} → ${c || 'not used'}`).join(', '))
  return toRows(sheet, g.header, g.columns)
}

async function main() {
  const lists = {
    'names and companies': throughExcel('accuracy-names.xlsx', [['Sr. No', 'Full Name', 'Designation', 'Organisation', 'Country'], ...set.map((c, i) => [i + 1, `${c.firstname} ${c.lastname}`, c.jobtitle, c.company, c.country ?? c.country_list])]),
    'LinkedIn links': throughExcel('accuracy-links.xlsx', [['LinkedIn URL'], ...set.map(c => [c.linkedin])]),
  }
  const odd: string[] = [], table: Record<string, unknown>[] = []
  for (const [list, rows] of Object.entries(lists)) {
    const t = { list, rows: rows.length, 'read right': 0, 'not usable': 0, stopped: 0, 'no email': 0, 'good, same': 0, 'good, other address': 0, 'good, other company': 0, 'risky, same': 0, 'risky, other': 0, credits: 0 }, store = ledger(), queue = rows.map((r, i) => ({ r, c: set[i] }))
    await Promise.all(Array.from({ length: 5 }, async () => { for (let x = queue.shift(); x; x = queue.shift()) {
      const { r, c } = x, q = queryFrom(r)
      if ('error' in q) { t['not usable']++; odd.push([list, c.hs_object_id, 'not usable', q.error].join('\t')); continue }
      if (list === 'LinkedIn links' ? linkedinKey(r.linkedinUrl) === linkedinKey(c.linkedin) : nameKey(`${r.firstName} ${r.lastName}`) === nameKey(`${c.firstname} ${c.lastname}`) && nameKey(r.company) === nameKey(c.company) && nameKey(r.jobTitle) === nameKey(c.jobtitle)) t['read right']++
      const e = await enrich(r, {}, { providers, ledger: store, hubspot: async () => null, records: async () => null, phoneWaits: [], busyWaits: [] }) as EnrichResult
      if (e.notes.some(n => /credit cap/.test(n))) { t.stopped++; continue }
      t.credits += e.credits
      const known = emailOf(c.email)!, got = e.person.email
      if (!got || !['good', 'risky'].includes(got.status)) { t['no email']++; continue }
      if (got.address === known) { t[got.status === 'good' ? 'good, same' : 'risky, same']++; continue }
      const sameSite = domainOf(got.address.split('@')[1]) === domainOf(known.split('@')[1])
      t[got.status === 'risky' ? 'risky, other' : sameSite ? 'good, other address' : 'good, other company']++
      odd.push([list, c.hs_object_id, c.firstname, c.lastname, c.company, 'HubSpot', known, got.status, got.address, e.person.company?.name, e.person.jobTitle].join('\t'))
    } }))
    table.push(t)
  }
  for (const t of table) console.log(t)
  write('accuracy-list-differences.tsv', odd.join('\n'))
  console.log(`New Apollo and Lusha credits: ${used.new}. Answers reused: ${used.reused}.`)
}
void main().then(() => process.exit(0), e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
