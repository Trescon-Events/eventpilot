// The finders with their live parts and memory: shared by requests and by the Tools screen.
import { supabaseAdmin } from '@/app/lib/supabase'
import { webSearch, fetchPageText } from '@/app/lib/proposals/search'
import { askAi } from './ask-ai'
import { findWebsite, isBlocked, type Found } from './website-finder'
import { findCategories, type CategoryGuess } from './category-finder'
import { findProfileLink } from './link-fixer'
import { NotCharged, paidCall, RateLimited, Uncertain } from './ledger'
import { mvSettles, verdict, type EmailStatus } from './email-rules'
import { liveProviders } from './providers'
import { ledgerStore } from './store'
import { allRows, ok } from './db'
import { companyKey, nameKey } from './normalize'

export interface Payer { staffId?: string | null; eventId?: string | null; jobId?: string | null; requestId?: string | null }
/** `hubspot_`: HubSpot's internal value, or null while HubSpot does not have it. */
export interface Category { l1: string; l2: string; hubspot_l1: string | null; hubspot_l2: string | null }
const page = (url: string) => fetchPageText(url, undefined, 'Smart Data'), search = (q: string, num?: number) => webSearch(q, num, 'Smart Data')
const FREE_MAIL = /^(gmail|yahoo|hotmail|outlook|live|icloud|aol|proton|protonmail|rediffmail|ymail|gmx|msn|me|mail)\./

export const profileLink = (p: { firstName?: string | null; lastName?: string | null; company?: string | null }) => findProfileLink(p, search)

/** Remembers every answer, "Not found" included, for 90 days. A failure is not an answer and is not remembered. */
export async function website(name: string, country: string | null, payer: Payer, emailDomain?: string | null): Promise<Found & { remembered: boolean }> {
  const name_key = companyKey(name), c = nameKey(country)
  const had = ok(await supabaseAdmin.from('ld_website_finds').select('domain, reason, checked_at').eq('name_key', name_key).eq('country', c).maybeSingle())
  const hint = emailDomain && !FREE_MAIL.test(emailDomain) && !isBlocked(emailDomain) ? emailDomain : null
  if (had && Date.now() - Date.parse(had.checked_at) < 90 * 864e5 && (had.domain || !hint)) return { domain: had.domain, reason: had.reason ?? '', remembered: true }
  let partly = false
  const r = await findWebsite(name, country, {
    search, page, ask: askAi,
    apollo: async n => {
      try { return (await paidCall(ledgerStore, { provider: 'apollo', operation: 'company', callKey: `apollo:company:${name_key}`, ...payer }, () => liveProviders().apolloCompany(n))).value }
      catch (e) {
        // A job waits its turn and asks again. "Not found" is only kept when every source has answered.
        if (payer.jobId && !(e instanceof Uncertain)) throw e
        partly = true
        return []
      }
    },
  }, hint)
  const row = { name_key, country: c, domain: r.domain, reason: r.reason, checked_at: new Date().toISOString() }
  if (r.domain) ok(await supabaseAdmin.from('ld_website_finds').upsert(row))
  else if (!partly) {   // never over a website someone else found meanwhile
    ok(await supabaseAdmin.from('ld_website_finds').upsert(row, { ignoreDuplicates: true }))
    ok(await supabaseAdmin.from('ld_website_finds').update({ reason: r.reason, checked_at: row.checked_at }).eq('name_key', name_key).eq('country', c).is('domain', null))
  }
  return { ...r, remembered: false }
}

/** Is this address safe to send to? Reuses earlier answers; an unfinished one is asked again after a day. */
export async function checkEmail(e: string, payer: Payer): Promise<{ status: EmailStatus; at: string | null }> {
  const p = liveProviders(), day = 864e5, meta = (provider: string) => ({ provider, operation: 'verify', callKey: `${provider}:verify:${e}`, ...payer })
  const mv = await paidCall(ledgerStore, meta('millionverifier'), () => p.millionVerifier(e), { reusable: (v, age) => v.result !== 'unknown' || age < day }).catch(x => { if (x instanceof NotCharged && !(x instanceof RateLimited)) return null; throw x })
  const zb = mvSettles(mv?.value ?? null) ? null : await paidCall(ledgerStore, meta('zerobounce'), () => p.zeroBounce(e), { reusable: (v, age) => v.status !== 'unknown' || age < day })
  const status = verdict(mv?.value ?? null, zb?.value ?? null)
  return { status, at: status === 'unknown' ? null : [mv?.at, zb?.at].filter((x): x is string => !!x).sort()[0] ?? null }
}

let list: { at: number; rows: Category[] } | null = null
type Held = { id: string; field: string; label: string; parent_id: string | null; contact_value: string | null; contact_label: string | null }
/** The L1 and L2 values in use (Fields and values page). An L2 that nobody has placed under an L1 yet is not offered. */
export async function categories(): Promise<Category[]> {
  if (!list || Date.now() - list.at > 60_000) {
    const held = await allRows<Held>((a, b) => supabaseAdmin.from('ld_field_values').select('id, field, label, parent_id, contact_value, contact_label').in('field', ['l1', 'l2']).eq('active', true).order('id').range(a, b))
    const l1 = new Map(held.filter(r => r.field === 'l1').map(r => [r.id, r])), sent = (r: Held) => (r.contact_label === null ? null : r.contact_value)
    let rows = held.filter(r => r.field === 'l2' && l1.has(r.parent_id ?? '')).map(r => { const p = l1.get(r.parent_id!)!; return { l1: p.label, l2: r.label, hubspot_l1: sent(p), hubspot_l2: sent(r) } })
    // Until the first import from HubSpot, the list kept before.
    if (!rows.length) rows = ((ok(await supabaseAdmin.from('ld_categories').select('l1, l2, hubspot_l2').eq('active', true)) ?? []) as Omit<Category, 'hubspot_l1'>[]).map(r => ({ ...r, hubspot_l1: r.l1 }))
    list = { at: Date.now(), rows: rows.sort((a, b) => a.l1.localeCompare(b.l1) || a.l2.localeCompare(b.l2)) }
  }
  return list.rows
}
export const forgetCategories = () => { list = null }
/** Only categories HubSpot also has: anything else could not be sent. */
export const guessCategories = async (c: { name: string; domain: string | null; industry?: string | null; country?: string | null }): Promise<CategoryGuess> => findCategories(c, (await categories()).filter(x => x.hubspot_l2), { page, ask: askAi })
