import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'

/* GET ?entity_ids=a,b -> the change history for those registry rows (newest first). Admin-only. Vault entries record only that a password changed or was revealed. */
export async function GET(req: NextRequest) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const ids = (req.nextUrl.searchParams.get('entity_ids') ?? '').split(',').filter(Boolean).slice(0, 50)
  if (!ids.length) return NextResponse.json({ entries: [] })
  const { data, error } = await supabaseAdmin.from('email_audit').select('id, actor_name, action, entity, entity_id, before, after, reason, created_at').in('entity_id', ids).order('created_at', { ascending: false }).limit(100)
  if (error) return NextResponse.json({ error: 'Could not load history.' }, { status: 500 })
  return NextResponse.json({ entries: data ?? [] })
}
