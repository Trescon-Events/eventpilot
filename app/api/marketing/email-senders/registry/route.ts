import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'

/* GET -> the whole sender registry (tenants, domains, mailboxes). Admin-only. Read-only in Phase 1. */
export async function GET(req: NextRequest) {
  const g = await gateApi(req, 'user')
  if (g instanceof NextResponse) return g
  const [t, d, m] = await Promise.all([
    supabaseAdmin.from('email_tenants').select('*').order('name'),
    supabaseAdmin.from('email_domains').select('*').eq('tracking', 'sending').order('domain'),
    supabaseAdmin.from('email_mailboxes').select('*').order('address'),
  ])
  const c = await supabaseAdmin.from('email_dns_checks').select('*').order('checked_at', { ascending: false }).limit(400)
  const latest: Record<string, unknown> = {}
  for (const row of c.data ?? []) if (!latest[row.domain_id]) latest[row.domain_id] = row
  const bl = await supabaseAdmin.from('email_blocklist_checks').select('*').order('checked_at', { ascending: false }).limit(400)
  const blocklists: Record<string, unknown> = {}
  for (const row of bl.data ?? []) if (!blocklists[row.domain_id]) blocklists[row.domain_id] = row
  const al = await supabaseAdmin.from('email_alerts').select('id, severity').is('resolved_at', null)
  const rd = await supabaseAdmin.from('email_reputation_readings').select('domain_id, source, metric, value, read_at').order('read_at', { ascending: false }).limit(600)
  const readings: Record<string, unknown[]> = {}
  for (const r of rd.data ?? []) { const a = (readings[r.domain_id] ??= []); if (a.length < 30) a.push(r) }
  const error = t.error ?? d.error ?? m.error
  if (error) return NextResponse.json({ error: 'Could not load the registry. Has the Email Senders migration been applied?' }, { status: 500 })
  return NextResponse.json({ tenants: t.data ?? [], domains: d.data ?? [], mailboxes: m.data ?? [], checks: latest, blocklists, readings, openAlerts: { total: al.data?.length ?? 0, critical: (al.data ?? []).filter(a => a.severity === 'critical').length } })
}
