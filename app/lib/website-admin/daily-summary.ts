import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { ga4Context, report } from './visit-alerts'
import { siteProfile, type SiteProfile } from './profiles'
import { dubaiYesterday } from './daily-summary-time'

/* Website daily summary email, moved here from the paused Cloudflare Worker. Two sources: HubSpot (contacts clearly tagged with this website's brand; the portal is SHARED with Magure and other Trescon brands, so every
   query is restricted to that brand's markers) and Google Analytics 4 (this site's own pages only). Read-only on both. Wording and figures are a DRAFT until Madhu approves; sending is OFF until an approver
   switches it on. A source that fails is left out of the email and reported, so one outage never blocks the other figures. */

export type SummarySettings = {
  enabled: boolean
  recipients: string[]
  send_time_dubai: string      // HH:MM, Dubai time (UTC+4, no DST)
  subject_prefix: string
  figures: Record<FigureKey, boolean>
}
export const FIGURE_KEYS = ['newContacts', 'forms', 'visitors', 'totals', 'industry', 'country', 'seniority', 'visits', 'leads', 'sources', 'pages', 'countries'] as const
export type FigureKey = (typeof FIGURE_KEYS)[number]
export const FIGURE_LABELS: Record<FigureKey, string> = {
  newContacts: 'New contacts', forms: 'Contacts who submitted a form', visitors: 'Known contacts who visited the site', totals: 'Contacts in HubSpot (total)',
  industry: 'New contacts by industry', country: 'New contacts by country', seniority: 'New contacts by seniority',
  visits: 'Website visits and people', leads: 'Form leads on the website', sources: 'Where visitors came from', pages: 'Most viewed pages', countries: 'Visitors by country',
}
export const defaultSummary = (short: string): SummarySettings => ({
  enabled: false, recipients: [], send_time_dubai: '08:00', subject_prefix: `${short} daily summary`,
  figures: Object.fromEntries(FIGURE_KEYS.map(k => [k, true])) as Record<FigureKey, boolean>,
})
const emailOk = (e: unknown): e is string => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim())

export function validateSummary(input: unknown): { ok: true; value: SummarySettings } | { ok: false; error: string } {
  const i = input as Partial<SummarySettings> | null
  if (!i || typeof i !== 'object') return { ok: false, error: 'Settings missing.' }
  if (!Array.isArray(i.recipients) || i.recipients.length > 20 || !i.recipients.every(emailOk)) return { ok: false, error: 'Recipients must be up to 20 valid email addresses.' }
  const recipients = [...new Set(i.recipients.map(e => e.trim().toLowerCase()))]
  if (i.enabled && recipients.length === 0) return { ok: false, error: 'Add at least one recipient before switching the daily email on.' }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(i.send_time_dubai ?? ''))) return { ok: false, error: 'Send time must look like 08:00.' }
  const subject = String(i.subject_prefix ?? 'Daily summary').replace(/[\r\n<>]/g, ' ').trim().slice(0, 60) || 'Daily summary'
  const figures = Object.fromEntries(FIGURE_KEYS.map(k => [k, !!i.figures?.[k]])) as Record<FigureKey, boolean>
  return { ok: true, value: { enabled: !!i.enabled, recipients, send_time_dubai: String(i.send_time_dubai), subject_prefix: subject, figures } }
}

/* ------------------------------------------------------------------ HubSpot */
const HS = 'https://api.hubapi.com'
const INDUSTRY_PROPS = ['industry_sector_l1', 'industry_field', 'industry_sector_sf']   // enriched L1 first, then the older form fields
type Filter = { propertyName: string; operator: string; value?: string; values?: string[] }
/* A contact belongs to a website when any of these is true. An edition of a series counts only contacts whose latest form was for its brand AND country: the consent marker names the brand alone. */
export function groupsFor(site: SiteProfile): { filters: Filter[] }[] {
  if (site.country) return [{ filters: [{ propertyName: 'form_event_brand', operator: 'EQ', value: site.brand }, { propertyName: 'form_event_country', operator: 'EQ', value: site.country },
    ...(site.sourceForms?.length ? [{ propertyName: 'consent_source_form', operator: 'IN', values: site.sourceForms.map(n => n.toLowerCase()) }] : [])] }]   // HubSpot compares lists in lower case
  const g: { filters: Filter[] }[] = [
    { filters: [{ propertyName: 'form_event_brand', operator: 'EQ', value: site.brand }] },
    { filters: [{ propertyName: 'events_consented', operator: 'CONTAINS_TOKEN', value: site.brand }] },
  ]
  if (site.visitorProperty) g.push({ filters: [{ propertyName: site.visitorProperty, operator: 'GTE', value: '1' }] })
  return g
}
type Contact = { properties: Record<string, string | null> }
type Tally = { name: string; count: number }[]

export async function hubspotKey(): Promise<string | null> {
  return (await getGlobalSecret(GLOBAL_SECRET_IDS.hubspotDfsSummaryKey)) || process.env.HUBSPOT_DFS_SUMMARY_KEY || null
}
async function hsSearch(key: string, body: object): Promise<{ total: number; results: Contact[]; paging?: { next?: { after: string } } }> {
  const go = () => fetch(`${HS}/crm/v3/objects/contacts/search`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  let r = await go()
  for (let i = 0; r.status === 429 && i < 4; i++) { await new Promise(ok => setTimeout(ok, 1100)); r = await go() }   // the account allows a few searches a second, shared with everyone who uses it
  if (!r.ok) throw new Error(`HubSpot search failed (HTTP ${r.status})`)
  return r.json()
}
function tally(rows: Contact[], keys: string[]): Tally {
  const m: Record<string, number> = {}
  for (const r of rows) { const v = keys.map(k => (r.properties[k] ?? '').trim()).find(Boolean) || 'Not provided'; m[v] = (m[v] ?? 0) + 1 }
  return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))
}
export type HubspotFigures = { total: number; newContacts: number; formSubmitters: number; knownVisitors: number | null; byIndustry: Tally; byCountry: Tally; bySeniority: Tally }
export async function hubspotFigures(key: string, window: { from: number; to: number }, site: SiteProfile): Promise<HubspotFigures> {
  const within = (propertyName: string): Filter[] => [{ propertyName, operator: 'GTE', value: String(window.from) }, { propertyName, operator: 'LT', value: String(window.to) }]
  const groups = groupsFor(site)
  const withFilter = (extra: Filter[]) => groups.map(g => ({ filters: [...g.filters, ...extra] }))
  const total = (await hsSearch(key, { filterGroups: groups, limit: 1 })).total
  const props = [...INDUSTRY_PROPS, 'country', 'hs_seniority', 'createdate']
  const created: Contact[] = []; let after: string | undefined
  do {
    const d = await hsSearch(key, { filterGroups: withFilter(within('createdate')), properties: props, limit: 100, ...(after ? { after } : {}) })
    created.push(...d.results); after = d.paging?.next?.after
  } while (after && created.length < 2000)
  const converted = await hsSearch(key, { filterGroups: withFilter(within('recent_conversion_date')), limit: 1 })
  const active = site.visitorProperty ? await hsSearch(key, { filterGroups: [{ filters: [{ propertyName: site.visitorProperty, operator: 'GTE', value: '1' }, ...within('hs_analytics_last_visit_timestamp')] }], limit: 1 }) : null
  return { total, newContacts: created.length, formSubmitters: converted.total, knownVisitors: active ? active.total : null, byIndustry: tally(created, INDUSTRY_PROPS), byCountry: tally(created, ['country']), bySeniority: tally(created, ['hs_seniority']) }
}

/* ------------------------------------------------------------------ Google Analytics */
/** The five most viewed pages that exist: bots and mangled links also show up in Google Analytics. A page is left out only when the site itself answers "not found". */
async function realPages(host: string, rows: Tally): Promise<Tally> {
  const found = await Promise.all(rows.map(async r => {
    if (!r.name.startsWith('/') || r.name.startsWith('//')) return false
    try { const x = await fetch(`https://${host}${r.name}`, { method: 'HEAD', signal: AbortSignal.timeout(5000) }); return x.status !== 404 && x.status !== 410 } catch { return true }
  }))
  return rows.filter((_, i) => found[i]).slice(0, 5)
}
export type Ga4Figures = { host: string; sessions: number; users: number; newUsers: number; leads: number; sources: Tally; pages: Tally; countries: Tally }
export async function ga4Figures(eventId: string, wholeDomain = false): Promise<Ga4Figures | { error: string }> {
  const ctx = await ga4Context(eventId, wholeDomain)
  if ('error' in ctx) return ctx
  const { token, property, host, label, siteFilter } = ctx
  const range = [{ startDate: 'yesterday', endDate: 'yesterday' }]
  const top = (dim: string, metric: string, limit = 5) => report(token, property, { dateRanges: range, dimensions: [{ name: dim }], metrics: [{ name: metric }], dimensionFilter: siteFilter, orderBys: [{ metric: { metricName: metric }, desc: true }], limit })
  const asTally = (d: Awaited<ReturnType<typeof report>>): Tally => (d.rows ?? []).map(r => ({ name: r.dimensionValues[0].value || '(not set)', count: Number(r.metricValues[0].value) }))
  try {
    const [t, lead, src, pg, geo] = await Promise.all([
      report(token, property, { dateRanges: range, metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'newUsers' }], dimensionFilter: siteFilter }),
      report(token, property, { dateRanges: range, metrics: [{ name: 'eventCount' }], dimensionFilter: { andGroup: { expressions: [siteFilter, { filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: 'generate_lead' } } }] } } }),
      top('sessionDefaultChannelGroup', 'sessions'), top('pagePath', 'screenPageViews', 20), top('country', 'sessions'),
    ])
    const m = t.rows?.[0]?.metricValues ?? []
    return { host: label, sessions: Number(m[0]?.value ?? 0), users: Number(m[1]?.value ?? 0), newUsers: Number(m[2]?.value ?? 0), leads: Number(lead.rows?.[0]?.metricValues?.[0]?.value ?? 0), sources: asTally(src), pages: await realPages(host, asTally(pg)), countries: asTally(geo) }
  } catch (e) { return { error: e instanceof Error ? e.message : 'Could not read Google Analytics.' } }
}

/* ------------------------------------------------------------------ the email */
/* eslint-disable no-restricted-syntax -- email HTML: mail clients cannot read CSS custom properties, literal colours are required (same as app/lib/email/render-template.ts) */
export const esc = (s: unknown) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
export const table = (title: string, rows: Tally, unit = '') =>
  `<h3 style="margin:22px 0 6px;font-size:15px;color:#1b2a41">${esc(title)}</h3>` + (rows.length
    ? `<table cellpadding="6" style="border-collapse:collapse;font-size:14px;min-width:260px">${rows.slice(0, 8).map(r => `<tr><td style="border-bottom:1px solid #e5e7eb">${esc(r.name)}</td><td style="border-bottom:1px solid #e5e7eb;text-align:right"><b>${r.count}</b>${unit}</td></tr>`).join('')}</table>`
    : '<p style="margin:0;color:#6b7280;font-size:14px">None</p>')
export const line = (label: string, value: number | string) => `<tr><td style="padding:6px 16px 6px 0">${esc(label)}</td><td style="text-align:right"><b style="font-size:18px">${esc(value)}</b></td></tr>`

export type Built = { subject: string; html: string; problems: string[]; hubspot: HubspotFigures | null; ga4: Ga4Figures | null }
export async function buildSummary(eventId: string, s: SummarySettings): Promise<Built> {
  const problems: string[] = []
  const f = s.figures
  const wantsHs = f.newContacts || f.forms || f.visitors || f.totals || f.industry || f.country || f.seniority
  const wantsGa = f.visits || f.leads || f.sources || f.pages || f.countries
  let hubspot: HubspotFigures | null = null, ga4: Ga4Figures | null = null
  const site = await siteProfile(eventId)
  const day = dubaiYesterday()
  if (wantsHs && !site) problems.push('HubSpot: contact figures are not set up for this website.')
  else if (wantsHs && site) {
    const key = await hubspotKey()
    if (!key) problems.push('HubSpot: no read-only key has been saved yet, so contact figures are left out.')
    else { try { hubspot = await hubspotFigures(key, day, site) } catch (e) { problems.push(`HubSpot: ${e instanceof Error ? e.message : 'failed'}; contact figures are left out.`) } }
  }
  if (wantsGa) {
    const g = await ga4Figures(eventId)
    if ('error' in g) problems.push(`Google Analytics: ${g.error} Website figures are left out.`); else ga4 = g
  }
  const parts: string[] = []
  if (hubspot) {
    const top: string[] = []
    if (f.newContacts) top.push(line('New contacts', hubspot.newContacts))
    if (f.forms) top.push(line('Contacts who submitted a form', hubspot.formSubmitters))
    if (f.visitors && hubspot.knownVisitors !== null) top.push(line('Known contacts who visited the site', hubspot.knownVisitors))
    if (f.totals) top.push(line(`${site?.short ?? ''} contacts in HubSpot (total)`, hubspot.total))
    if (top.length) parts.push(`<table style="font-size:15px;margin-top:8px">${top.join('')}</table>`)
    if (f.industry) parts.push(table('New contacts by industry', hubspot.byIndustry))
    if (f.country) parts.push(table('New contacts by country', hubspot.byCountry))
    if (f.seniority) parts.push(table('New contacts by seniority', hubspot.bySeniority))
  }
  if (ga4) {
    const top: string[] = []
    if (f.visits) { top.push(line('Website visits yesterday', ga4.sessions)); top.push(line('People who visited', ga4.users)); top.push(line('...of them new', ga4.newUsers)) }
    if (f.leads) top.push(line('Form leads on the website', ga4.leads))
    if (top.length) parts.push(`<h3 style="margin:22px 0 6px;font-size:15px;color:#1b2a41">Website (${esc(ga4.host)}, yesterday)</h3><table style="font-size:15px">${top.join('')}</table>`)
    if (f.sources) parts.push(table('Where visitors came from', ga4.sources))
    if (f.pages) parts.push(table('Most viewed pages', ga4.pages))
    if (f.countries) parts.push(table('Visitors by country', ga4.countries))
  }
  const notes = ['Website figures come from Google Analytics and only count visitors who accepted cookies, so they are lower than real traffic.',
    `Contact figures: the same day, midnight to midnight Dubai time. Only contacts clearly tagged as ${site?.name ?? 'this event'} are counted. Industry comes from enrichment where available; "Not provided" means the person was not asked or has not been enriched yet.`]
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:620px;margin:0 auto;padding:16px">
<h2 style="margin:0 0 2px;color:#1b2a41">${esc(site?.name ?? 'Website')}: daily summary</h2>
<p style="margin:0 0 12px;color:#6b7280;font-size:13px">For ${esc(day.label)} (Dubai time)</p>
${parts.length ? parts.join('\n') : '<p>No figures are available right now.</p>'}
${problems.length ? `<p style="margin:18px 0 0;padding:10px;background:#fef3c7;font-size:13px">${problems.map(esc).join('<br>')}</p>` : ''}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0 8px">
<p style="color:#6b7280;font-size:12px;line-height:1.5">${notes.map(esc).join('<br>')}</p>
</body></html>`
  const n = hubspot?.newContacts
  return { subject: `${s.subject_prefix}${n === undefined ? '' : `: ${n} new contact${n === 1 ? '' : 's'}`}`, html, problems, hubspot, ga4 }
}
/* eslint-enable no-restricted-syntax */
