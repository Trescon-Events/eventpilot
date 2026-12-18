import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { clean, MAILBOX_SPEC } from '@/app/lib/email-senders/crud'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { domain_id, address, ...fields, reason } -> register a new mailbox. The address must belong to its domain. Admin-only, audit-logged. */
export async function POST(req: NextRequest) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const address = String(b.address ?? '').trim().toLowerCase()
  const { data: d } = await supabaseAdmin.from('email_domains').select('id, domain').eq('id', String(b.domain_id ?? '')).maybeSingle()
  if (!d) return NextResponse.json({ error: 'Choose a domain.' }, { status: 400 })
  if (!address.endsWith('@' + d.domain) || address.length <= d.domain.length + 1) return NextResponse.json({ error: `The address must end in @${d.domain}.` }, { status: 400 })
  if (!String(b.reason ?? '').trim()) return NextResponse.json({ error: 'Add a short reason.' }, { status: 400 })
  const c = clean(MAILBOX_SPEC, b); if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
  const { data, error } = await supabaseAdmin.from('email_mailboxes').insert({ domain_id: d.id, address, ...c.row }).select('*').single()
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'That mailbox is already registered.' : 'Could not save.' }, { status: error.code === '23505' ? 409 : 500 })
  await writeAudit(s, { action: 'created', entity: 'email_mailboxes', entityId: data.id, after: data, reason: String(b.reason) })
  return NextResponse.json({ mailbox: data })
}
