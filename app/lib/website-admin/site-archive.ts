/* Archives of finished editions. Cloudflare Pages keeps every published version of a website at a permanent address of its own; an archive is that frozen version shown under a new folder
   ('/philippines2027/') by the domain's router (worldaishow-router, site-archive.js). The website at its usual folder stays as it is and is the starting point of the next edition.
   One website keeps all its archives in one list (website_versions, kind 'site_archive'), so every change is a version that can be undone. Pure part; the rest is site-archive-store.ts. */

export const ARCHIVE_KIND = 'site_archive'
export type Archive = { at: string; from: string; origin: string; label: string; event_id: string; made_at: string }
const FOLDER = /^\/([a-z0-9-]+\/){1,2}$/, FROZEN = /^https:\/\/[0-9a-f]{8}\.[a-z0-9-]+\.pages\.dev$/
export const isFrozen = (origin: unknown): origin is string => typeof origin === 'string' && FROZEN.test(origin)

export function archivesOf(snapshot: unknown): Archive[] {
  const list = (snapshot as { archives?: unknown } | null)?.archives
  return Array.isArray(list) ? (list as Archive[]).filter(a => a && FOLDER.test(a.at) && FOLDER.test(a.from) && a.at !== a.from && isFrozen(a.origin) && typeof a.label === 'string') : []
}
/** '/philippines/' and 2027 -> '/philippines2027/' */
export const archiveFolder = (base: string, year: string) => `${base.slice(0, -1)}${year}/`
/** What the user typed or accepted. The folder has to be the website's own name plus something that ends in a year, which is also how the router recognises an archive. */
export function checkArchiveFolder(base: string, input: unknown): { ok: true; folder: string } | { ok: false; error: string } {
  const t = String(input ?? '').trim().toLowerCase().replace(/^https?:\/\/[^/]+/, '').replace(/^[a-z0-9.-]+\.[a-z]{2,}(?=\/)/, ''), folder = `/${t.replace(/^\/+|\/+$/g, '')}/`, own = base.slice(0, -1)
  if (base === '/' || !folder.startsWith(own) || !/^-?20\d\d\/$/.test(folder.slice(own.length))) return { ok: false, error: `The archive address must be the website's name and a year, for example ${archiveFolder(base, '2027')}.` }
  return { ok: true, folder }
}
/** The year of the edition that finished: from its dates, otherwise from its name. */
export const editionYear = (name: string, end: string | null) => end?.slice(0, 4) ?? name.match(/\b20\d\d\b/)?.[0] ?? ''

/** Enough of a page to tell one published website from another: its title and its own files. The banner, Cloudflare's own scripts and moved links do not count. */
export function pageSignature(html: string): string {
  const title = html.match(/<title[^>]*>([^<]*)/i)?.[1].trim() ?? ''
  const files = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css|png|jpe?g|svg|webp|avif|woff2?)(?:\?[^"]*)?)"/gi)].map(m => m[1].replace(/^https?:\/\/[^/]+/, '')).filter(f => !/^\/(_site|cdn-cgi)\//.test(f))
  return files.length ? `${title}\n${[...new Set(files)].sort().join('\n')}` : ''
}
