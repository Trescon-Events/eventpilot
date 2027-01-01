import { supabaseAdmin } from '@/app/lib/supabase'
import { getGoogleServiceAccountToken } from '@/app/lib/security/google-service-account-auth'
import { ga4SiteFilter, siteKey } from './scope'
import { siteScope } from './sites'

/* Web-visit alerts: the team sets thresholds, a daily check compares YESTERDAY's visits (and form leads) on THIS site's own pages with the average of the SAME WEEKDAY over the previous 4 weeks (so a quiet Sunday is not compared with busy weekdays), and tells the people
   chosen under Access when a threshold is crossed. Figures come from Google Analytics 4, which only counts visitors who accepted cookies: they are lower than real traffic, but the comparison
   with the site's own average is still meaningful. Settings are low-risk, so editors save them directly; every save is a version that can be restored. */

export type VisitAlerts = {
  enabled: boolean
  min_avg_sessions: number                       // ignore visits when the usual figure for that weekday is below this (too small to judge)
  drop: { on: boolean; below_percent: number }   // alert when yesterday is below X% of the average
  spike: { on: boolean; above_percent: number }  // alert when yesterday is above X% of the average
  leads: { on: boolean; event_name: string; below_percent: number; min_avg: number } // same, for the lead/form event
}
export const DEFAULT_ALERTS: VisitAlerts = {
  enabled: false, min_avg_sessions: 30,
  drop: { on: true, below_percent: 50 }, spike: { on: true, above_percent: 300 },
  leads: { on: true, event_name: 'generate_lead', below_percent: 30, min_avg: 2 },
}
const num = (x: unknown, lo: number, hi: number) => { const n = Number(x); return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : null }

export function validateAlerts(input: unknown): { ok: true; value: VisitAlerts } | { ok: false; error: string } {
  const i = input as Partial<VisitAlerts> | null
  if (!i || typeof i !== 'object') return { ok: false, error: 'Settings missing.' }
  const min = num(i.min_avg_sessions, 1, 100000), dropP = num(i.drop?.below_percent, 1, 99), spikeP = num(i.spike?.above_percent, 101, 10000)
  const leadP = num(i.leads?.below_percent, 1, 99), leadMin = num(i.leads?.min_avg, 1, 100000)
  if (min === null) return { ok: false, error: 'Minimum daily visits must be a whole number from 1 to 100000.' }
  if (dropP === null) return { ok: false, error: 'The drop threshold must be between 1% and 99% of the average.' }
  if (spikeP === null) return { ok: false, error: 'The spike threshold must be above 100% of the average (up to 10000%).' }
  if (leadP === null || leadMin === null) return { ok: false, error: 'The lead thresholds must be whole numbers (percent 1–99; minimum average at least 1).' }
  const ev = String(i.leads?.event_name ?? '').trim()
  if (!/^[A-Za-z0-9_]{1,40}$/.test(ev)) return { ok: false, error: 'The lead event name can only use letters, numbers and underscores (for example generate_lead).' }
  return { ok: true, value: { enabled: !!i.enabled, min_avg_sessions: min, drop: { on: !!i.drop?.on, below_percent: dropP }, spike: { on: !!i.spike?.on, above_percent: spikeP }, leads: { on: !!i.leads?.on, event_name: ev, below_percent: leadP, min_avg: leadMin } } }
}

export type Day = { date: string; sessions: number; leads: number }
export type Daily = { days: Day[]; host: string; leadEvent: string } | { error: string }

export async function report(token: string, property: string, body: object) {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e?.error?.message ?? `GA4 error (HTTP ${r.status})`) }
  return await r.json() as { rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[] }
}

/** Shared by the visit alerts and the daily summary: this site's GA4 property, the filter for its own pages and a service-account token (or the reason it is not available). wholeDomain = every page of the domain, for the totals of a series. */
export async function ga4Context(eventId: string, wholeDomain = false): Promise<{ token: string; property: string; host: string; label: string; siteFilter: object } | { error: string }> {
  const { data: site } = await supabaseAdmin.from('event_sites').select('id, live_url').eq('event_id', eventId).maybeSingle()
  if (!site) return { error: 'This event has no registered website.' }
  const { data: conn } = await supabaseAdmin.from('site_connections').select('property_ref').eq('site_id', site.id).eq('provider', 'ga4').maybeSingle()
  if (!conn?.property_ref) return { error: 'Google Analytics is not connected for this site yet.' }
  const scope = await siteScope(site.live_url as string | null)
  if (!scope) return { error: 'No live web address registered.' }
  const part = wholeDomain ? { ...scope, base: '/', without: [] } : scope
  const token = await getGoogleServiceAccountToken()
  if (!token) return { error: 'The Google connection is not configured on the server.' }
  return { token, property: conn.property_ref as string, host: scope.host, label: siteKey(part), siteFilter: ga4SiteFilter(part) }
}

/** Last 29 complete days (yesterday back), this site's own pages only. */
export async function fetchDaily(eventId: string, leadEvent: string): Promise<Daily> {
  const ctx = await ga4Context(eventId)
  if ('error' in ctx) return ctx
  const { token, label: host, siteFilter } = ctx
  const conn = { property_ref: ctx.property }
  const range = [{ startDate: '29daysAgo', endDate: 'yesterday' }]
  try {
    const [s, l] = await Promise.all([
      report(token, conn.property_ref as string, { dateRanges: range, dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }], dimensionFilter: siteFilter }),
      report(token, conn.property_ref as string, { dateRanges: range, dimensions: [{ name: 'date' }], metrics: [{ name: 'eventCount' }], dimensionFilter: { andGroup: { expressions: [siteFilter, { filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: leadEvent } } }] } } }),
    ])
    const sess = new Map((s.rows ?? []).map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)]))
    const lead = new Map((l.rows ?? []).map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)]))
    const dates: string[] = []
    for (let n = 29; n >= 1; n--) { const d = new Date(Date.now() - n * 86400000); dates.push(d.toISOString().slice(0, 10).replace(/-/g, '')) }
    return { host, leadEvent, days: dates.map(d => ({ date: d, sessions: sess.get(d) ?? 0, leads: lead.get(d) ?? 0 })) }
  } catch (e) { return { error: e instanceof Error ? e.message : 'Could not read Google Analytics.' } }
}

/* When may the comparison start? Google Analytics only counts visitors who accepted cookies, so the day a cookie banner goes on the figures drop for good. Comparing days after it with days before it
   would raise a false "visits fell" every morning for four weeks. Yesterday and its comparison days reach 29 days back, so the first fair morning is 30 days after the day the banner went on. */
export const FAIR_AFTER_DAYS = 30
export type BannerChange = { on: boolean; at: string }
/** Pure: since when has the banner been on without a break? Null = it is off, or never was on. */
export function onSince(changes: BannerChange[]): string | null {
  let since: string | null = null
  for (const c of [...changes].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) since = c.on ? since ?? c.at : null
  return since
}
/** Pure: the first day (YYYY-MM-DD) the alerts compare like with like. */
export const fairFrom = (since: string | null) => (since ? new Date(Date.parse(since) + FAIR_AFTER_DAYS * 86400000).toISOString().slice(0, 10) : null)
export const REMIND = { everyDays: 7, times: 3 }
/** Pure: is a reminder to switch the alerts on due? It stops when somebody decides (either way), and after three. */
export function reminderDue(s: { decided: boolean; from: string | null; today: string; sent: number; lastSent: string | null }): boolean {
  if (s.decided || !s.from || s.today < s.from || s.sent >= REMIND.times) return false
  return !s.lastSent || Date.parse(s.today) - Date.parse(s.lastSent.slice(0, 10)) >= REMIND.everyDays * 86400000
}

/** What the person who gets an alert should do, in their own hands. */
export const TODO: Record<string, string> = {
  drop: 'Open the website on your phone and check that it loads. If it does, ask whether a campaign ended, then open Tracking and press "Check now" to see that Google Analytics still runs.',
  spike: 'Open Ads & campaigns to see where the visits came from. If a campaign explains it, there is nothing to do. Many visits from one unknown source are usually robots: nothing to fix.',
  leads: 'Open Forms and run the check, then open an enquiry form on the website and see that it appears and can be filled in. If it does not, tell the person who looks after the website today.',
}

export type Alert = { key: string; text: string }
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1)

/** Pure: which thresholds does the latest day cross? days = oldest..newest (29 days), the newest being yesterday.
    Baseline = the same weekday in each of the 4 weeks before (days -8, -15, -22, -29). */
export function evaluate(a: VisitAlerts, days: Day[]): { alerts: Alert[]; yesterday: Day | null; avgSessions: number; avgLeads: number } {
  if (days.length < 29) return { alerts: [], yesterday: null, avgSessions: 0, avgLeads: 0 }
  const y = days[days.length - 1], same = [8, 15, 22, 29].map(n => days[days.length - n])
  const aS = avg(same.map(d => d.sessions)), aL = avg(same.map(d => d.leads))
  const alerts: Alert[] = []
  const basis = 'the same weekday over the previous 4 weeks'
  if (aS >= a.min_avg_sessions) {
    if (a.drop.on && y.sessions < aS * a.drop.below_percent / 100) alerts.push({ key: 'drop', text: `Visits fell: ${y.sessions} yesterday against an average of ${Math.round(aS)} on ${basis} (threshold: below ${a.drop.below_percent}% of that).` })
    if (a.spike.on && y.sessions > aS * a.spike.above_percent / 100) alerts.push({ key: 'spike', text: `Visits jumped: ${y.sessions} yesterday against an average of ${Math.round(aS)} on ${basis} (threshold: above ${a.spike.above_percent}% of that).` })
  }
  if (a.leads.on && aL >= a.leads.min_avg && y.leads < aL * a.leads.below_percent / 100) alerts.push({ key: 'leads', text: `Form leads (${a.leads.event_name}) fell: ${y.leads} yesterday against an average of ${aL.toFixed(1)} on ${basis} (threshold: below ${a.leads.below_percent}% of that).` })
  return { alerts, yesterday: y, avgSessions: aS, avgLeads: aL }
}
