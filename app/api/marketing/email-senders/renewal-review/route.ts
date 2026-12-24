import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { domainUsage, usageText, inActiveUse } from '@/app/lib/email-senders/usage'

/* GET -> the latest renewal review rounds with every domain, every reviewer's answer and comment, who has submitted, and the admins' outcomes. */
export async function GET(req: NextRequest) {
  const g = await gateDomainsApi(req, 'user')
  if (g instanceof NextResponse) return g
  const { data: cycles } = await supabaseAdmin.from('email_renewal_cycles').select('*').order('cycle_month', { ascending: false }).limit(6)
  const ids = (cycles ?? []).map(c => c.id)
  const [dec, sub, out] = ids.length ? await Promise.all([
    supabaseAdmin.from('email_renewal_decisions').select('*').in('cycle_id', ids), supabaseAdmin.from('email_renewal_submissions').select('*').in('cycle_id', ids), supabaseAdmin.from('email_renewal_outcomes').select('*').in('cycle_id', ids),
  ]) : [{ data: [] }, { data: [] }, { data: [] }]
  const domIds = [...new Set((cycles ?? []).flatMap(c => c.domain_ids as string[]))]
  const usage = await domainUsage()
  const [{ data: doms }] = await Promise.all([
    domIds.length ? supabaseAdmin.from('email_domains').select('id, domain, kind, tracking, expiry_date, auto_renew, renewal_cost, renewal_currency').in('id', domIds) : Promise.resolve({ data: [] }),
  ])
  const staffIds = [...new Set([...(cycles ?? []).flatMap(c => c.reviewer_ids as string[]), ...(dec.data ?? []).map(d => d.staff_id), ...(out.data ?? []).map(o => o.done_by).filter(Boolean)])]
  const { data: staff } = staffIds.length ? await supabaseAdmin.from('staff_members').select('id, name').in('id', staffIds) : { data: [] }
  return NextResponse.json({
    me: { id: g.session.sid, level: g.level }, names: Object.fromEntries((staff ?? []).map(s => [s.id, s.name])),
    domains: Object.fromEntries((doms ?? []).map(d => [d.id, { ...d, usage: usageText(usage.get(d.id), d), inUse: inActiveUse(usage.get(d.id)) }])),
    cycles: (cycles ?? []).map(c => ({ ...c, decisions: (dec.data ?? []).filter(d => d.cycle_id === c.id), submissions: (sub.data ?? []).filter(s => s.cycle_id === c.id), outcomes: (out.data ?? []).filter(o => o.cycle_id === c.id) })),
  })
}
