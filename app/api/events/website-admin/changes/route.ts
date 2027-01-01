import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canApprove, websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { changesView, checkChanges, sayOn } from '@/app/lib/website-admin/site-changes-store'

/* Changes ("Check my change"). Anyone with Website Admin access for the event; points marked for an approver are refused to others on the server.
   GET  ?event_id=X                                          -> the open changes with their steps, and the last finished ones.
   POST {event_id, action:'check', page?, sure?}             -> reads the website now (up to about 90 seconds) and compares it with the last look. page = an address nothing links to yet; sure = many pages were removed on purpose.
   POST {event_id, action:'say', card, key, value, to?, meta?} -> a person's answer to a step, or "Fine as it is" for one point; value null takes it back.
   Nothing on the website is changed here: texts and redirects go through ../seo-editor with its own approval rules. */
export const maxDuration = 180
const ID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  try { const v = await changesView(eventId); return 'error' in v ? NextResponse.json(v, { status: 404 }) : NextResponse.json({ ...v, canApprove: canApprove(role) }) } catch { return NextResponse.json({ error: 'The changes could not be loaded. Reload the page.' }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; action?: string; page?: unknown; sure?: unknown; card?: unknown; key?: unknown; value?: unknown; to?: unknown; meta?: { title?: unknown; description?: unknown } } | null
  const eventId = b?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req), role = await websiteRole(session, eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const { data: me } = session?.sid ? await supabaseAdmin.from('staff_members').select('name').eq('id', session.sid).maybeSingle() : { data: null }, name = (me?.name as string | undefined) ?? 'Administrator'
  try {
    if (b?.action === 'check') {
      const r = await checkChanges(eventId, { by: session?.sid ?? null, sure: b.sure === true, extra: typeof b.page === 'string' && b.page.trim() ? b.page.trim().slice(0, 300) : undefined })
      if ('error' in r) return NextResponse.json(r, { status: 409 })
      void logWebsiteAudit(req, { eventId, action: 'changes_checked', note: r.first ? `first look, ${r.pages} pages` : `${r.pages} pages: ${r.found} new, ${r.open} open` })
      const { cards, ...rest } = r
      return NextResponse.json({ ...rest, closed: cards.filter(c => c.status === 'done' && c.doneAt && Date.now() - Date.parse(c.doneAt) < 120_000).map(c => c.title) })
    }
    if (b?.action === 'say' && ID.test(String(b.card ?? '')) && typeof b.key === 'string' && (b.value === null || typeof b.value === 'string')) {
      const r = await sayOn(eventId, b.card as string, { key: b.key.slice(0, 800), value: b.value as string | null, to: typeof b.to === 'string' ? b.to : undefined, meta: b.meta ? { title: String(b.meta.title ?? ''), description: String(b.meta.description ?? '') } : undefined }, { name, approver: canApprove(role) })
      if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 })
      void logWebsiteAudit(req, { eventId, action: r.card.status === 'done' ? 'change_finished' : 'change_answered', targetType: 'website_change', targetId: r.card.id, note: `${r.card.title}: ${b.key.slice(0, 120)} = ${b.value ?? 'taken back'}` })
      return NextResponse.json({ card: r.card })
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  } catch (e) {
    console.error('[website-changes]', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'The check failed. Nothing was changed. Try again.' }, { status: 500 })
  }
}
