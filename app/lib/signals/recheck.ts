/* Level-1 re-checks: fetch the live page and see whether the problem a vendor reported is still there. Read-only.
   Only ever run against domains registered in the Site Registry (the email text is untrusted: it must not choose what we fetch). */

export type EventState = 'no_event' | 'complete' | 'missing_start'

function ldBlocks(html: string): unknown[] {
  const out: unknown[] = []
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) { try { out.push(JSON.parse(m[1])) } catch { /* ignore broken block */ } }
  return out
}
function nodes(x: unknown): Record<string, unknown>[] {
  if (Array.isArray(x)) return x.flatMap(nodes)
  if (x && typeof x === 'object') { const o = x as Record<string, unknown>; return [o, ...nodes(o['@graph'])] }
  return []
}
export function eventState(html: string): EventState {
  const events = ldBlocks(html).flatMap(nodes).filter(n => { const t = n['@type']; return t === 'Event' || (Array.isArray(t) && t.includes('Event')) })
  if (!events.length) return 'no_event'
  return events.every(e => typeof e.startDate === 'string' && e.startDate) ? 'complete' : 'missing_start'
}
export function canonicalOf(html: string): string | null {
  const m = /<link[^>]+rel=["']canonical["'][^>]*>/i.exec(html)
  return m ? (/href=["']([^"']+)["']/i.exec(m[0])?.[1] ?? null) : null
}

async function get(url: string, manual = false): Promise<{ status: number; location: string | null; html: string } | null> {
  try {
    const r = await fetch(url, { redirect: manual ? 'manual' : 'follow', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'EventPilot-Signals/1.0 (site health re-check)' } })
    return { status: r.status, location: r.headers.get('location'), html: manual ? '' : (await r.text()).slice(0, 1_500_000) }
  } catch { return null }
}

export type Recheck = { fixed: boolean; detail: string; selfCanonicalOk?: boolean; www?: 'redirects' | 'canonical_ok' | 'separate_copy' | 'down' }

export async function recheckEventData(domain: string): Promise<Recheck> {
  const r = await get(`https://${domain}/`)
  if (!r || r.status >= 400) return { fixed: false, detail: `Could not load https://${domain}/ (status ${r?.status ?? 'no answer'}).` }
  const s = eventState(r.html)
  if (s === 'no_event') return { fixed: true, detail: 'The home page no longer publishes Event data, so the problem cannot occur. Google clears it after its next crawl.' }
  if (s === 'complete') return { fixed: true, detail: 'The Event data on the home page now has a start date. Google clears it after its next crawl.' }
  return { fixed: false, detail: 'The home page still publishes Event data with no start date.' }
}

export async function recheckCanonical(domain: string): Promise<Recheck> {
  const home = await get(`https://${domain}/`)
  if (!home || home.status >= 400) return { fixed: false, detail: `Could not load https://${domain}/ (status ${home?.status ?? 'no answer'}).` }
  const canon = canonicalOf(home.html)
  const selfOk = !!canon && canon.replace(/\/$/, '').toLowerCase() === `https://${domain}`.toLowerCase()
  const www = await get(`https://www.${domain}/`, true)
  let wwwOk = true
  if (www && www.status < 300) { const w = await get(`https://www.${domain}/`); const wc = w ? canonicalOf(w.html) : null; wwwOk = !!wc && wc.toLowerCase().startsWith(`https://${domain}`) }
  const wwwDetail = !www ? 'www did not answer' : www.status >= 300 && www.status < 400 ? 'www redirects to the main address' : wwwOk ? 'www page points its canonical to the main address' : 'www serves the page as a separate copy'
  const wwwState: NonNullable<Recheck['www']> = !www ? 'down' : www.status >= 300 && www.status < 400 ? 'redirects' : wwwOk ? 'canonical_ok' : 'separate_copy'
  return { fixed: selfOk && wwwOk, selfCanonicalOk: selfOk, www: wwwState, detail: `Home page canonical: ${canon ?? 'missing'}. ${wwwDetail}.` }
}
