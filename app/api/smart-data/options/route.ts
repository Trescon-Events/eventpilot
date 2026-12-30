import { NextRequest, NextResponse } from 'next/server'
import { guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { eventChoices } from '@/app/lib/smart-data/targets'
import { ok } from '@/app/lib/smart-data/db'
import { AUTO_REQUESTER_DEPARTMENT } from '@/app/lib/smart-data/roles'
import { categories } from '@/app/lib/smart-data/tools'

/* What the request form offers: EventPilot's own events and umbrellas with their targets (never typed names), categories, and for DRT the team. */
export const GET = (req: NextRequest) => guarded(req, 'request', async who => {
  const [all, cats, roles, settings] = await Promise.all([
    eventChoices(who, true), categories(),
    supabaseAdmin.from('ld_roles').select('staff_id, staff:staff_members!ld_roles_staff_id_fkey(name, is_active)').in('role', ['drt_member', 'drt_lead']),
    supabaseAdmin.from('ld_settings').select('value').eq('key', 'backupManagerId').maybeSingle(),
  ])
  const team = new Map((ok(roles) as unknown as { staff_id: string; staff: { name: string; is_active: boolean } | null }[]).filter(r => r.staff?.is_active).map(r => [r.staff_id, r.staff!.name]))
  const backup = ok(settings)?.value as string | undefined
  if (backup && !team.has(backup)) { const b = ok(await supabaseAdmin.from('staff_members').select('name').eq('id', backup).eq('is_active', true).maybeSingle()); if (b) team.set(backup, b.name) }
  // For the DRT lead: who could take over a request whose requester has left.
  const roleIds = who.can.lead ? (ok(await supabaseAdmin.from('ld_roles').select('staff_id').neq('role', 'lookup')) ?? []).map(r => r.staff_id) : []
  const requesters = who.can.lead ? ok(await supabaseAdmin.from('staff_members').select('id, name').eq('is_active', true).neq('account_type', 'vendor').or([`department.eq.${AUTO_REQUESTER_DEPARTMENT}`, ...(roleIds.length ? [`id.in.(${[...new Set(roleIds)].join(',')})`] : [])].join(',')).order('name').limit(500)) : []
  return NextResponse.json({ requesters, events: all, categories: cats.map(c => ({ l1: c.l1, l2: c.l2 })), team: who.can.drt ? [...team].map(([id, name]) => ({ id, name })) : [], me: { id: who.staffId, drt: who.can.drt, lead: who.can.lead, admin: who.can.admin } })
})
