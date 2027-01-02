// event-dates: project-dates-ok — sorting only: orders the editions in the email with eventDays() (event days, else project dates)
import { supabaseAdmin } from '@/app/lib/supabase'
import { eventDays } from '@/app/lib/events/event-days'
import { buildSummary, esc, ga4Figures, hubspotFigures, hubspotKey, line, table, type Built, type Ga4Figures, type HubspotFigures, type SummarySettings } from './daily-summary'
import { dubaiYesterday } from './daily-summary-time'
import { profileForUrl, siteProfile, type SiteProfile } from './profiles'
import { editionProfile } from './site-details'
import { liveDetails } from './site-details-store'
import { sourceForms } from './site-forms-store'
import { quietWebsites } from './site-in-setup'
import { liveBanner } from './site-setup-store'
import { allSites } from './sites'

/* The daily email of a series (World AI Show): one email for all its websites, with an overview, a section per edition and the series page last. An edition joins as soon as its setup is
   approved ("Set up a website") and leaves when its website is archived; nobody edits this email. The figures and rules are those of the single-website email (daily-summary.ts); only the layout differs. */

/** tracked = the shared banner and tracking are switched on for this website; without it, no visits means "not measured", not zero. */
export type SeriesPart = { site: SiteProfile; tracked: boolean; sharedWith?: string[]; hubspot: HubspotFigures | null; ga4: Ga4Figures | null }
export type SeriesFigures = { name: string; parts: SeriesPart[]; all: { hubspot: HubspotFigures | null; ga4: Ga4Figures | null }; problems: string[] }

const wantsHubspot = (f: SummarySettings['figures']) => f.newContacts || f.forms || f.totals || f.industry || f.country || f.seniority
const wantsGoogle = (f: SummarySettings['figures']) => f.visits || f.leads || f.sources || f.pages || f.countries

type Member = { id: string; site: SiteProfile; start: string | null }
/** Editions by event date (no date yet: after the dated ones, by name), the series page last. */
export const memberOrder = (a: Member, b: Member) => Number(!!a.site.seriesHome) - Number(!!b.site.seriesHome) || (a.start ?? '9999').localeCompare(b.start ?? '9999') || a.site.name.localeCompare(b.site.name)

/** Every current website of a series: the ones the team set up, without the archived ones and the ones that are still being set up. */
export async function seriesMembers(series: string): Promise<Member[]> {
  const [sites, details, inSetup] = await Promise.all([allSites(), liveDetails(), quietWebsites()])
  const found = sites.filter(x => !x.archived && !inSetup.has(x.anchorId)).map(x => ({ row: x, site: profileForUrl(x.siteUrl) ?? editionProfile(details.get(x.anchorId), x.siteUrl) })).filter((x): x is { row: typeof x.row; site: SiteProfile } => x.site?.series === series)
  if (!found.length) return []
  const { data } = await supabaseAdmin.from('events').select('id, actual_start_date, actual_end_date, event_date, end_date').in('id', found.map(x => x.row.currentEventId))
  const start = new Map((data ?? []).map(e => [e.id as string, eventDays(e).start]))
  return found.map(x => ({ id: x.row.anchorId, site: x.site, start: start.get(x.row.currentEventId) ?? null })).sort(memberOrder)
}

async function collect(anchorId: string, home: SiteProfile, s: SummarySettings): Promise<SeriesFigures> {
  const day = dubaiYesterday(), problems: string[] = [], hs = wantsHubspot(s.figures), ga = wantsGoogle(s.figures)
  const key = hs ? await hubspotKey() : null
  if (hs && !key) problems.push('HubSpot: no read-only key has been saved yet, so contact figures are left out.')
  const contacts = async (site: SiteProfile, label: string) => {
    if (!key) return null
    try { return await hubspotFigures(key, day, site) } catch (e) { problems.push(`${label}, HubSpot: ${e instanceof Error ? e.message : 'failed'}; contact figures are left out.`); return null }
  }
  const visits = async (id: string, label: string, wholeDomain = false) => {
    if (!ga) return null
    const g = await ga4Figures(id, wholeDomain)
    if ('error' in g) { problems.push(`${label}, Google Analytics: ${g.error} Website figures are left out.`); return null }
    return g
  }
  const members = await seriesMembers(home.series!)
  // Two editions in one country: counted by their own forms, once the forms of ALL editions in that country are known (Websites > Forms). Until then both show the figures of the country, and the email says so.
  const twins = (m: Member) => members.filter(o => o.id !== m.id && !!m.site.country && o.site.country === m.site.country), own = await sourceForms(members.filter(m => twins(m).length).map(m => m.id))
  const known = (m: Member) => { const lists = [m, ...twins(m)].map(x => own.get(x.id) ?? []), all = lists.flat(); return lists.every(l => l.length) && new Set(all).size === all.length }   // a form used by both editions cannot tell them apart
  const [allGa, allHs] = await Promise.all([visits(anchorId, home.name, true), contacts(home, home.name)])
  const parts: SeriesPart[] = []
  // One website after the other: HubSpot allows only a few searches a second.
  for (const m of members) {
    const label = m.site.seriesHome ? 'Series page' : m.site.name
    // The series page has no contact marker of its own: its contacts are the series total above.
    const [ga4, hubspot, banner] = await Promise.all([visits(m.id, label), m.site.seriesHome ? null : contacts(twins(m).length && known(m) ? { ...m.site, sourceForms: own.get(m.id) } : m.site, label), liveBanner(m.id)])
    const sharedWith = known(m) ? [] : twins(m).map(o => o.site.name)
    parts.push({ site: m.site, tracked: banner.on, sharedWith, ga4: ga4 && !ga4.sessions && !banner.on ? null : ga4, hubspot })
  }
  return { name: home.name, parts, all: { hubspot: allHs, ga4: allGa }, problems }
}

/* eslint-disable no-restricted-syntax -- email HTML: mail clients cannot read CSS custom properties, literal colours are required (same as daily-summary.ts) */
export function renderSeries(d: SeriesFigures, s: SummarySettings, dayLabel: string): { subject: string; html: string } {
  const f = s.figures, dash = (n: number | undefined | null) => (n === undefined || n === null ? '–' : String(n))
  type Col = [string, (p: { hubspot: HubspotFigures | null; ga4: Ga4Figures | null }) => number | undefined]
  const cols: Col[] = [
    ...(f.visits ? [['Visits', p => p.ga4?.sessions], ['People', p => p.ga4?.users]] as Col[] : []),
    ...(f.leads ? [['Form leads', p => p.ga4?.leads]] as Col[] : []),
    ...(f.newContacts ? [['New contacts', p => p.hubspot?.newContacts]] as Col[] : []),
  ]
  const cell = 'padding:7px 8px;border-bottom:1px solid #e5e7eb', num = `${cell};text-align:right`
  const row = (name: string, p: Parameters<Col[1]>[0], bold = false) => `<tr><td style="${cell}">${bold ? `<b>${esc(name)}</b>` : esc(name)}</td>${cols.map(([, get]) => `<td style="${num}">${bold ? `<b>${dash(get(p))}</b>` : dash(get(p))}</td>`).join('')}</tr>`
  const title = (p: SeriesPart) => (p.site.seriesHome ? 'Series page and blog' : p.site.name)
  const short = (p: SeriesPart) => title(p).replace(`${d.name} `, '')
  const given = (rows: { name: string; count: number }[]) => rows.some(r => r.name !== 'Not provided')
  const overview = cols.length ? `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px;margin-top:8px"><tr><td style="${cell}"></td>${cols.map(([h]) => `<td style="${num};color:#6b7280;font-size:12px">${esc(h)}</td>`).join('')}</tr>
${d.parts.map(p => row(short(p), p)).join('\n')}
${row('Whole series', d.all, true)}</table>` : ''

  const section = (p: SeriesPart) => {
    const top: string[] = [], out: string[] = []
    if (p.hubspot && f.forms) top.push(line('Contacts who submitted a form', p.hubspot.formSubmitters))
    if (p.hubspot && f.totals) top.push(line('Contacts in HubSpot (total)', p.hubspot.total))
    if (top.length) out.push(`<table style="font-size:15px">${top.join('')}</table>`)
    if (p.hubspot && p.sharedWith?.length) out.push(`<p style="margin:6px 0 0;color:#6b7280;font-size:14px">These contacts are for ${esc(p.site.country)} as a whole. They are the same people as under ${esc(p.sharedWith.join(' and '))}, because EventPilot does not know yet which forms belong to which website. Open Websites, then Forms, and run the check for each of them.</p>`)
    if (p.hubspot?.newContacts) {
      if (f.industry && given(p.hubspot.byIndustry)) out.push(table('New contacts by industry', p.hubspot.byIndustry))
      if (f.country && given(p.hubspot.byCountry)) out.push(table('New contacts by country', p.hubspot.byCountry))
      if (f.seniority && given(p.hubspot.bySeniority)) out.push(table('New contacts by seniority', p.hubspot.bySeniority))
    }
    if (p.ga4?.sessions) {
      if (f.sources) out.push(table('Where visitors came from', p.ga4.sources))
      if (f.pages) out.push(table('Most viewed pages', p.ga4.pages))
      if (f.countries) out.push(table('Visitors by country', p.ga4.countries))
    } else if (wantsGoogle(f) && (p.ga4 || !p.tracked)) out.push(`<p style="margin:6px 0 0;color:#6b7280;font-size:14px">${p.ga4 ? 'No website visits were recorded yesterday.' : 'Website visits are not measured yet: the shared cookie banner and tracking are not switched on for this website.'}</p>`)
    return `<h2 style="margin:32px 0 6px;padding-top:16px;border-top:2px solid #1b2a41;font-size:18px;color:#1b2a41">${esc(title(p))}</h2>${out.join('\n') || '<p style="margin:0;color:#6b7280;font-size:14px">No figures are available.</p>'}`
  }
  const notes = ['Website figures come from Google Analytics and only count visitors who accepted cookies, so they are lower than real traffic. Someone who visits two editions counts once in "Whole series", so the lines can add up to more.',
    `Contact figures: the same day, midnight to midnight Dubai time. A contact is counted under the edition of the latest form they filled in. "Whole series" also includes contacts who agreed to ${d.name} updates.`]
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:620px;margin:0 auto;padding:16px">
<h1 style="margin:0 0 2px;font-size:22px;color:#1b2a41">${esc(d.name)}: daily summary</h1>
<p style="margin:0 0 12px;color:#6b7280;font-size:13px">For ${esc(dayLabel)} (Dubai time)</p>
${d.problems.length ? `<p style="margin:0 0 12px;padding:10px;background:#fef3c7;font-size:13px">${d.problems.map(esc).join('<br>')}</p>` : ''}
${overview}
${d.parts.map(section).join('\n')}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:28px 0 8px">
<p style="color:#6b7280;font-size:12px;line-height:1.5">${notes.map(esc).join('<br>')}</p>
</body></html>`
  const n = d.all.hubspot?.newContacts
  return { subject: `${s.subject_prefix}${n === undefined ? '' : `: ${n} new contact${n === 1 ? '' : 's'}`}`, html }
}
/* eslint-enable no-restricted-syntax */

/** The daily email of a website: its own, or for the home of a series the one email of the whole series. */
export async function buildDailyEmail(anchorId: string, s: SummarySettings): Promise<Built> {
  const site = await siteProfile(anchorId)
  if (!site?.seriesHome) return buildSummary(anchorId, s)
  const d = await collect(anchorId, site, s)
  return { ...renderSeries(d, s, dubaiYesterday().label), problems: d.problems, hubspot: d.all.hubspot, ga4: d.all.ga4 }
}
