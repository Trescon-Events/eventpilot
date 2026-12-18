import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'

/* GET -> open alerts plus the last 30 resolved. Admin-only. */
export async function GET(req: NextRequest) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const [o, r] = await Promise.all([
    supabaseAdmin.from('email_alerts').select('*').is('resolved_at', null).order('opened_at', { ascending: false }),
    supabaseAdmin.from('email_alerts').select('*').not('resolved_at', 'is', null).order('resolved_at', { ascending: false }).limit(30),
  ])
  if (o.error || r.error) return NextResponse.json({ error: 'Could not load alerts.' }, { status: 500 })
  return NextResponse.json({ open: o.data ?? [], resolved: r.data ?? [] })
}
