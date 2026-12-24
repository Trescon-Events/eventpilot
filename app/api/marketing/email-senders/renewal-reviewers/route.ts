import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'
import { DOMAINS_KEY } from '@/app/lib/email-senders/access'

/* Who reviews the monthly renewals. GET -> reviewers and the staff who can be added. POST { staff_id } adds one (and gives them user-tier access so they can open the page);
   DELETE { staff_id } removes one. Admin-only. Takes effect from the next round. */
export async function GET(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const [{ data: rv }, { data: staff }] = await Promise.all([supabaseAdmin.from('email_renewal_reviewers').select('staff_id'), supabaseAdmin.from('staff_members').select('id, name, email, access_enabled').order('name')])
  const on = new Set((rv ?? []).map(r => r.staff_id))
  const ok = (staff ?? []).filter(s => s.access_enabled !== false && s.email && !String(s.email).endsWith('.invalid'))
  return NextResponse.json({ reviewers: ok.filter(s => on.has(s.id)).map(s => ({ id: s.id, name: s.name, email: s.email })), candidates: ok.filter(s => !on.has(s.id)).map(s => ({ id: s.id, name: s.name, email: s.email })) })
}
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (typeof b.staff_id !== 'string') return NextResponse.json({ error: 'Choose a person.' }, { status: 400 })
  const { data: p } = await supabaseAdmin.from('staff_members').select('id, name, access_enabled').eq('id', b.staff_id).maybeSingle()
  if (!p || p.access_enabled === false) return NextResponse.json({ error: 'That person cannot sign in.' }, { status: 400 })
  await supabaseAdmin.from('email_renewal_reviewers').upsert({ staff_id: p.id, added_by: g.session.sid })
  const { data: has } = await supabaseAdmin.from('module_access').select('id').eq('staff_id', p.id).eq('module_key', DOMAINS_KEY).maybeSingle()
  if (!has) await supabaseAdmin.from('module_access').insert({ staff_id: p.id, module_key: DOMAINS_KEY, tier: 'user', granted_by: g.session.sid })
  await writeAudit(g.session, { action: 'renewal_reviewer_added', entity: 'integration', entityId: p.id, after: { name: p.name }, reason: 'Added as a renewal reviewer' })
  return NextResponse.json({ ok: true, grantedAccess: !has })
}
export async function DELETE(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (typeof b.staff_id !== 'string') return NextResponse.json({ error: 'Choose a person.' }, { status: 400 })
  await supabaseAdmin.from('email_renewal_reviewers').delete().eq('staff_id', b.staff_id)
  await writeAudit(g.session, { action: 'renewal_reviewer_removed', entity: 'integration', entityId: b.staff_id, reason: 'Removed as a renewal reviewer' })
  return NextResponse.json({ ok: true })
}
