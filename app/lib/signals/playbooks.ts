import { recheckCanonical, recheckEventData, type Recheck } from './recheck'
import type { Classified, Level, Link, Status, Step } from './types'

/* Playbooks: what the system does for each kind of signal.
   Level 0 log only | 1 act automatically and report | 2 guarded change (disabled in phase 1) | 3 a person must act.
   Rules that never bend: billing, security, permissions, legal terms, wording and DNS are always level 3.
   Level 1 here means a read-only re-check of a registered site; nothing is changed on any site. */

export type Decision = { level: Level; status: Status; handled: { action: string; ok: boolean; detail: string }[]; steps: Step[]; links: Link[]; recheck?: Recheck }
export type Ctx = { registered: Set<string>; /** the Search Console property saved for a website, exactly as Google names it */ property?: (domain: string) => string | null; enabled: (kind: string) => boolean; actions?: { wwwRedirect: (domain: string) => Promise<{ ok: boolean; detail: string; changeId?: string }>; canonicalFix?: (domain: string) => Promise<{ ok: boolean; detail: string; changeId?: string }> } }

const GSC = 'https://search.google.com/search-console'

/* What to look for, per reason Google gives. Written for somebody who has never opened Search Console. */
const REASONS: [RegExp, string][] = [
  [/alternate page with proper canonical/i, 'Addresses with ?utm_, ?gclid or ?ref are only copies of a page: nothing to do. But if a page of its own is listed (for example /agenda or /attend), that is a fault: the page tells Google that another page is the real one. Send those addresses to the person who looks after the website code; each page must name itself as canonical.'],
  [/page with redirect/i, 'Old addresses that forward to a new one are fine. Act only if a page you want in Google is listed.'],
  [/not found \(404\)/i, 'Pages that were removed on purpose are fine. If a listed page has moved, ask for a redirect to its new address.'],
  [/soft 404/i, 'Google thinks these pages are empty. Open each one: if it has real content, ask for the page to be checked; if it is empty, remove it or redirect it.'],
  [/blocked by robots|403|401/i, 'The website refuses Google on these addresses. Fine for private or system pages; a fault for a page visitors should find.'],
  [/currently not indexed/i, 'Google knows these pages and decided not to show them yet. Fine for forms and old pages. For an important page, make sure it has its own text and is linked from the menu.'],
  [/google chose different canonical/i, 'Google thinks these pages are the same as another page. Fine for real copies; otherwise the page needs its own text.'],
]
const lookFor = (reason: unknown) => REASONS.find(([re]) => typeof reason === 'string' && re.test(reason))?.[1] ?? 'Decide for each address whether visitors should find it on Google. Forms, thank-you pages and old pages need nothing.'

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
  const property = (site && ctx.property?.(site)) || null
  // Straight to the right website. Without a saved property the person chooses it at the top left.
  const gsc = (path = '') => `${GSC}${path}${property ? `?resource_id=${encodeURIComponent(property)}` : ''}`
  const scLink = (path = ''): Link => ({ label: 'Open Search Console', url: gsc(path) })
  const choose = property || !site ? '' : ` Choose ${site} at the top left first.`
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
        { title: 'Mark this signal resolved', detail: 'Google clears the notice after its next crawl, usually within days.', link: gsc() },
      ]
      if (!canCheck) return human(steps, [scLink()], [{ action: 'recheck', ok: false, detail: site ? 'Not re-checked: this site is not in the Site Registry.' : 'No site named in the email.' }])
      const r = await recheckEventData(site!)
      return r.fixed ? { ...done([{ action: 'recheck', ok: true, detail: r.detail }], 1), recheck: r } : human(steps, [scLink(), { label: 'Live page', url: `https://${site}/` }], [{ action: 'recheck', ok: true, detail: r.detail }], r)
    }

    case 'gsc_index_duplicate_canonical': {
      const steps: Step[] = [
        { title: 'Open the indexing report and note the affected pages', detail: 'Search Console lists them under "Duplicate without user-selected canonical".' + choose, link: gsc('/index') },
        { title: 'Make sure every page has a canonical tag', detail: 'Each page needs <link rel="canonical" href="https://' + (site ?? 'your-domain') + '/its-own-path/">. In the site repo this belongs in the shared head/layout.' },
        { title: 'Send www to the main address', detail: 'In Cloudflare add a 301 Redirect Rule from www.' + (site ?? 'your-domain') + ' to https://' + (site ?? 'your-domain') + ' so only one address serves each page.' },
        { title: 'Submit a sitemap', detail: 'In Search Console, Sitemaps, add the sitemap address if one is not listed.', link: gsc('/sitemaps') },
        { title: 'Mark this signal resolved', detail: 'Optionally click "Validate fix" in the indexing report.' },
      ]
      if (!canCheck) return human(steps, [scLink('/index')], [{ action: 'recheck', ok: false, detail: site ? 'Not re-checked: this site is not in the Site Registry.' : 'No site named in the email.' }])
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
      return r.fixed ? { ...done([...acted, { action: 'recheck', ok: true, detail: r.detail + ' Google clears the notice after its next crawl.' }], 1), recheck: r } : human(steps, [scLink('/index'), { label: 'Live page', url: `https://${site}/` }], [...acted, { action: 'recheck', ok: true, detail: r.detail }], r)
    }

    case 'gcp_workspace_policy':
      return human([
        { title: 'Check whether any project lets AI agents read Gmail, Drive or Calendar', detail: 'The change only affects AI agents calling Workspace REST APIs. Fixed, rule-based code is not affected. EventPilot reads mail through Microsoft Graph, not Gmail.' },
        { title: 'If nothing does, mark this signal resolved', detail: 'No other action is needed.' },
        { title: 'If something does, switch it to Google\'s MCP servers and pick a usage tier', detail: 'Enforcement starts on the deadline shown. Charges for the Scaled tier start 1 April 2027.', link: 'https://console.cloud.google.com/' },
      ], [{ label: 'Google Cloud console', url: 'https://console.cloud.google.com/' }])

    case 'gsc_index_other':
      return human([
        { title: 'Open the list of pages', detail: `Scroll down to "Why pages aren't indexed" and click ${typeof c.facts.reason === 'string' ? `"${c.facts.reason}"` : 'the newest reason'}. The pages are listed under "Examples".${choose}`, link: gsc('/index') },
        { title: 'Check the addresses', detail: lookFor(c.facts.reason) },
        { title: 'Mark this signal resolved', detail: 'When nothing is wrong, or after the fault is fixed. The task in Task Manager is completed by itself.' },
      ], [scLink('/index')])

    case 'ai_needs_human':
      return human([
        { title: 'Read the original email', detail: 'The system summarised it but this one is not covered by a playbook yet. The sender is named in the title.' },
        { title: 'Do what it asks, or decide it needs nothing', detail: 'Then mark this signal resolved.' },
      ], [])

    default:
      return done([{ action: 'log', ok: true, detail: 'No action needed. Logged only.' }])
  }
}
