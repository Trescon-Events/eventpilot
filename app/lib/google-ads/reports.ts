import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { ADS_API_VERSION, ADS_LOGIN_CUSTOMER_ID, getAdsClient } from './oauth'

/* READ-ONLY Google Ads reporting through the Google Ads API (GAQL `search` requests only; there is deliberately no code here that sends a mutate request).
   Gives what Google Analytics cannot: budgets, campaign status, keywords and search terms. Money fields come in micros (1,000,000 = 1 unit of the account currency). */

export type AdsCampaign = { name: string; status: string; channel: string; budget: number; cost: number; clicks: number; impressions: number; conversions: number }
export type AdsKeyword = { keyword: string; match: string; campaign: string; cost: number; clicks: number; impressions: number; conversions: number }
export type AdsTerm = { term: string; campaign: string; cost: number; clicks: number; impressions: number; conversions: number }
export type AdsDetail = { customerId: string; currency: string; campaigns: AdsCampaign[]; keywords: AdsKeyword[]; terms: AdsTerm[]; notes: string[] }

async function accessToken(): Promise<string | { error: string }> {
  const [client, refresh] = await Promise.all([getAdsClient(), getGlobalSecret(GLOBAL_SECRET_IDS.googleAdsRefreshToken)])
  if (!client) return { error: 'The Google Ads sign-in client has not been set up yet.' }
  if (!refresh) return { error: 'Google Ads has not been connected yet.' }
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, refresh_token: refresh, grant_type: 'refresh_token' }) })
  const j = await r.json().catch(() => ({})) as { access_token?: string; error?: string }
  if (!r.ok || !j.access_token) return { error: j.error === 'invalid_grant' ? 'Google Ads access was revoked or expired. An admin needs to connect it again.' : 'Could not sign in to Google Ads.' }
  return j.access_token
}

async function gaql(token: string, customerId: string, query: string): Promise<{ results?: Record<string, Record<string, unknown>>[] } | { error: string }> {
  // Accounts the login can open directly (like DFS) need no manager header; accounts that sit under the Trescon manager need it. Try direct first, then through the manager.
  let last = 'Google Ads returned an error.'
  for (const login of [undefined, ADS_LOGIN_CUSTOMER_ID]) {
    const r = await fetch(`https://googleads.googleapis.com/${ADS_API_VERSION}/customers/${customerId}/googleAds:search`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(login ? { 'login-customer-id': login } : {}) }, body: JSON.stringify({ query }),
    })
    const j = await r.json().catch(() => ({})) as { results?: Record<string, Record<string, unknown>>[]; error?: { message?: string; details?: { errors?: { message?: string }[] }[] } }
    if (r.ok) return { results: j.results ?? [] }
    last = j.error?.details?.[0]?.errors?.[0]?.message ?? j.error?.message ?? `Google Ads returned ${r.status}.`
    if (r.status !== 403) break
  }
  return { error: last }
}

const n = (x: unknown) => Number(x ?? 0) || 0
const money = (x: unknown) => n(x) / 1e6
const label = (x: unknown) => String(x ?? '').replace(/_/g, ' ').toLowerCase()

export async function adsDetail(customerId: string, days: number, prefixes: string[]): Promise<AdsDetail | { error: string }> {
  if (!/^\d{10}$/.test(customerId)) return { error: 'Enter the 10-digit Google Ads account number.' }
  const token = await accessToken()
  if (typeof token !== 'string') return token
  const day = (back: number) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10)
  const range = `BETWEEN '${day(days)}' AND '${day(1)}'`   // explicit dates: GAQL only has a few presets (no 28 or 90 days)
  const want = prefixes.map(p => p.toLowerCase()).filter(Boolean)
  const keep = (name: unknown) => !want.length || want.some(p => String(name ?? '').toLowerCase().startsWith(p))
  const notes: string[] = []

  const [cur, camp, kw, term] = await Promise.all([
    gaql(token, customerId, 'SELECT customer.currency_code FROM customer LIMIT 1'),
    gaql(token, customerId, `SELECT campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions FROM campaign WHERE segments.date ${range} AND campaign.status != 'REMOVED' ORDER BY metrics.cost_micros DESC`),
    gaql(token, customerId, `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, campaign.name, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions FROM keyword_view WHERE segments.date ${range} ORDER BY metrics.cost_micros DESC LIMIT 100`),
    gaql(token, customerId, `SELECT search_term_view.search_term, campaign.name, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions FROM search_term_view WHERE segments.date ${range} ORDER BY metrics.cost_micros DESC LIMIT 100`),
  ])
  if ('error' in camp) return { error: camp.error }
  const campaigns: AdsCampaign[] = (camp.results ?? []).filter(r => keep(r.campaign?.name)).map(r => ({
    name: String(r.campaign?.name ?? ''), status: label(r.campaign?.status), channel: label(r.campaign?.advertisingChannelType), budget: money(r.campaignBudget?.amountMicros),
    cost: money(r.metrics?.costMicros), clicks: n(r.metrics?.clicks), impressions: n(r.metrics?.impressions), conversions: n(r.metrics?.conversions),
  }))
  const keywords: AdsKeyword[] = 'error' in kw ? [] : (kw.results ?? []).filter(r => keep(r.campaign?.name)).slice(0, 15).map(r => ({
    keyword: String((r.adGroupCriterion?.keyword as { text?: string } | undefined)?.text ?? ''), match: label((r.adGroupCriterion?.keyword as { matchType?: string } | undefined)?.matchType), campaign: String(r.campaign?.name ?? ''),
    cost: money(r.metrics?.costMicros), clicks: n(r.metrics?.clicks), impressions: n(r.metrics?.impressions), conversions: n(r.metrics?.conversions),
  }))
  const terms: AdsTerm[] = 'error' in term ? [] : (term.results ?? []).filter(r => keep(r.campaign?.name)).slice(0, 15).map(r => ({
    term: String(r.searchTermView?.searchTerm ?? ''), campaign: String(r.campaign?.name ?? ''), cost: money(r.metrics?.costMicros), clicks: n(r.metrics?.clicks), impressions: n(r.metrics?.impressions), conversions: n(r.metrics?.conversions),
  }))
  if (!keywords.length && !terms.length) notes.push('No keywords or search terms to show: Performance Max campaigns do not report them this way.')
  const currency = 'error' in cur ? '' : String(cur.results?.[0]?.customer?.currencyCode ?? '')
  return { customerId, currency, campaigns, keywords, terms, notes }
}

export async function adsConnectionStatus(): Promise<{ client: boolean; connected: boolean }> {
  const [client, refresh] = await Promise.all([getAdsClient(), getGlobalSecret(GLOBAL_SECRET_IDS.googleAdsRefreshToken)])
  return { client: !!client, connected: !!refresh }
}
