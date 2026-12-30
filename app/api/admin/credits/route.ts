import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { ok } from '@/app/lib/smart-data/db'
import { supabaseAdmin } from '@/app/lib/supabase'
import { change, checkCredits, enterByHand, view } from '@/app/lib/credits/service'

/* The Credits page (PRD phase 2A, section 4): super admin, module admins, the DRT lead and the backup manager. No key, and no reply from a provider, is ever returned. */
export const GET = (req: NextRequest) => guarded(req, 'lead', async who => {
  const [tools, staff] = await Promise.all([view(), supabaseAdmin.from('staff_members').select('id, name').eq('is_active', true).eq('account_type', 'internal').order('name')])
  return NextResponse.json({ tools, staff: ok(staff), admin: who.can.admin }, { headers: { 'Cache-Control': 'no-store' } })
})

export const POST = (req: NextRequest) => guarded(req, 'lead', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  let error: string | null
  if (b.action === 'check') { await checkCredits(); return NextResponse.json({ ok: true }) }
  if (b.action === 'enter') error = await enterByHand(b.tool, b.amount, b.day, who.staffId)
  else if (b.action === 'change') {
    if (!who.can.admin && b.field !== 'renewsOn') return bad('Only a module admin can change this.', 403)
    error = await change(b.tool, String(b.field ?? ''), b.value ?? null, who.staffId)
  } else return bad('Unknown action.')
  if (error) return bad(error)
  ok(await supabaseAdmin.from('ld_audit').insert({ staff_id: who.staffId, action: `credits_${b.action}`, detail: { tool: b.tool, field: b.field, value: b.value, amount: b.amount, day: b.day } }))
  return NextResponse.json({ ok: true })
})
