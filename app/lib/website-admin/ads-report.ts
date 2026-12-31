import { ga4Context, report } from './visit-alerts'
import { STANDARD_MEDIUMS, GA_DEFAULT_MEDIUMS } from './utm'

/* Campaign reporting for a site, READ-ONLY, from Google Analytics 4 (no Google Ads developer token needed): the Google Ads accounts are linked to the GA4 property, so GA4 reports their cost,
   clicks and impressions by campaign. That account can also run other events' campaigns (the DFS property's account runs FIFF and FTF too), so paid rows are filtered by campaign-name prefixes
   the team sets. Cost metrics cannot be combined with a hostname filter in GA4, which is why the filter is by campaign name. Site traffic by source/medium/campaign IS filtered to the site's own pages.
   What this cannot show (needs the Google Ads API): budgets, keywords, search terms, conversion actions, and anything that changes the account. */

export type PaidRow = { campaign: string; cost: number; clicks: number; impressions: number; sessions: number; keyEvents: number; ctr: number; cpc: number; costPerKeyEvent: number | null }
export type TrafficRow = { source: string; medium: string; campaign: string; sessions: number; keyEvents: number; leads: number }
export type TagIssue = { source: string; medium: string; campaign: string; sessions: number; problem: string }
export type AdsReport = {
  days: number; host: string; currency: string; start: string; end: string
  paid: PaidRow[]; paidTotal: Omit<PaidRow, 'campaign'>; unfiltered: boolean; hiddenCampaigns: number
  traffic: TrafficRow[]; tagIssues: TagIssue[]
}

const n = (x: string | undefined) => Number(x ?? 0) || 0
const date = (d: Date) => d.toISOString().slice(0, 10)

function tagIssues(rows: TrafficRow[]): TagIssue[] {
  const out: TagIssue[] = []
  for (const r of rows) {
    if (r.sessions < 5) continue
    const m = r.medium.toLowerCase(), isAdsAuto = r.source === 'google' && m === 'cpc'
    const base = { source: r.source, medium: r.medium, campaign: r.campaign, sessions: r.sessions }
    if (!GA_DEFAULT_MEDIUMS.has(m) && m !== 'referral' && !STANDARD_MEDIUMS.has(m)) { out.push({ ...base, problem: `"${r.medium}" is not one of the standard mediums (cpc, paid-social, email, social, partner, ...)` }); continue }
    if (['cpc', 'paid-social', 'display', 'email', 'social', 'partner', 'qr', 'print', 'affiliate'].includes(m) && (r.campaign === '(not set)' || r.campaign === '(direct)')) { out.push({ ...base, problem: 'has no campaign name, so its results cannot be told apart' }); continue }
    if (!isAdsAuto && STANDARD_MEDIUMS.has(m) && m !== 'referral' && /[A-Z\s]/.test(r.campaign)) out.push({ ...base, problem: 'campaign name has capitals or spaces (use lowercase_with_underscores)' })
  }
  return out
}

export async function adsReport(eventId: string, days: number, prefixes: string[]): Promise<AdsReport | { error: string }> {
  const ctx = await ga4Context(eventId)
  if ('error' in ctx) return ctx
  const { token, property, label: host, siteFilter } = ctx
  const range = [{ startDate: `${days}daysAgo`, endDate: 'yesterday' }]
  const start = date(new Date(Date.now() - days * 86400000)), end = date(new Date(Date.now() - 86400000))
  try {
    const [cost, traffic, leads, prop] = await Promise.all([
      report(token, property, { dateRanges: range, dimensions: [{ name: 'sessionGoogleAdsCampaignName' }], metrics: [{ name: 'advertiserAdCost' }, { name: 'advertiserAdClicks' }, { name: 'advertiserAdImpressions' }, { name: 'sessions' }, { name: 'keyEvents' }], orderBys: [{ metric: { metricName: 'advertiserAdCost' }, desc: true }], limit: 150 }),
      report(token, property, { dateRanges: range, dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }, { name: 'sessionCampaignName' }], metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], dimensionFilter: siteFilter, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 80 }),
      report(token, property, { dateRanges: range, dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }, { name: 'sessionCampaignName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: { andGroup: { expressions: [siteFilter, { filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: 'generate_lead' } } }] } }, limit: 200 }),
      fetch(`https://analyticsadmin.googleapis.com/v1beta/properties/${property}`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.ok ? r.json() as Promise<{ currencyCode?: string }> : {}).catch(() => ({} as { currencyCode?: string })),
    ])
    const want = prefixes.map(p => p.trim().toLowerCase()).filter(Boolean)
    const all: PaidRow[] = (cost.rows ?? []).map(r => {
      const [c, clicks, impr] = [n(r.metricValues[0].value), n(r.metricValues[1].value), n(r.metricValues[2].value)], keyEvents = n(r.metricValues[4].value)
      return { campaign: r.dimensionValues[0].value, cost: c, clicks, impressions: impr, sessions: n(r.metricValues[3].value), keyEvents, ctr: impr ? clicks / impr : 0, cpc: clicks ? c / clicks : 0, costPerKeyEvent: keyEvents ? c / keyEvents : null }
    }).filter(r => r.campaign && r.campaign !== '(not set)' && (r.cost > 0 || r.clicks > 0))
    const paid = want.length ? all.filter(r => want.some(p => r.campaign.toLowerCase().startsWith(p))) : all
    const sum = (k: 'cost' | 'clicks' | 'impressions' | 'sessions' | 'keyEvents') => paid.reduce((a, r) => a + r[k], 0)
    const t = { cost: sum('cost'), clicks: sum('clicks'), impressions: sum('impressions'), sessions: sum('sessions'), keyEvents: sum('keyEvents') }
    const leadMap = new Map((leads.rows ?? []).map(r => [r.dimensionValues.map(d => d.value).join('|'), n(r.metricValues[0].value)]))
    const trows: TrafficRow[] = (traffic.rows ?? []).map(r => { const d = r.dimensionValues.map(x => x.value); return { source: d[0], medium: d[1], campaign: d[2], sessions: n(r.metricValues[0].value), keyEvents: n(r.metricValues[1].value), leads: leadMap.get(d.join('|')) ?? 0 } })
    return {
      days, host, currency: (prop as { currencyCode?: string }).currencyCode ?? '', start, end,
      paid, paidTotal: { ...t, ctr: t.impressions ? t.clicks / t.impressions : 0, cpc: t.clicks ? t.cost / t.clicks : 0, costPerKeyEvent: t.keyEvents ? t.cost / t.keyEvents : null },
      unfiltered: want.length === 0, hiddenCampaigns: all.length - paid.length, traffic: trows, tagIssues: tagIssues(trows),
    }
  } catch (e) { return { error: e instanceof Error ? e.message : 'Could not read Google Analytics.' } }
}
