import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { getUrl } from '@/app/lib/website-admin/crawl'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import { currentLinks, type FeaturedItem } from '@/app/lib/website-admin/featured-slots'
import { checkLinks } from '@/app/lib/website-admin/featured-check'

/* Featured links helper (read-only; saving goes through the SEO editor so it shares drafts, approval and versions).
   GET  ?event_id=X                         -> the link lists the site offers and the links each shows on the live home page right now.
   POST {event_id, items:[{path|url,label}]} -> health of each link: ok / missing (page deleted) / moved (redirects) / external / unknown. */
const ID = /^[0-9a-f-]{36}$/i

async function origin(eventId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
  try { return data?.live_url ? new URL(data.live_url as string).origin : null } catch { return null }
}

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const o = await origin(eventId)
  let html = ''
  if (o) { try { const r = await getUrl(o + '/', 12000); if (r.ok) html = await r.text() } catch { /* offer the slots without current links */ } }
  return NextResponse.json({ slots: ((await siteProfile(eventId))?.featuredSlots ?? []).map(s => ({ id: s.id, label: s.label, where: s.where, max: s.max, current: o && html ? currentLinks(html, s, o) : [] })), siteRead: !!html })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; items?: FeaturedItem[] } | null
  const eventId = b?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const o = await origin(eventId)
  if (!o) return NextResponse.json({ error: 'This event has no registered website.' }, { status: 404 })
  const items = (b?.items ?? []).filter(i => i && (typeof i.path === 'string' || typeof i.url === 'string')).slice(0, 60)
  return NextResponse.json({ status: await checkLinks(o, items) })
}
