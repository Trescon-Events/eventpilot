import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { AUTOFIX_KEY } from '@/app/lib/email-senders/dns-apply'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { enabled } -> switch automatic DNS fixing on or off. Admin only; audited. Default is OFF. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({}))
  if (typeof b.enabled !== 'boolean') return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const { error } = await supabaseAdmin.from('email_settings').upsert({ key: AUTOFIX_KEY, value: b.enabled ? 1 : 0, updated_by: g.session.sid, updated_at: new Date().toISOString() })
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(g.session, { action: 'dns_autofix_toggled', entity: 'setting', entityId: AUTOFIX_KEY, after: { enabled: b.enabled } })
  return NextResponse.json({ ok: true, enabled: b.enabled })
}
