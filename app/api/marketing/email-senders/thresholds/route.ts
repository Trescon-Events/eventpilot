import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getThresholds, validateThresholds } from '@/app/lib/email-senders/thresholds'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* GET -> current alert thresholds (defaults until changed). PATCH { ...some thresholds, reason } -> change them. Admin-only; every change is audited. */
export async function GET(req: NextRequest) {
  { const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g }
  return NextResponse.json(await getThresholds())
}
export async function PATCH(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const v = validateThresholds(b)
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
  if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return NextResponse.json({ error: 'Say why you are changing a threshold.' }, { status: 400 })
  const before = await getThresholds()
  const rows = Object.entries(v.v).map(([key, value]) => ({ key, value, updated_by: g.session.sid, updated_at: new Date().toISOString() }))
  if (!rows.length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
  const { error } = await supabaseAdmin.from('email_settings').upsert(rows)
  if (error) return NextResponse.json({ error: 'Could not save. The settings table may not exist yet.' }, { status: 500 })
  await writeAudit(g.session, { action: 'updated', entity: 'email_settings', entityId: 'thresholds', before, after: { ...before, ...v.v }, reason: b.reason.trim() })
  return NextResponse.json({ ok: true })
}
