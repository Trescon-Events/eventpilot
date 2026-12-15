/**
 * /api/finance/vendors — the vendor picker. Vendors are the Operations Hub directory (ops_vendors); the portal never keeps its own list.
 *   GET ?q=ab     search active vendors by name (any signed-in staff)
 *   POST {name}   add a vendor to the directory (any signed-in staff; recorded in the audit log). If it already exists, that one is returned.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim().replace(/[%,()*]/g, ' ')
  let query = supabaseAdmin.from('ops_vendors').select('id, name, category').eq('active', true).order('name').limit(20)
  if (q) query = query.ilike('name', `%${q}%`)
  const { data, error } = await query
  if (error) return NextResponse.json({ error: 'Could not load vendors' }, { status: 500 })
  return NextResponse.json(data)
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const body = await req.json().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ').slice(0, 80) : ''
  if (name.length < 2) return NextResponse.json({ error: 'Enter the vendor name' }, { status: 400 })
  const { data: existing } = await supabaseAdmin.from('ops_vendors').select('id, name, active').ilike('name', name).maybeSingle()
  if (existing) return NextResponse.json({ ok: true, existing: true, vendor: { id: existing.id, name: existing.name }, inactive: existing.active === false })
  const { data, error } = await supabaseAdmin.from('ops_vendors').insert({ name, category: 'other', created_by: a.ctx.staffId }).select('id, name').single()
  if (error) return NextResponse.json({ error: 'Could not add the vendor' }, { status: 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'vendor.create', recordType: 'vendor', recordId: data.id, newValues: { name, via: 'finance portal' } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true, existing: false, vendor: data })
}
