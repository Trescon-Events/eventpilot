import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'

/* GET -> EVERY domain the company owns or manages (sending domains and the rest of the portfolio) with renewal facts and what uses it. For the Renewals tab. */
export async function GET(req: NextRequest) {
  const g = await gateDomainsApi(req, 'user')
  if (g instanceof NextResponse) return g
  const [d, m, l] = await Promise.all([
    supabaseAdmin.from('email_domains').select('id, domain, kind, tracking, registrar, expiry_date, auto_renew, renewal_cost, renewal_currency, lifecycle, notes, admin_decision, admin_decision_note, admin_decision_by, admin_decision_at').order('expiry_date', { ascending: true, nullsFirst: true }),
    supabaseAdmin.from('email_mailboxes').select('domain_id'),
    supabaseAdmin.from('email_sender_links').select('domain_id').eq('status', 'active'),
  ])
  if (d.error) return NextResponse.json({ error: 'Could not load domains.' }, { status: 500 })
  const used = new Set<string>([...(m.data ?? []).map(x => x.domain_id), ...(l.data ?? []).map(x => x.domain_id).filter(Boolean)])
  const by = [...new Set((d.data ?? []).map(x => x.admin_decision_by).filter(Boolean))] as string[]
  const { data: staff } = by.length ? await supabaseAdmin.from('staff_members').select('id, name').in('id', by) : { data: [] }
  const names = new Map((staff ?? []).map(x => [x.id, x.name]))
  return NextResponse.json({ domains: (d.data ?? []).map(x => ({ ...x, used: used.has(x.id), admin_decision_name: x.admin_decision_by ? names.get(x.admin_decision_by) ?? null : null })) })
}
