import type { Classified, MailInput, SectionKey } from './types'

/* Signals classifier, step 1: deterministic rules. Pure (no network, no database) so it can be tested with real email text.
   Known senders and subjects are matched here; anything that returns null goes to the AI step (ai-classify.ts).
   The email text is used in memory only. Only the extracted facts below are ever stored. */

const GSC_FROM = /sc-noreply@google\.com/i
const CLOUD_FROM = /cloudplatform-noreply@google\.com|noreply-cloud@google\.com/i

function domainOf(urlOrHost: string | undefined | null): string | null {
  if (!urlOrHost) return null
  const m = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})/i.exec(urlOrHost.trim())
  return m ? m[1].toLowerCase() : null
}
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
const messageCode = (t: string) => /\[(WNC-\d+)\]/.exec(t)?.[1] ?? null

function make(section: SectionKey, source: string, kind: string, title: string, summary: string, site: string | null, facts: Classified['facts'] = {}, deadline: string | null = null): Classified {
  return { source, kind, section, title, summary, facts, site_domain: site, deadline }
}

export function classifyByRules(mail: MailInput): Classified | null {
  const subject = squash(mail.subject)
  const text = squash(mail.text)
  const from = mail.from

  if (GSC_FROM.test(from)) {
    const code = messageCode(text)
    const baseFacts: Classified['facts'] = code ? { message_code: code } : {}
    let m: RegExpExecArray | null

    if ((m = /Congrats on reaching (\d[\d,]*) clicks/i.exec(subject))) {
      const site = /\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b\s+Congratulations/i.exec(text)?.[1]?.toLowerCase() ?? null
      return make('search', 'google_search_console', 'gsc_milestone', `Search Console milestone: ${m[1]} clicks in 28 days${site ? ` (${site})` : ''}`, 'Good news only. Nothing to do.', site, { clicks: Number(m[1].replace(/,/g, '')), ...baseFacts })
    }

    if ((m = /Events structured data issues detected (?:for|in) (\S+)/i.exec(subject))) {
      const site = domainOf(m[1])
      const critical = /Top critical issues/i.test(text)
      const fields = [...text.matchAll(/Missing field "([^"]+)"/g)].map(x => x[1])
      const count = Number(/affected by (\d+) Events structured data/i.exec(text)?.[1] ?? fields.length)
      return make('search', 'google_search_console', critical ? 'gsc_events_critical' : 'gsc_events_noncritical',
        `${critical ? 'Event data problem (blocks rich results)' : 'Event data suggestion'}: ${fields.join(', ') || `${count} issue(s)`} on ${site ?? m[1]}`,
        critical ? 'Google cannot show this page as an event until the missing field is added.' : 'Optional improvement. The page still shows normally.',
        site, { issue_count: count, critical, missing_fields: fields.join(', ') || null, ...baseFacts })
    }

    if (/reasons? prevent(?:ing)? (?:your )?pages from being indexed/i.test(subject + ' ' + text.slice(0, 400))) {
      const reason = /following new reason:\s*(.+?)\s+If this reason is not intentional/i.exec(text)?.[1] ?? null
      const site = domainOf(/on site (\S+)/i.exec(subject)?.[1])
      const noindex = !!reason && /noindex/i.test(reason)
      const dup = !!reason && /duplicate without user-selected canonical/i.test(reason)
      const kind = noindex ? 'gsc_index_noindex' : dup ? 'gsc_index_duplicate_canonical' : 'gsc_index_other'
      return make('search', 'google_search_console', kind, `Indexing: "${reason ?? 'new reason'}" on ${site ?? 'a site'}`,
        noindex ? 'Pages are excluded by a noindex tag. Usually intentional (forms, thank-you pages).' : dup ? 'Google found duplicate pages with no canonical tag chosen.' : 'A new reason is keeping some pages out of Google.',
        site, { reason, ...baseFacts })
    }
    return null
  }

  if (CLOUD_FROM.test(from) && /Workspace API|usage limits|AI polic/i.test(subject)) {
    const dl = /(?:enforcement|begins?|starting)\s+(?:on\s+)?(?:Feb(?:ruary)?\s+1,?\s+2027)/i.test(text) ? '2027-02-01' : null
    return make('cloud', 'google_cloud', 'gcp_workspace_policy', 'Google Cloud: Workspace API limits and AI policy change', 'Applies only if a project lets AI agents read Gmail, Drive or Calendar through REST. Enforcement starts on the deadline.', null,
      { tiers_from: '2026-11-24', charges_from: '2027-04-01' }, dl)
  }
  return null
}
