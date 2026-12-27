import { NextRequest, NextResponse } from 'next/server'
import { syncTask } from '@/app/lib/signals/tasks'
import { supabaseAdmin } from '@/app/lib/supabase'
import { gateSignalsApi } from '@/app/lib/signals/access'
import { SECTIONS } from '@/app/lib/signals/types'

/* GET /api/signals/items?section=search&status=open  list the log for a section (status: open = needs_human/acknowledged/snoozed, all, or one status).
   PATCH { id, action: acknowledge | resolve | snooze | reopen | reassign, staffId?, days? }  update one signal. Every change is written to the audit log. */
export async function GET(req: NextRequest) {
  const g = await gateSignalsApi(req, 'any'); if (g instanceof NextResponse) return g
  const sp = req.nextUrl.searchParams; const section = sp.get('section'); const status = sp.get('status') ?? 'open'
  let q = supabaseAdmin.from('signal_items').select('*').order('received_at', { ascending: false }).limit(200)
  if (section && SECTIONS.some(s => s.key === section)) q = q.eq('section', section)
  if (status === 'open') q = q.in('status', ['needs_human', 'acknowledged', 'snoozed']); else if (status !== 'all') q = q.eq('status', status)
  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const ids = [...new Set((data ?? []).map(i => i.assignee_staff_id).filter(Boolean))] as string[]
  const { data: people } = ids.length ? await supabaseAdmin.from('staff_members').select('id, name').in('id', ids) : { data: [] }
  const names = new Map((people ?? []).map(p => [p.id as string, p.name as string]))
  return NextResponse.json({ items: (data ?? []).map(i => ({ ...i, assignee_name: i.assignee_staff_id ? names.get(i.assignee_staff_id) ?? null : null })) })
}

export async function PATCH(req: NextRequest) {
  const g = await gateSignalsApi(req, 'any'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null) as { id?: string; action?: string; staffId?: string; days?: number } | null
  if (!b?.id || !b.action) return NextResponse.json({ error: 'id and action are required.' }, { status: 400 })
  const { data: it } = await supabaseAdmin.from('signal_items').select('id, section, status, assignee_staff_id').eq('id', b.id).maybeSingle()
  if (!it) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  // Admins can touch anything; owners and backups only their own sections; others with a 'user' tier may only read.
  if (g.level !== 'admin') {
    const { data: s } = await supabaseAdmin.from('signal_sections').select('owner_staff_id, backup_staff_id').eq('key', it.section).maybeSingle()
    if (g.session.sid !== s?.owner_staff_id && g.session.sid !== s?.backup_staff_id) return NextResponse.json({ error: 'Only the owner, backup or an admin can change this.' }, { status: 403 })
  }
  const now = new Date().toISOString(); let patch: Record<string, unknown> = {}
  switch (b.action) {
    case 'acknowledge': patch = { status: 'acknowledged', acknowledged_at: now }; break
    case 'resolve': patch = { status: 'resolved', resolved_at: now }; break
    case 'snooze': patch = { status: 'snoozed', snoozed_until: new Date(Date.now() + Math.min(Math.max(b.days ?? 3, 1), 30) * 86_400_000).toISOString() }; break
    case 'reopen': patch = { status: 'needs_human', resolved_at: null, snoozed_until: null, alerted_at: null, reminded_at: null, escalated_at: null }; break
    case 'reassign': { if (g.level !== 'admin') return NextResponse.json({ error: 'Only an admin can reassign.' }, { status: 403 }); if (!b.staffId) return NextResponse.json({ error: 'staffId is required.' }, { status: 400 }); patch = { assignee_staff_id: b.staffId, alerted_at: null, reminded_at: null, escalated_at: null, status: 'needs_human' }; break }
    default: return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  }
  const { error } = await supabaseAdmin.from('signal_items').update(patch).eq('id', b.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (patch.status) await syncTask(b.id, patch.status as 'resolved').catch(() => undefined)
  await supabaseAdmin.from('signal_actions').insert({ item_id: b.id, action: `person_${b.action}`, ok: true, detail: `By staff ${g.session.sid}` })
  return NextResponse.json({ ok: true })
}
