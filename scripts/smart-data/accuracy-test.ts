/* The 50-contact accuracy test (PRD section 10). Every provider reply is saved in the export folder and reused, so a second run buys nothing.
     npx tsx --env-file=.env.local scripts/smart-data/accuracy-test.ts <export folder> emails|phones|verify|report [credit cap]
   Apollo and Lusha together may not pass the cap; the run stops first. The folder holds personal data and stays outside git. */
import fs from 'node:fs'
import path from 'node:path'
import { liveProviders, type FoundPerson, type FoundPhone, type PersonQuery } from '../../app/lib/smart-data/providers'
import { namesFit } from '../../app/lib/smart-data/import-rules'
import { linkedinKey, linkedinUrl, domainOf, emailOf, phoneOf, sameCompany } from '../../app/lib/smart-data/normalize'
import { mvSettles, verdict, type MvResult, type ZbResult } from '../../app/lib/smart-data/email-rules'
import { NotCharged, type Paid } from '../../app/lib/smart-data/ledger'

const [root, step, capArg] = process.argv.slice(2)
const cap = Number(capArg ?? 0)
const file = path.join(root, 'accuracy-results.json')
interface Saved { credits: number; estimated?: boolean; value?: unknown; error?: string }
const saved: Record<string, Saved> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
const keep = () => { const disk = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}; for (const k of fresh) disk[k] = saved[k]; fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(disk), { mode: 0o600 }); fs.renameSync(`${file}.${process.pid}`, file) }
const set: Record<string, string | null>[] = JSON.parse(fs.readFileSync(path.join(root, 'accuracy-test-set.json'), 'utf8'))
const formPhones: Record<string, string[]> = fs.existsSync(path.join(root, 'accuracy-form-phones.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'accuracy-form-phones.json'), 'utf8')) : {}
const spent = () => Object.entries(saved).filter(([k]) => /^(lost-)?(apollo|lusha)/.test(k)).reduce((n, [, s]) => n + s.credits, 0)
let reserved = 0
const p = liveProviders()
// Separate steps may run at the same time, so each writes only its own additions.
const fresh = new Set<string>()

async function once<T>(key: string, most: number, run: () => Promise<Paid<T>>): Promise<T | null> {
  if (saved[key]) return (saved[key].value as T) ?? null
  if (most && spent() + reserved + most > cap) throw new Error(`Stopped: the next call could pass the cap of ${cap} credits (${spent()} used)`)
  reserved += most
  try { const r = await run(); saved[key] = { credits: r.credits, estimated: r.estimated, value: r.value } }
  catch (e) { if (e instanceof NotCharged) { console.log(key.split('|')[0], e.message); return null } saved[key] = { credits: most, estimated: true, error: String(e) } }
  finally { reserved -= most; if (saved[key]) fresh.add(key); keep() }
  return (saved[key].value as T) ?? null
}
async function apolloPhone(q: PersonQuery): Promise<Paid<FoundPhone[]>> {
  const s = await p.apolloPhoneStart(q)
  if ('done' in s) return s.done
  fs.appendFileSync(path.join(root, 'accuracy-apollo-requests.txt'), `${q.linkedinUrl}\t${s.ref}\n`, { mode: 0o600 })   // so an answer is never lost again
  for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 5000)); const r = await p.apolloPhoneResult(s.ref); if (r) return r }
  throw new Error('Apollo did not answer in time')
}
async function each<T>(items: T[], run: (x: T) => Promise<unknown>, at = 5) { const q = [...items]; await Promise.all(Array.from({ length: at }, async () => { for (let x = q.shift(); x; x = q.shift()) await run(x) })) }

const byLink = (c: Record<string, string | null>): PersonQuery | null => { const k = linkedinKey(c.linkedin); return k ? { linkedinUrl: linkedinUrl(k) } : null }
const byName = (c: Record<string, string | null>): PersonQuery => ({ firstName: c.firstname, lastName: c.lastname, company: c.company })
const calls = (c: Record<string, string | null>) => (['link', 'name'] as const).flatMap(how => { const q = how === 'link' ? byLink(c) : byName(c); return q ? (['apollo', 'lusha'] as const).map(who => ({ key: `${who}-email-${how}|${c.hs_object_id}`, who, how, q })) : [] })

async function main() {
  if (step === 'emails') await each(set.flatMap(calls), x => once(x.key, x.who === 'apollo' ? 1 : 3, () => (x.who === 'apollo' ? p.apolloMatch(x.q) : p.lushaEmail(x.q))))
  if (step === 'phones') await each(set.filter(c => formPhones[c.hs_object_id!]?.length && byLink(c)).slice(0, Number(process.env.PEOPLE ?? 25)).flatMap(c => (['apollo', 'lusha'] as const).map(who => ({ c, who }))), x => once(`${x.who}-phone|${x.c.hs_object_id}`, x.who === 'apollo' ? 6 : 8, () => (x.who === 'apollo' ? apolloPhone(byLink(x.c)!) : p.lushaPhone(byLink(x.c)!))), 10)
  const addresses = [...new Set(Object.entries(saved).filter(([k]) => k.includes('-email-')).flatMap(([, s]) => (s.value as FoundPerson | null)?.emails ?? []))]
  if (step === 'verify') await each(addresses, async e => {
    if (process.env.MILLION_VERIFIER_API_KEY) await once(`mv|${e}`, 0, () => p.millionVerifier(e))
    await once(`zb|${e}`, 0, () => p.zeroBounce(e))
  }, 4)
  if (step === 'report') {
    const status = (e: string) => { const mv = (saved[`mv|${e}`]?.value as MvResult) ?? null, zb = (saved[`zb|${e}`]?.value as ZbResult) ?? null; return verdict(mv, mv && mvSettles(mv) ? null : zb) }
    let refusedRight = 0
    const rows: Record<string, unknown>[] = [], odd: string[] = []
    for (const who of ['apollo', 'lusha']) for (const how of ['link', 'name']) {
      const t = { source: `${who} by ${how}`, asked: 0, refused: 0, found: 0, same: 0, sameCompanyOther: 0, otherCompany: 0, goodSame: 0, goodDifferent: 0, credits: 0, perSame: '' }
      for (const c of set) {
        const s = saved[`${who}-email-${how}|${c.hs_object_id}`]
        if (!s) continue
        t.asked++; t.credits += s.credits
        const known = emailOf(c.email)!, got = (s.value as FoundPerson | null)?.emails ?? []
        if (!got.length) continue
        const f = s.value as FoundPerson
        if (how === 'name' && !(namesFit(`${c.firstname} ${c.lastname}`, `${f.firstName} ${f.lastName}`) && sameCompany({ name: c.company }, { name: f.company?.name, domain: f.company?.domain ?? domainOf(got[0].split('@')[1]) }))) { t.refused++; if (got.includes(known)) refusedRight++; continue }   // the engine's own rule
        t.found++
        const same = got.includes(known), e = same ? known : got[0], st = status(e)
        if (same) t.same++; else if (domainOf(e.split('@')[1]) === domainOf(known.split('@')[1])) t.sameCompanyOther++; else t.otherCompany++
        if (st === 'good') { if (same) t.goodSame++; else { t.goodDifferent++; odd.push([t.source, c.firstname, c.lastname, c.company, 'HubSpot', known, 'found', e, (s.value as FoundPerson).company?.name, (s.value as FoundPerson).jobTitle].join('\t')) } }
      }
      t.perSame = t.same ? (t.credits / t.same).toFixed(1) : '-'
      rows.push(t)
    }
    console.table(rows)
    console.log('correct addresses the wrong-company rule turned away:', refusedRight)
    const ph = (['apollo', 'lusha'] as const).map(who => { const t = { source: `${who} phone`, asked: 0, found: 0, matchesForm: 0, credits: 0 }; for (const c of set) { const s = saved[`${who}-phone|${c.hs_object_id}`]; if (!s) continue; t.asked++; t.credits += s.credits; const got = (s.value as FoundPhone[] | null) ?? []; if (got.length) t.found++; const tail = (x: string) => x.replace(/\D/g, '').slice(-8); if (got.some(g => formPhones[c.hs_object_id!].some(f => tail(phoneOf(f) ?? '') === tail(g.phone)))) t.matchesForm++ } return t })
    console.table(ph)
    const tally: Record<string, number> = {}; for (const e of addresses) tally[status(e)] = (tally[status(e)] ?? 0) + 1
    console.log('addresses', addresses.length, tally)
    fs.writeFileSync(path.join(root, 'accuracy-differences.tsv'), odd.join('\n'), { mode: 0o600 })
  }
  console.log(`Apollo + Lusha credits so far: ${spent()}${step === 'report' ? ' (plus 4 for the first check)' : ''}`)
}
void main()
