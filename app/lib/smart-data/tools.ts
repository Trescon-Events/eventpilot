// The finders with their live parts and memory: shared by requests and by the Tools screen.
import { supabaseAdmin } from '@/app/lib/supabase'
import { webSearch, fetchPageText } from '@/app/lib/proposals/search'
import { askAi } from './ask-ai'
import { findWebsite, isBlocked, type Found } from './website-finder'
import { findCategories, type CategoryGuess } from './category-finder'
import { findProfileLink } from './link-fixer'
import { paidCall } from './ledger'
import { liveProviders } from './providers'
import { ledgerStore } from './store'
import { ok } from './db'
import { companyKey, nameKey } from './normalize'

export interface Payer { staffId?: string | null; eventId?: string | null; jobId?: string | null; requestId?: string | null }
export interface Category { l1: string; l2: string; hubspot_l2: string | null }
const page = (url: string) => fetchPageText(url)
const FREE_MAIL = /^(gmail|yahoo|hotmail|outlook|live|icloud|aol|proton|protonmail|rediffmail|ymail|gmx|msn|me|mail)\./

export const profileLink = (p: { firstName?: string | null; lastName?: string | null; company?: string | null }) => findProfileLink(p, webSearch)

/** Remembers every answer, "Not found" included, for 90 days. A failure is not an answer and is not remembered. */
export async function website(name: string, country: string | null, payer: Payer, emailDomain?: string | null): Promise<Found & { remembered: boolean }> {
  const name_key = companyKey(name), c = nameKey(country)
  const had = ok(await supabaseAdmin.from('ld_website_finds').select('domain, reason, checked_at').eq('name_key', name_key).eq('country', c).maybeSingle())
  const hint = emailDomain && !FREE_MAIL.test(emailDomain) && !isBlocked(emailDomain) ? emailDomain : null
  if (had && Date.now() - Date.parse(had.checked_at) < 90 * 864e5 && (had.domain || !hint)) return { domain: had.domain, reason: had.reason ?? '', remembered: true }
  const r = await findWebsite(name, country, {
    search: webSearch, page, ask: askAi,
    apollo: async n => {
      try { return (await paidCall(ledgerStore, { provider: 'apollo', operation: 'company', callKey: `apollo:company:${name_key}`, ...payer }, () => liveProviders().apolloCompany(n))).value }
      catch { return [] }   // one search less; the last round still runs
    },
  }, hint)
  ok(await supabaseAdmin.from('ld_website_finds').upsert({ name_key, country: c, domain: r.domain, reason: r.reason, checked_at: new Date().toISOString() }))
  return { ...r, remembered: false }
}

let list: { at: number; rows: Category[] } | null = null
export async function categories(): Promise<Category[]> {
  if (!list || Date.now() - list.at > 60_000) list = { at: Date.now(), rows: (ok(await supabaseAdmin.from('ld_categories').select('l1, l2, hubspot_l2').eq('active', true).order('l1').order('l2')) ?? []) as Category[] }
  return list.rows
}
export const forgetCategories = () => { list = null }
/** Only categories HubSpot also has: anything else could not be sent. */
export const guessCategories = async (c: { name: string; domain: string | null; industry?: string | null; country?: string | null }): Promise<CategoryGuess> => findCategories(c, (await categories()).filter(x => x.hubspot_l2), { page, ask: askAi })
