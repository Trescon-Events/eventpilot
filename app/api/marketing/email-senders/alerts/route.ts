import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'

/* GET -> open alerts plus the last 30 resolved. Admin-only. */
export async function GET(req: NextRequest) {
  const g = await gateApi(req, 'user')
  if (g instanceof NextResponse) return g
  const [o, r] = await Promise.all([
    supabaseAdmin.from('email_alerts').select('*').is('resolved_at', null).order('opened_at', { ascending: false }),
    supabaseAdmin.from('email_alerts').select('*').not('resolved_at', 'is', null).order('resolved_at', { ascending: false }).limit(30),
  ])
  if (o.error || r.error) return NextResponse.json({ error: 'Could not load alerts.' }, { status: 500 })
  return NextResponse.json({ open: o.data ?? [], resolved: r.data ?? [] })
}
