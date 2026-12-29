import { NextRequest, NextResponse } from 'next/server'
import { guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { eventDays } from '@/app/lib/events/event-days'
import { allRows, ok } from '@/app/lib/smart-data/db'
import { AUTO_REQUESTER_DEPARTMENT } from '@/app/lib/smart-data/roles'
import { categories } from '@/app/lib/smart-data/tools'

/* What the request form offers: EventPilot's own events and umbrellas (never typed names), categories, and for DRT the team. */
// event-dates: project-dates-ok — only handed to eventDays(), which prefers the real event days
type Ev = { id: string; name: string; event_date: string | null; end_date: string | null; actual_start_date: string | null; actual_end_date: string | null }
export const GET = (req: NextRequest) => guarded(req, 'request', async who => {
  const cols = 'id, name, event_date, end_date, actual_start_date, actual_end_date', today = new Date().toISOString().slice(0, 10)
  const [events, umbrellas, cats, roles, settings] = await Promise.all([
    allRows<Ev>((a, b) => supabaseAdmin.from('events').select(cols).order('id').range(a, b)), allRows<Ev>((a, b) => supabaseAdmin.from('event_umbrellas').select(cols).order('id').range(a, b)), categories(),
    supabaseAdmin.from('ld_roles').select('staff_id, staff:staff_members!ld_roles_staff_id_fkey(name, is_active)').in('role', ['drt_member', 'drt_lead']),
    supabaseAdmin.from('ld_settings').select('value').eq('key', 'backupManagerId').maybeSingle(),
  ])
  const pick = (kind: 'event' | 'umbrella') => (e: Ev) => { const d = eventDays(e); return { kind, id: e.id, name: e.name, start: d.start, days: d.source === 'event_days', past: !!d.end && d.end < today } }
  const all = [...events.map(pick('event')), ...umbrellas.map(pick('umbrella'))].sort((a, b) => Number(a.past) - Number(b.past) || (a.past ? String(b.start).localeCompare(String(a.start)) : String(a.start ?? '9999').localeCompare(String(b.start ?? '9999'))) || a.name.localeCompare(b.name))
  const team = new Map((ok(roles) as unknown as { staff_id: string; staff: { name: string; is_active: boolean } | null }[]).filter(r => r.staff?.is_active).map(r => [r.staff_id, r.staff!.name]))
  const backup = ok(settings)?.value as string | undefined
  if (backup && !team.has(backup)) { const b = ok(await supabaseAdmin.from('staff_members').select('name').eq('id', backup).eq('is_active', true).maybeSingle()); if (b) team.set(backup, b.name) }
  // For the DRT lead: who could take over a request whose requester has left.
  const roleIds = who.can.lead ? (ok(await supabaseAdmin.from('ld_roles').select('staff_id').neq('role', 'lookup')) ?? []).map(r => r.staff_id) : []
  const requesters = who.can.lead ? ok(await supabaseAdmin.from('staff_members').select('id, name').eq('is_active', true).neq('account_type', 'vendor').or([`department.eq.${AUTO_REQUESTER_DEPARTMENT}`, ...(roleIds.length ? [`id.in.(${[...new Set(roleIds)].join(',')})`] : [])].join(',')).order('name').limit(500)) : []
  return NextResponse.json({ requesters, events: all, categories: cats.map(c => ({ l1: c.l1, l2: c.l2 })), team: who.can.drt ? [...team].map(([id, name]) => ({ id, name })) : [], me: { id: who.staffId, drt: who.can.drt, lead: who.can.lead, admin: who.can.admin } })
})
