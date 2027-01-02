import { getUrl } from './crawl'
import type { FeaturedItem } from './featured-slots'

/* Is each featured link still good? Pages of the site are fetched from the live site: a deleted page (404/410) is "missing"; one that now redirects elsewhere is "moved".
   External https links are not fetched (other people's servers, and many block bots): they show as "external". A network failure is "unknown": never treated as missing. */
export type LinkStatus = 'ok' | 'missing' | 'moved' | 'external' | 'unknown'

export async function checkLinks(origin: string, items: FeaturedItem[]): Promise<Record<string, { status: LinkStatus; to?: string }>> {
  const out: Record<string, { status: LinkStatus; to?: string }> = {}
  const todo = items.filter(i => i.path)
  for (const i of items) if (i.url) out[i.url] = { status: 'external' }
  let idx = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (idx < todo.length) {
      const it = todo[idx++]; const p = it.path as string
      try {
        const at = new URL(p, origin)
        if (!p.startsWith('/') || at.origin !== origin) { out[p] = { status: 'unknown' }; continue }      // never opens an address outside the website
        const r = await getUrl(at.toString(), 8000)
        if (r.status === 404 || r.status === 410) out[p] = { status: 'missing' }
        else if (!r.ok) out[p] = { status: 'unknown' }
        else { const fin = new URL(r.url); out[p] = fin.origin === origin && fin.pathname.replace(/\/?$/, '/') !== p.replace(/\/?$/, '/') ? { status: 'moved', to: fin.pathname } : { status: 'ok' } }
        await r.body?.cancel().catch(() => {})
      } catch { out[p] = { status: 'unknown' } }
    }
  }))
  return out
}
