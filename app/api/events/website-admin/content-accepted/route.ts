import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'

/* "Mark as accepted" for content-check findings. A finding = a rule + the text it matched. Accepted for one page ('/x/') or the whole site ('*'), it is no longer listed, counted or alerted on.
   GET ?event_id=X -> the accepted list.  POST {event_id, path, rule_key, match, note?}.  DELETE ?event_id=X&id=Y (undo).  Anyone with Website Admin access; every change is audited. */
const ID = /^[0-9a-f-]{36}$/i
const PATH_OK = (p: string) => p === '*' || /^\/[A-Za-z0-9\-_./]*$/.test(p)

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const { data, error } = await supabaseAdmin.from('website_content_accepted').select('id, path, rule_key, match, note, created_at, who:staff_members!accepted_by(name)').eq('event_id', eventId).order('created_at', { ascending: false }).limit(500)
  if (error) return NextResponse.json({ accepted: [] })   // table not created yet: behave as "nothing accepted"
  return NextResponse.json({ accepted: data ?? [] })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; path?: string; rule_key?: string; match?: string; note?: string } | null
  const eventId = b?.event_id ?? ''
  if (!ID.test(eventId) || !b?.rule_key || !b.match || !b.path || !PATH_OK(b.path)) return NextResponse.json({ error: 'event_id, path, rule_key and match are required.' }, { status: 400 })
  const session = getSession(req)
  if (!(await websiteRole(session, eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const row = { event_id: eventId, path: b.path, rule_key: b.rule_key.slice(0, 120), match: b.match.slice(0, 300), note: (b.note ?? '').slice(0, 300) || null, accepted_by: session?.sid ?? null }
  const { error } = await supabaseAdmin.from('website_content_accepted').upsert(row, { onConflict: 'event_id,path,rule_key,match' })
  if (error) return NextResponse.json({ error: 'Could not save (is the accepted-findings table created?).' }, { status: 500 })
  await logWebsiteAudit(req, { eventId, action: 'content_finding_accepted', targetType: 'rule', targetId: row.rule_key, after: { path: row.path, match: row.match, note: row.note } })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? '', id = req.nextUrl.searchParams.get('id') ?? ''
  if (!ID.test(eventId) || !ID.test(id)) return NextResponse.json({ error: 'event_id and id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const { data: old } = await supabaseAdmin.from('website_content_accepted').select('path, rule_key, match').eq('id', id).eq('event_id', eventId).maybeSingle()
  const { error } = await supabaseAdmin.from('website_content_accepted').delete().eq('id', id).eq('event_id', eventId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await logWebsiteAudit(req, { eventId, action: 'content_finding_unaccepted', targetType: 'rule', targetId: old?.rule_key ?? id, before: old ?? null })
  return NextResponse.json({ ok: true })
}
