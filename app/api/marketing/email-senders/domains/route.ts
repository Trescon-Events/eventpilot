import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { clean, DOMAIN_SPEC } from '@/app/lib/email-senders/crud'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { domain, ...fields, reason } -> register a new sending domain. Admin-only, audit-logged. */
export async function POST(req: NextRequest) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const domain = String(b.domain ?? '').trim().toLowerCase()
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) return NextResponse.json({ error: 'Enter a domain like example.com.' }, { status: 400 })
  if (!String(b.reason ?? '').trim()) return NextResponse.json({ error: 'Add a short reason.' }, { status: 400 })
  const c = clean(DOMAIN_SPEC, b); if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
  const { data, error } = await supabaseAdmin.from('email_domains').insert({ domain, ...c.row }).select('*').single()
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'That domain is already registered.' : 'Could not save.' }, { status: error.code === '23505' ? 409 : 500 })
  await writeAudit(s, { action: 'created', entity: 'email_domains', entityId: data.id, after: data, reason: String(b.reason) })
  return NextResponse.json({ domain: data })
}
