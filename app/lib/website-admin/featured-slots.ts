/* Featured links: the lists of links the site shows in its menus and footer, chosen by the team from the site's pages as the site grows.
   A "slot" is one such list. The DFS static site builds these lists itself; when the team sets a slot here, apply_website_admin_overrides.py (DFS repo) replaces that list on every
   current-edition page, and when the team clears it the site's own list comes back. KEEP THE IDS IN STEP WITH `SLOTS` IN THAT SCRIPT. */

export type FeaturedItem = { path?: string; url?: string; label: string }
export type SlotDef = { id: string; label: string; where: string; max: number; /* how to read the links the live home page shows today */ currentFrom: RegExp }

export const DFS_SLOTS: SlotDef[] = [
  { id: 'header-ecosystem', label: 'Menu: Ecosystem', where: 'The "Ecosystem" drop-down in the top menu (desktop and phone).', max: 12,
    currentFrom: /id="dfs-panel-ecosystem"><ul>([\s\S]*?)<\/ul>/ },
  { id: 'footer-about', label: 'Footer: About column', where: 'The list under "ABOUT" at the bottom of every page.', max: 8,
    currentFrom: /id="menu-footer-about-menu"[^>]*>([\s\S]*?)<\/ul>/ },
  { id: 'footer-enquire', label: 'Footer: Enquire column', where: 'The list under "ENQUIRE" at the bottom of every page.', max: 8,
    currentFrom: /id="menu-footer-enquire-menu"[^>]*>([\s\S]*?)<\/ul>/ },
]
export const SLOT_IDS = new Set(DFS_SLOTS.map(s => s.id))

const strip = (s: string) => s.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()

/** The links a slot shows on the live home page right now (used as a starting point). */
export function currentLinks(homeHtml: string, slot: SlotDef, origin: string): FeaturedItem[] {
  const m = homeHtml.match(slot.currentFrom); if (!m) return []
  const out: FeaturedItem[] = []
  for (const a of m[1].matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const label = strip(a[2]); if (!label) continue
    const href = a[1].replace(/&amp;/g, '&')
    if (href.startsWith('/') && !href.startsWith('//')) out.push({ path: href, label })
    else { try { const u = new URL(href); if (u.origin === origin) out.push({ path: u.pathname, label }); else if (u.protocol === 'https:') out.push({ url: href, label }) } catch { /* skip odd links */ } }
  }
  return out
}
