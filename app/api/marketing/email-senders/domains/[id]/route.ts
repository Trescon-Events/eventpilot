import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { updateRow, DOMAIN_SPEC } from '@/app/lib/email-senders/crud'

/* PATCH { fields..., reason } -> edit a domain's registry details. Admin-only, audit-logged. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await gateApi(req, 'user')
  if (g instanceof NextResponse) return g
  const s = g.session
  const { id } = await params; const b = await req.json().catch(() => ({}))
  const r = await updateRow('email_domains', DOMAIN_SPEC, id, b, String(b.reason ?? ''), s)
  return 'error' in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ domain: r.row })
}
