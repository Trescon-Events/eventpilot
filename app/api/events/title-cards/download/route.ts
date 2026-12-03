import { NextRequest, NextResponse } from 'next/server'
import { requireScreensOrVideos } from '@/app/lib/session-videos/kit-access'
import { supabaseAdmin } from '@/app/lib/supabase'

/* A session's title card as a download (PNG). GET ?event_id&session_id. Same permission as the thumbnail download. The picture is the one the
   kit step shows; this only hands it over as a file with a readable name. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams, eventId = q.get('event_id') ?? '', sid = q.get('session_id') ?? ''
  if (!UUID.test(eventId) || !UUID.test(sid)) return NextResponse.json({ error: 'event_id and session_id required' }, { status: 400 })
  const a = await requireScreensOrVideos(req, eventId, 'view'); if ('error' in a) return a.error
  const { data: ses } = await supabaseAdmin.from('event_agenda_sessions').select('title').eq('id', sid).eq('event_id', eventId).maybeSingle()
  if (!ses) return NextResponse.json({ error: 'Session not found.' }, { status: 404 })
  const { data: row } = await supabaseAdmin.from('session_thumbnails').select('title_card_png_path').eq('agenda_session_id', sid).maybeSingle()
  const url = row?.title_card_png_path as string | null
  if (!url || !/^https:\/\//.test(url)) return NextResponse.json({ error: 'The title card has not been generated yet.' }, { status: 404 })
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
  if (!r?.ok) return NextResponse.json({ error: 'Could not read the title card.' }, { status: 502 })
  const name = `${String(ses.title).replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'session'} - title card.png`
  return new NextResponse(new Uint8Array(await r.arrayBuffer()), { headers: { 'Content-Type': 'image/png', 'Content-Disposition': `attachment; filename="${name.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store' } })
}
