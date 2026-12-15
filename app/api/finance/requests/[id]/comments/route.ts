/** POST /api/finance/requests/[id]/comments {body} — a message on the request, visible to everyone who can see it. */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp } from '@/app/lib/finance-portal/access'
import { canSeeRequest, loadRequest } from '@/app/lib/finance-portal/requests'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { notifyEvent } from '@/app/lib/finance-portal/notifications'

export const runtime = 'nodejs'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || !canSeeRequest(a.ctx, row)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await req.json().catch(() => null)
  const text = typeof body?.body === 'string' ? body.body.trim().slice(0, 2000) : ''
  if (!text) return NextResponse.json({ error: 'Write a message first' }, { status: 400 })
  const { data, error } = await supabaseAdmin.from('fp_comments').insert({ request_id: row.id, author_id: a.ctx.staffId, body: text }).select('id').single()
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'comment.add', recordType: 'comment', recordId: data.id, requestId: row.id, newValues: { body: text } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  await notifyEvent('comment', row, a.ctx.staffId, text)
  return NextResponse.json({ ok: true })
}
