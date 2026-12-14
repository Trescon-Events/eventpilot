import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { recordVersion, markPublished } from '@/app/lib/website-admin/versions'
import { adsReport } from '@/app/lib/website-admin/ads-report'
import { adsDetail, adsConnectionStatus } from '@/app/lib/google-ads/reports'

/* Ads & campaigns (read-only reporting from Google Analytics 4; see lib/website-admin/ads-report.ts for what it can and cannot show). Nothing here changes any ad account or the website.
   GET  ?event_id=X&days=28            -> the report (paid campaigns filtered by the saved name prefixes; site traffic by source/medium/campaign; tagging check).
   POST {event_id, action:'save_prefixes', prefixes:[...]}  -> which campaign names belong to this event (e.g. ["DFS"]); saved as a version (kind 'ads_settings'), audited. */
const ID = /^[0-9a-f-]{36}$/i
const KIND = 'ads_settings'

type AdsSettings = { prefixes: string[]; customerId: string }
async function settingsFor(eventId: string): Promise<AdsSettings> {
  const { data } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', eventId).eq('kind', KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  const snap = data?.snapshot as { prefixes?: unknown; customerId?: unknown } | null
  return { prefixes: Array.isArray(snap?.prefixes) ? snap.prefixes.filter((x): x is string => typeof x === 'string').slice(0, 10) : [], customerId: typeof snap?.customerId === 'string' ? snap.customerId : '' }
}

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const days = [7, 28, 90].includes(Number(req.nextUrl.searchParams.get('days'))) ? Number(req.nextUrl.searchParams.get('days')) : 28
  const { prefixes, customerId } = await settingsFor(eventId)
  const conn = await adsConnectionStatus()
  const [r, detail] = await Promise.all([adsReport(eventId, days, prefixes), conn.connected && customerId ? adsDetail(customerId, days, prefixes) : Promise.resolve(null)])
  const extra = { prefixes, customerId, connection: conn, detail: detail && !('error' in detail) ? detail : null, detailError: detail && 'error' in detail ? detail.error : null }
  if ('error' in r) return NextResponse.json({ error: r.error, ...extra }, { status: 502 })
  return NextResponse.json({ report: r, ...extra })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; action?: string; prefixes?: unknown; customerId?: unknown } | null
  const eventId = b?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  if (!(await websiteRole(session, eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  if (b?.action !== 'save_prefixes') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  const list = Array.isArray(b.prefixes) ? b.prefixes : []
  const prefixes = [...new Set(list.map(x => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean))]
  if (prefixes.length > 10 || prefixes.some(p => p.length > 60 || /[<>]/.test(p))) return NextResponse.json({ error: 'Up to 10 short campaign-name starts (no < or >).' }, { status: 400 })
  const customerId = String(b.customerId ?? '').replace(/\D/g, '')
  if (customerId && customerId.length !== 10) return NextResponse.json({ error: 'The Google Ads account number has 10 digits (like 511-069-0068).' }, { status: 400 })
  const before = await settingsFor(eventId)
  if (JSON.stringify(before) === JSON.stringify({ prefixes, customerId })) return NextResponse.json({ error: 'Nothing has changed.' }, { status: 400 })
  if (!(await logWebsiteAudit(req, { eventId, action: 'ads_prefixes_saved', targetType: 'website_version', targetId: eventId, before, after: { prefixes, customerId } }))) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was saved.' }, { status: 500 })
  const sid = session?.sid ?? null
  const ver = await recordVersion({ eventId, kind: KIND, snapshot: { prefixes, customerId }, createdBy: sid, status: 'pending' })
  if (!ver || !(await markPublished(ver.id, sid))) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  return NextResponse.json({ ok: true, message: 'Saved.' })
}
