/* Featured links: the lists of links the site shows in its menus and footer, chosen by the team from the site's pages as the site grows.
   A "slot" is one such list. The DFS site (repo dubaifintechsummit-web) builds these lists itself; when the team sets a slot here, src/data/overrides.ts there uses that list INSTEAD of its own, in
   Header.astro and Footer.astro, and when the team clears it the site's own list comes back. KEEP THE IDS IN STEP WITH `SlotId` IN THAT FILE, and `list` below in step with the markup of those two files.
   Because a saved list replaces the whole list, nothing may be saved while the links of today cannot be read completely: readSlot() says so instead of guessing (an empty answer once looked like an empty list). */

export type FeaturedItem = { path?: string; url?: string; label: string }
export type SlotDef = { id: string; label: string; where: string; max: number; /* the inside of that one list on the live home page */ list: RegExp }
export type SlotNow = { ok: true; links: FeaturedItem[] } | { ok: false; why: string }

/** The list under one heading of the footer. */
const column = (title: string) => new RegExp(`<p class="site-footer__title"[^>]*>\\s*${title}\\s*</p>\\s*<ul\\b[^>]*>([\\s\\S]*?)</ul>`, 'g')
export const DFS_SLOTS: SlotDef[] = [
  { id: 'header-ecosystem', label: 'Menu: Ecosystem', where: 'The "Ecosystem" drop-down in the top menu (desktop and phone).', max: 12, list: /id="dfs-panel-ecosystem"[^>]*>\s*<ul\b[^>]*>([\s\S]*?)<\/ul>/g },
  { id: 'footer-about', label: 'Footer: About column', where: 'The list under "ABOUT" at the bottom of every page.', max: 8, list: column('About') },
  { id: 'footer-enquire', label: 'Footer: Enquire column', where: 'The list under "ENQUIRE" at the bottom of every page.', max: 8, list: column('Enquire') },
]
export const SLOT_IDS = new Set(DFS_SLOTS.map(s => s.id))

const strip = (s: string) => s.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()

/** The links a slot shows on the live home page right now, every one of them, or the reason why they are not known. */
export function readSlot(homeHtml: string | null, slot: SlotDef, origin: string): SlotNow {
  if (!homeHtml) return { ok: false, why: 'the home page did not open' }
  const found = [...homeHtml.matchAll(slot.list)]
  if (found.length !== 1) return { ok: false, why: found.length ? 'this list is on the home page more than once' : 'this list was not found on the home page' }
  const links: FeaturedItem[] = []
  for (const a of found[0][1].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const label = strip(a[2]), href = (a[1].match(/\bhref="([^"]*)"/)?.[1] ?? '').replace(/&amp;/g, '&'), odd = { ok: false as const, why: `the link “${label || href || 'without a name'}” can’t be kept in EventPilot` }
    let u: URL; try { u = new URL(href, origin) } catch { return odd }
    if (!label || label.length > 40 || !href || href.startsWith('#') || u.protocol !== 'https:') return odd
    if (u.origin !== origin) { links.push({ url: href, label }); continue }
    if (u.search || u.hash) return odd
    links.push({ path: u.pathname, label })
  }
  if (!links.length || links.length !== (found[0][1].match(/<a\b/g) ?? []).length) return { ok: false, why: 'its links could not be read' }
  return links.length > slot.max ? { ok: false, why: `it has ${links.length} links, and EventPilot can keep ${slot.max}` } : { ok: true, links }
}
