import { NextRequest, NextResponse } from 'next/server'
import { gateEitherApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { id, step, done } -> tick or untick one step (records who and when). When the last step is ticked the task is closed by that person, unless EventPilot verifies it itself first. */
export async function POST(req: NextRequest) {
  const g = await gateEitherApi(req, 'user'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({}))
  if (typeof b.id !== 'string' || !Number.isInteger(b.step) || typeof b.done !== 'boolean') return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const { data: t } = await supabaseAdmin.from('email_tasks').select('*').eq('id', b.id).eq('status', 'open').maybeSingle()
  if (!t || b.step < 0 || b.step >= t.steps.length) return NextResponse.json({ error: 'Task not found or already closed.' }, { status: 404 })
  const { data: me } = await supabaseAdmin.from('staff_members').select('name').eq('id', g.session.sid).maybeSingle()
  const progress = { ...(t.progress ?? {}) } as Record<string, { by: string; at: string }>
  if (b.done) progress[String(b.step)] = { by: me?.name ?? 'Someone', at: new Date().toISOString() }; else delete progress[String(b.step)]
  const all = t.steps.every((_: unknown, i: number) => progress[String(i)])
  const patch: Record<string, unknown> = { progress }
  if (all) Object.assign(patch, { status: 'done', completed_at: new Date().toISOString(), completed_by: me?.name ?? 'Someone', note: 'All steps ticked.' })
  await supabaseAdmin.from('email_tasks').update(patch).eq('id', t.id)
  if (all) await writeAudit(g.session, { action: 'task_completed', entity: 'task', entityId: t.id, after: { title: t.title } })
  return NextResponse.json({ ok: true, completed: all })
}
