import { recheckCanonical, recheckEventData, type Recheck } from './recheck'
import type { Classified, Level, Link, Status, Step } from './types'

/* Playbooks: what the system does for each kind of signal.
   Level 0 log only | 1 act automatically and report | 2 guarded change (disabled in phase 1) | 3 a person must act.
   Rules that never bend: billing, security, permissions, legal terms, wording and DNS are always level 3.
   Level 1 here means a read-only re-check of a registered site; nothing is changed on any site. */

export type Decision = { level: Level; status: Status; handled: { action: string; ok: boolean; detail: string }[]; steps: Step[]; links: Link[]; recheck?: Recheck }
export type Ctx = { registered: Set<string>; enabled: (kind: string) => boolean; actions?: { wwwRedirect: (domain: string) => Promise<{ ok: boolean; detail: string; changeId?: string }>; canonicalFix?: (domain: string) => Promise<{ ok: boolean; detail: string; changeId?: string }> } }

const GSC = 'https://search.google.com/search-console'
const scLink = (site: string | null, path = ''): Link => ({ label: 'Open Search Console', url: `${GSC}${path}${site ? `?resource_id=${encodeURIComponent('sc-domain:' + site)}` : ''}` })

export const PLAYBOOK_KINDS: { kind: string; label: string; autoLevel: Level; default: boolean }[] = [
  { kind: 'gsc_milestone', label: 'Search Console milestone', autoLevel: 0, default: true },
  { kind: 'gsc_events_critical', label: 'Event data problem: re-check the live page', autoLevel: 1, default: true },
  { kind: 'gsc_events_noncritical', label: 'Event data suggestion', autoLevel: 0, default: true },
  { kind: 'gsc_index_duplicate_canonical', label: 'Duplicate without canonical: re-check the live page', autoLevel: 1, default: true },
  { kind: 'gsc_index_noindex', label: 'Excluded by noindex', autoLevel: 0, default: true },
  { kind: 'cf_www_redirect', label: 'Add a www to main-address redirect in Cloudflare (needs a saved token)', autoLevel: 2, default: true },
  { kind: 'gh_canonical_fix', label: 'Fix a missing or wrong canonical tag through a pull request (automatic merge, verified, auto-revert)', autoLevel: 2, default: true },
  { kind: 'gsc_index_other', label: 'Other indexing reasons', autoLevel: 3, default: true },
  { kind: 'gcp_workspace_policy', label: 'Google Cloud Workspace policy change', autoLevel: 3, default: true },
]

const done = (handled: Decision['handled'], level: Level = 0): Decision => ({ level, status: 'done_auto', handled, steps: [], links: [] })
const human = (steps: Step[], links: Link[], handled: Decision['handled'] = [], recheck?: Recheck): Decision => ({ level: 3, status: 'needs_human', handled, steps, links, recheck })

export async function decide(c: Classified, ctx: Ctx): Promise<Decision> {
  const site = c.site_domain
  const canCheck = !!site && ctx.registered.has(site) && ctx.enabled(c.kind)

  switch (c.kind) {
    case 'gsc_milestone':
      return done([{ action: 'log', ok: true, detail: 'Good news. Logged only.' }])

    case 'gsc_events_noncritical':
      return done([{ action: 'log', ok: true, detail: 'Optional suggestion (for example ticket offers). The page still shows normally. Logged only.' }])

    case 'gsc_index_noindex':
      return done([{ action: 'log', ok: true, detail: 'A noindex tag is usually intentional for forms and thank-you pages. Logged only. If you want a page indexed, remove its noindex tag.' }])

    case 'gsc_events_critical': {
      const steps: Step[] = [
        { title: 'Find out whether the event dates are confirmed', detail: 'Google needs a start date to show the page as an event. Do not invent dates.' },
        { title: 'Add the start date (and end date, venue) to the site', detail: 'For the Dubai FinTech Summit site this is src/data/event.ts in the dubaifintechsummit-web repo. For other sites, add startDate to their Event structured data.' },
        { title: 'Or remove the Event data until the dates are known', detail: 'A page with no Event data cannot trigger this notice.' },
        { title: 'Mark this signal resolved', detail: 'Google clears the notice after its next crawl, usually within days.', link: GSC },
      ]
      if (!canCheck) return human(steps, [scLink(site)], [{ action: 'recheck', ok: false, detail: site ? 'Not re-checked: this site is not in the Site Registry.' : 'No site named in the email.' }])
      const r = await recheckEventData(site!)
      return r.fixed ? { ...done([{ action: 'recheck', ok: true, detail: r.detail }], 1), recheck: r } : human(steps, [scLink(site), { label: 'Live page', url: `https://${site}/` }], [{ action: 'recheck', ok: true, detail: r.detail }], r)
    }

    case 'gsc_index_duplicate_canonical': {
      const steps: Step[] = [
        { title: 'Open the indexing report and note the affected pages', detail: 'Search Console lists them under "Duplicate without user-selected canonical".', link: `${GSC}/index` },
        { title: 'Make sure every page has a canonical tag', detail: 'Each page needs <link rel="canonical" href="https://' + (site ?? 'your-domain') + '/its-own-path/">. In the site repo this belongs in the shared head/layout.' },
        { title: 'Send www to the main address', detail: 'In Cloudflare add a 301 Redirect Rule from www.' + (site ?? 'your-domain') + ' to https://' + (site ?? 'your-domain') + ' so only one address serves each page.' },
        { title: 'Submit a sitemap', detail: 'In Search Console, Sitemaps, add the sitemap address if one is not listed.', link: `${GSC}/sitemaps` },
        { title: 'Mark this signal resolved', detail: 'Optionally click "Validate fix" in the indexing report.' },
      ]
      if (!canCheck) return human(steps, [scLink(site, '/index')], [{ action: 'recheck', ok: false, detail: site ? 'Not re-checked: this site is not in the Site Registry.' : 'No site named in the email.' }])
      let r = await recheckCanonical(site!)
      const acted: Decision['handled'] = []
      if (!r.fixed && r.selfCanonicalOk && r.www === 'separate_copy' && ctx.actions && ctx.enabled('cf_www_redirect')) {
        const a = await ctx.actions.wwwRedirect(site!)
        acted.push({ action: 'cf_www_redirect', ok: a.ok, detail: a.detail, ...(a.changeId ? { changeId: a.changeId } : {}) } as Decision['handled'][number])
        if (a.ok) { r = await recheckCanonical(site!); if (r.fixed) return { ...done([...acted, { action: 'recheck', ok: true, detail: r.detail + ' Google clears the notice after its next crawl.' }], 2), recheck: r } }
      }
      if (!r.fixed && r.selfCanonicalOk === false && ctx.actions?.canonicalFix && ctx.enabled('gh_canonical_fix')) {
        const a = await ctx.actions.canonicalFix(site!)
        acted.push({ action: 'gh_canonical_fix', ok: a.ok, detail: a.detail, ...(a.changeId ? { changeId: a.changeId } : {}) } as Decision['handled'][number])
        if (a.ok && a.changeId) return { ...done([...acted, { action: 'recheck', ok: true, detail: 'Waiting for the site to deploy; the live page is verified automatically next.' }], 2), recheck: r }
      }
      return r.fixed ? { ...done([...acted, { action: 'recheck', ok: true, detail: r.detail + ' Google clears the notice after its next crawl.' }], 1), recheck: r } : human(steps, [scLink(site, '/index'), { label: 'Live page', url: `https://${site}/` }], [...acted, { action: 'recheck', ok: true, detail: r.detail }], r)
    }

    case 'gcp_workspace_policy':
      return human([
        { title: 'Check whether any project lets AI agents read Gmail, Drive or Calendar', detail: 'The change only affects AI agents calling Workspace REST APIs. Fixed, rule-based code is not affected. EventPilot reads mail through Microsoft Graph, not Gmail.' },
        { title: 'If nothing does, mark this signal resolved', detail: 'No other action is needed.' },
        { title: 'If something does, switch it to Google\'s MCP servers and pick a usage tier', detail: 'Enforcement starts on the deadline shown. Charges for the Scaled tier start 1 April 2027.', link: 'https://console.cloud.google.com/' },
      ], [{ label: 'Google Cloud console', url: 'https://console.cloud.google.com/' }])

    case 'gsc_index_other':
      return human([
        { title: 'Open the indexing report and read the new reason', detail: 'Decide whether the affected pages should be indexed.', link: `${GSC}/index` },
        { title: 'Fix the cause, or accept it if intentional', detail: 'Then mark this signal resolved.' },
      ], [scLink(site, '/index')])

    case 'ai_needs_human':
      return human([
        { title: 'Read the original email', detail: 'The system summarised it but this one is not covered by a playbook yet. The sender is named in the title.' },
        { title: 'Do what it asks, or decide it needs nothing', detail: 'Then mark this signal resolved.' },
      ], [])

    default:
      return done([{ action: 'log', ok: true, detail: 'No action needed. Logged only.' }])
  }
}
