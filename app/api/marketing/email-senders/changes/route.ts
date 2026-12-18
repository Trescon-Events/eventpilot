import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { sendAlert } from '@/app/lib/alerts/send'
import { validateDetails, type ChangeKind } from '@/app/lib/email-senders/changes'
import { writeAudit } from '@/app/lib/email-senders/audit'

const admin = (req: NextRequest) => { const s = getSession(req); return s && s.adm && !s.vt ? s : null }

/* GET -> recent change requests with names. POST { kind, domain_id?, title, details, reason } -> propose a change (admin-only). Another admin must approve it. */
export async function GET(req: NextRequest) {
  if (!admin(req)) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const { data, error } = await supabaseAdmin.from('email_change_requests').select('*').order('proposed_at', { ascending: false }).limit(100)
  if (error) return NextResponse.json({ error: 'Could not load requests. Has the changes migration been applied?' }, { status: 500 })
  const ids = [...new Set((data ?? []).flatMap(c => [c.proposed_by, c.decided_by, c.done_by]).filter(Boolean))]
  const { data: staff } = ids.length ? await supabaseAdmin.from('staff_members').select('id, name').in('id', ids) : { data: [] }
  const names = Object.fromEntries((staff ?? []).map(x => [x.id, x.name]))
  return NextResponse.json({ changes: data ?? [], names })
}
export async function POST(req: NextRequest) {
  const s = admin(req)
  if (!s) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const kind = String(b.kind ?? '') as ChangeKind
  if (!['dns_record', 'microsoft_setting', 'other'].includes(kind)) return NextResponse.json({ error: 'Choose what kind of change this is.' }, { status: 400 })
  const title = String(b.title ?? '').trim(), reason = String(b.reason ?? '').trim()
  if (!title || !reason) return NextResponse.json({ error: 'A title and a reason are required.' }, { status: 400 })
  const v = validateDetails(kind, b.details ?? {}); if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
  if (kind === 'dns_record' && !b.domain_id) return NextResponse.json({ error: 'Choose the domain for a DNS change.' }, { status: 400 })
  const { data, error } = await supabaseAdmin.from('email_change_requests').insert({ kind, domain_id: b.domain_id ?? null, title, details: v.details, reason, proposed_by: s.sid }).select('*').single()
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(s, { action: 'change_proposed', entity: 'email_change_requests', entityId: data.id, after: { title, kind }, reason })
  await sendAlert('email_sender_change', { subject: `Approval needed: ${title}`, html: `<p><b>${title}</b></p><p>Why: ${reason}</p><p><a href="https://eventpilot.tresconglobal.com/admin/marketing/email-senders/changes">Open the request</a>. Whoever proposed it cannot approve it.</p>`, bellTitle: `Approval needed: ${title}`, bellBody: reason, link: '/admin/marketing/email-senders/changes' }).catch(() => false)
  return NextResponse.json({ change: data })
}
