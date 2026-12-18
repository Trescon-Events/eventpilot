import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { updateRow, DOMAIN_SPEC } from '@/app/lib/email-senders/crud'

/* PATCH { fields..., reason } -> edit a domain's registry details. Admin-only, audit-logged. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const { id } = await params; const b = await req.json().catch(() => ({}))
  const r = await updateRow('email_domains', DOMAIN_SPEC, id, b, String(b.reason ?? ''), s)
  return 'error' in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ domain: r.row })
}
