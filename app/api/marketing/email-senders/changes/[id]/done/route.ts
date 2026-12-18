import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { canMarkDone, markDone, type Change } from '@/app/lib/email-senders/changes'

/* POST { note } -> the approved change has been made by hand; mark it done and (for DNS records) re-check it in public DNS. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await gateApi(req, 'admin')
  if (g instanceof NextResponse) return g
  const s = g.session
  const { id } = await params; const b = await req.json().catch(() => ({}))
  const { data: c } = await supabaseAdmin.from('email_change_requests').select('*').eq('id', id).maybeSingle()
  if (!c) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  if (!canMarkDone(c as Change)) return NextResponse.json({ error: 'Only an approved request can be marked done.' }, { status: 409 })
  try { return NextResponse.json({ ok: true, verified: await markDone(c as Change, String(b.note ?? '').trim(), s) }) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed.' }, { status: 500 }) }
}
