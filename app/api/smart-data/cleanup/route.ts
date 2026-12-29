import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { ok } from '@/app/lib/smart-data/db'
import { audit } from '@/app/lib/smart-data/requests'
import { cleanupPeople, listCleanups } from '@/app/lib/smart-data/cleanup'
import { isKind } from '@/app/lib/smart-data/cleanup-kinds'

const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)

/* The monthly clean-up: the DRT lead or backup manager looks through it, unticks who should stay, and approves or dismisses it. */
export const GET = (req: NextRequest) => guarded(req, 'lead', async () => {
  const q = req.nextUrl.searchParams, id = q.get('id'), kind = q.get('kind')
  if (id) return isId(id) && isKind(kind) ? NextResponse.json({ people: await cleanupPeople(id, kind, Math.max(0, Math.floor(Number(q.get('page')) || 0))) }) : bad('Not found.', 404)
  const cleanups = await listCleanups(), by = [...new Set(cleanups.map(c => c.decided_by).filter((x): x is string => !!x))]
  const names = by.length ? ok(await supabaseAdmin.from('staff_members').select('id, name').in('id', by)) as { id: string; name: string }[] : []
  return NextResponse.json({ cleanups, names: Object.fromEntries(names.map(n => [n.id, n.name])) })
})

export const POST = (req: NextRequest) => guarded(req, 'lead', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (!isId(b.id)) return bad('Not found.', 404)
  const closed = () => bad('This clean-up was already decided, or someone changed it a moment ago. Look at it again.', 409)
  if (b.action === 'tick') {
    const items = Array.isArray(b.items) ? b.items.map(Number).filter(Number.isSafeInteger).slice(0, 500) : null
    if (!items && !isKind(b.kind)) return bad('Choose who to change.')
    return ok(await supabaseAdmin.rpc('ld_tick_cleanup', { p_id: b.id, p_kind: items ? null : b.kind, p_items: items, p_on: b.on === true })) ? NextResponse.json({ ok: true }) : closed()
  }
  if (b.action === 'approve') {
    if (typeof b.mark !== 'string' || !/^[0-9a-f]{32}$/.test(b.mark)) return bad('Not found.', 404)
    const n = ok(await supabaseAdmin.rpc('ld_approve_cleanup', { p_id: b.id, p_staff: who.staffId, p_mark: b.mark })) as number | null
    if (!n) return closed()
    await audit(null, who.staffId, 'cleanup_approve', { cleanup: b.id, records: n })
    return NextResponse.json({ ok: true })
  }
  if (b.action === 'dismiss') {
    const now = new Date().toISOString(), done = ok(await supabaseAdmin.from('ld_cleanups').update({ status: 'dismissed', decided_by: who.staffId, decided_at: now, finished_at: now }).eq('id', b.id).eq('status', 'proposed').select('id'))
    if (!done?.length) return closed()
    await audit(null, who.staffId, 'cleanup_dismiss', { cleanup: b.id })
    return NextResponse.json({ ok: true })
  }
  return bad('Unknown action.')
})
