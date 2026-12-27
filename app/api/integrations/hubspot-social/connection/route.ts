import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { getHubspotSocialClient } from '@/app/lib/hubspot/social/auth'

/* GET    /api/integrations/hubspot-social/connection — my HubSpot connection (+ for admins, everyone's). Never returns tokens.
   DELETE /api/integrations/hubspot-social/connection[?staffId=X] — disconnect mine (admins may remove anyone's). */

export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  const configured = !!(await getHubspotSocialClient())
  const cols = 'staff_id, hub_id, hubspot_user_id, hubspot_email, status, connected_at'
  const [{ data: mine }, all] = await Promise.all([
    supabaseAdmin.from('hubspot_social_connections').select(cols).eq('staff_id', session.sid).maybeSingle(),
    session.adm ? supabaseAdmin.from('hubspot_social_connections').select(`${cols}`).order('connected_at') : Promise.resolve({ data: null }),
  ])
  let everyone: unknown[] | null = null
  if (all.data) {
    const ids = all.data.map(r => r.staff_id)
    const { data: staff } = await supabaseAdmin.from('staff_members').select('id, name').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
    const names = new Map((staff ?? []).map(s => [s.id as string, s.name as string]))
    everyone = all.data.map(r => ({ ...r, name: names.get(r.staff_id) ?? null }))
  }
  return NextResponse.json({ configured, mine: mine ?? null, everyone })
}

export async function DELETE(req: NextRequest) {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  const other = req.nextUrl.searchParams.get('staffId')
  const target = other && session.adm ? other : session.sid
  const { error } = await supabaseAdmin.from('hubspot_social_connections').delete().eq('staff_id', target)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
