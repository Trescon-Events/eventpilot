/** GET /api/finance/commitments?vendor_id=&currency= — the person's own earlier agreed totals with a vendor (finance admins see all), for linking a part payment or balance. */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const vendor = new URL(req.url).searchParams.get('vendor_id')
  if (!isUuid(vendor)) return NextResponse.json({ error: 'vendor_id required' }, { status: 400 })
  let q = supabaseAdmin.from('fp_commitments').select('id, description, agreed_total, currency, created_at').eq('vendor_id', vendor).order('created_at', { ascending: false }).limit(20)
  if (!can.financeAdmin(a.ctx) && !can.seeAll(a.ctx)) q = q.eq('created_by', a.ctx.staffId)
  const { data, error } = await q
  if (error) return NextResponse.json({ error: 'Could not load' }, { status: 500 })
  const ids = (data ?? []).map(c => c.id)
  const { data: used } = ids.length ? await supabaseAdmin.from('fp_requests').select('commitment_id, amount').in('commitment_id', ids).not('status', 'in', '(cancelled,rejected)') : { data: [] }
  return NextResponse.json((data ?? []).map(c => {
    const so_far = (used ?? []).filter(u => u.commitment_id === c.id).reduce((s, u) => s + Number(u.amount), 0)
    return { ...c, agreed_total: Number(c.agreed_total), requested_so_far: so_far, remaining: Math.max(0, Number(c.agreed_total) - so_far) }
  }))
}
