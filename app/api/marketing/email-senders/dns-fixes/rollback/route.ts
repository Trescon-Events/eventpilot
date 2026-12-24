import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { rollbackFix } from '@/app/lib/email-senders/dns-apply'

/* POST { id } -> put the records back as they were before a logged fix. Admin only. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({}))
  if (!Number.isInteger(b.id)) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const r = await rollbackFix(b.id, g.session.sid)
  return NextResponse.json(r, { status: r.ok ? 200 : 422 })
}
