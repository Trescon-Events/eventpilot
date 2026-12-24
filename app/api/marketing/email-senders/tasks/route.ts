import { NextRequest, NextResponse } from 'next/server'
import { gateEitherApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'

/* GET -> open tasks first (by due date), then the last 30 closed ones. Any console user can read. */
export async function GET(req: NextRequest) {
  { const g = await gateEitherApi(req, 'user'); if (g instanceof NextResponse) return g }
  const scope = req.nextUrl.searchParams.get('scope')                       // 'domains' | 'email' | none = all
  const kinds = scope === 'domains' ? ['dkim_signing', 'classify_domain', 'renew_domain', 'ms_connect', 'google_connect'] : scope === 'email' ? ['mailivery_weekly'] : null
  const [{ data: open }, { data: closed }] = await Promise.all([
    (kinds ? supabaseAdmin.from('email_tasks').select('*').eq('status', 'open').in('kind', kinds) : supabaseAdmin.from('email_tasks').select('*').eq('status', 'open')).order('due_at', { ascending: true }),
    (kinds ? supabaseAdmin.from('email_tasks').select('*').neq('status', 'open').in('kind', kinds) : supabaseAdmin.from('email_tasks').select('*').neq('status', 'open')).order('completed_at', { ascending: false }).limit(30),
  ])
  const ids = [...new Set([...(open ?? []), ...(closed ?? [])].map(t => t.domain_id).filter(Boolean))]
  const { data: doms } = ids.length ? await supabaseAdmin.from('email_domains').select('id, domain').in('id', ids) : { data: [] }
  const name = new Map((doms ?? []).map(d => [d.id, d.domain]))
  const add = (t: { domain_id: string | null }) => ({ ...t, domain: t.domain_id ? name.get(t.domain_id) ?? null : null })
  return NextResponse.json({ open: (open ?? []).map(add), closed: (closed ?? []).map(add) })
}
