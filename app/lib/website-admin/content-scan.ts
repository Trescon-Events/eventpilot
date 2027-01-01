import { createHash } from 'crypto'
import { supabaseAdmin } from '@/app/lib/supabase'
import { loadGuard, checkWith } from './content-guard'
import { getUrl, sitemapUrls, visibleText, isArchivePath } from './crawl'
import { relPath } from './scope'
import { siteScope } from './sites'

/* Whole-site content check: reads every CURRENT-edition page of the registered site (archive pages such as /2026/… are skipped), runs the event's rules over the visible text and
   remembers each page's last result (website_content_state). A page whose text did not change since the last scan is not re-checked. "New" findings = findings that were not
   in that page's previous result, so the daily job alerts only on what is new. Warnings only: nothing is blocked or changed on the site. */

export type PageFinding = { rule_key: string; severity: 'error' | 'warning'; message: string; match: string; suggested_fix?: string }
export type PageResult = { path: string; findings: PageFinding[]; numbers: string[]; isNew: PageFinding[]; rechecked: boolean }
export type ScanResult = { error?: string; scannedAt?: string; pages?: number; rechecked?: number; usedFallback?: boolean; sourceEventName?: string | null; results?: PageResult[]; newCount?: number }

const key = (f: PageFinding) => `${f.rule_key}|${f.match}`

/* Accepted findings (website_content_accepted): a rule+match accepted for this page or for the whole site ('*') is dropped everywhere: lists, counts and alerts.
   If the table does not exist yet the query fails and nothing is treated as accepted. */
export async function loadAccepted(eventId: string): Promise<Set<string>> {
  const { data } = await supabaseAdmin.from('website_content_accepted').select('path, rule_key, match').eq('event_id', eventId)
  return new Set((data ?? []).map(r => `${r.path}|${r.rule_key}|${r.match}`))
}
const notAccepted = (acc: Set<string>, path: string) => (f: PageFinding) => !acc.has(`${path}|${f.rule_key}|${f.match}`) && !acc.has(`*|${f.rule_key}|${f.match}`)

export async function scanSite(eventId: string, opts: { force?: boolean } = {}): Promise<ScanResult> {
  const { data: site } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
  if (!site?.live_url) return { error: 'No live URL registered for this event.' }
  const guard = await loadGuard(eventId)
  if (!guard) return { error: 'Event not found.' }
  if (guard.rules.long_form.length === 0 && guard.rules.social.length === 0) return { error: 'This event has no content rules yet, so there is nothing to check against.' }
  const scope = await siteScope(site.live_url as string)
  if (!scope) return { error: 'The registered live address could not be used.' }
  const urls = (await sitemapUrls(scope)).filter(x => !isArchivePath(relPath(scope.base, new URL(x).pathname)))
  if (!urls.length) return { error: 'No sitemap.xml found or it lists no current pages.' }

  const accepted = await loadAccepted(eventId)
  const { data: prevRows } = await supabaseAdmin.from('website_content_state').select('path, content_hash, findings').eq('event_id', eventId).like('path', '/%')
  const prev = new Map((prevRows ?? []).map(r => [r.path as string, r as { path: string; content_hash: string; findings: (PageFinding & { numbers?: string[] })[] }]))
  const results: PageResult[] = []
  let i = 0, rechecked = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < urls.length) {
      const url = urls[i++]; const path = new URL(url).pathname
      try {
        const r = await getUrl(url); if (!r.ok) continue
        const text = visibleText(await r.text())
        const hash = createHash('sha256').update(text).digest('hex')
        const old = prev.get(path)
        if (old && old.content_hash === hash && !opts.force) { results.push({ path, findings: old.findings.filter(notAccepted(accepted, path)), numbers: [], isNew: [], rechecked: false }); continue }
        rechecked++
        const c = checkWith(guard, text, 'long_form')
        const allFindings: PageFinding[] = c.findings.map(f => ({ rule_key: f.rule_key, severity: f.severity, message: f.message, match: f.match, suggested_fix: f.suggested_fix }))
        const findings = allFindings.filter(notAccepted(accepted, path))
        const seen = new Set((old?.findings ?? []).map(key))
        results.push({ path, findings, numbers: c.unapprovedNumbers.slice(0, 10), isNew: old ? findings.filter(f => !seen.has(key(f))) : [], rechecked: true })
        await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path, content_hash: hash, findings: allFindings, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
      } catch { /* an unreachable page is skipped, not reported as a content problem */ }
    }
  }))
  results.sort((a, b) => b.findings.length - a.findings.length || a.path.localeCompare(b.path))
  const firstRun = prev.size === 0
  return { scannedAt: new Date().toISOString(), pages: results.length, rechecked, usedFallback: guard.usedFallback, sourceEventName: guard.sourceEventName, results, newCount: firstRun ? 0 : results.reduce((n, r) => n + r.isNew.length, 0) }
}
