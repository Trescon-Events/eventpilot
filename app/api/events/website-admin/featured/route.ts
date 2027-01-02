import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import type { FeaturedItem } from '@/app/lib/website-admin/featured-slots'
import { checkLinks } from '@/app/lib/website-admin/featured-check'
import { siteOrigin, slotsNow } from '@/app/lib/website-admin/seo-check'

/* Featured links helper (read-only; saving goes through the SEO editor so it shares drafts, approval and versions).
   GET  ?event_id=X                         -> the link lists the site offers and the links each shows on the live home page right now. A list whose links cannot be read completely comes with the reason (why) and cannot be changed.
   POST {event_id, items:[{path|url,label}]} -> health of each link: ok / missing (page deleted) / moved (redirects) / external / unknown. */
const ID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const slots = (await siteProfile(eventId))?.featuredSlots ?? [], now = await slotsNow(slots, slots.length ? await siteOrigin(eventId) : null)
  return NextResponse.json({ slots: slots.map(s => { const n = now.get(s.id)!; return { id: s.id, label: s.label, where: s.where, max: s.max, current: n.ok ? n.links : [], why: n.ok ? null : n.why } }) })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; items?: FeaturedItem[] } | null
  const eventId = b?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const o = await siteOrigin(eventId)
  if (!o) return NextResponse.json({ error: 'This event has no registered website.' }, { status: 404 })
  const items = (b?.items ?? []).filter(i => i && (typeof i.path === 'string' || typeof i.url === 'string')).slice(0, 60)
  return NextResponse.json({ status: await checkLinks(o, items) })
}
