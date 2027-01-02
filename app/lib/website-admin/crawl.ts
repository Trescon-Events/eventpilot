import { ownPage, type SiteScope } from './scope'

/* Reading a registered website: its sitemap, and each page's title / description / visible text. Its own pages only (scope.ts), capped, polite (8 at a time). Read-only. */

export const MAX_PAGES = 300
export const decodeEntities = (s: string) => s.replace(/&amp;/g, '&').replace(/&#0?39;|&apos;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&#8217;/g, '’').replace(/&#8211;/g, '–').replace(/\s+/g, ' ').trim()

export async function getUrl(url: string, ms = 10000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms)
  try { return await fetch(url, { signal: ac.signal, redirect: 'follow', headers: { 'User-Agent': 'EventPilot-Website-Admin' } }) } finally { clearTimeout(t) }
}

/** The website's own sitemap; a website in a folder may also be listed in the sitemap of the whole domain. Only its own pages are returned. */
export async function sitemapUrls(scope: SiteScope, stop = Infinity): Promise<string[]> {
  const seen = new Set<string>(), out: string[] = [], had = new Set<string>()
  const queue = [...new Set([`${scope.origin}${scope.base}sitemap.xml`, `${scope.origin}/sitemap.xml`])]
  while (queue.length && out.length < MAX_PAGES && seen.size < 20 && Date.now() < stop) {
    const u = queue.shift()!; if (seen.has(u)) continue; seen.add(u)
    try {
      const r = await getUrl(u); if (!r.ok) continue
      const xml = await r.text()
      for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
        const loc = m[1].replace(/&amp;/g, '&')
        let at: URL; try { at = new URL(loc) } catch { continue }
        if (at.hostname.replace(/^www\./, '') !== scope.host) continue
        if (/\.xml(\?|$)/i.test(loc)) queue.push(loc)
        else if (out.length < MAX_PAGES && ownPage(scope, at.pathname) && !had.has(loc)) { had.add(loc); out.push(loc) }
      }
    } catch { /* skip unreachable sitemap */ }
  }
  return out
}

/* The words a visitor reads: scripts, styles, navigation, header and footer removed, tags stripped. Good enough for rule checks (not a layout engine). */
export function visibleText(html: string): string {
  let h = html.replace(/<(script|style|noscript|svg|template|nav|header|footer|form)\b[\s\S]*?<\/\1>/gi, ' ')
  const main = h.match(/<main\b[\s\S]*?<\/main>/i)?.[0]
  if (main) h = main
  return decodeEntities(h.replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/ *\n+ */g, '\n')
}

/* Pages that are frozen history, not the current edition (the 2026 archive lives under /2026/). */
export const isArchivePath = (path: string) => /^\/20\d\d\//.test(path) && !/^\/2027\//.test(path)
