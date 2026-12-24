import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { applyFix } from '@/app/lib/email-senders/dns-apply'
import { FIXES, type FixKey } from '@/app/lib/email-senders/dns-fixes'

/* POST { domain_id, fix } -> apply one proposed fix now (manual). Admin only. The records are re-read from the DNS host, so nothing stale is overwritten. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({}))
  if (typeof b.domain_id !== 'string' || !(b.fix in FIXES)) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const r = await applyFix(b.domain_id, b.fix as FixKey, g.session.sid, 'manual')
  return NextResponse.json(r, { status: r.ok ? 200 : 422 })
}
