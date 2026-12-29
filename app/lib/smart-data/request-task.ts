// One Task Manager task per request (PRD 3.3). The request owns the status and the task mirrors it; reassigning works from either place.
import { supabaseAdmin } from '@/app/lib/supabase'
import { taskStatus } from './request-flow'
import { SITE, tell } from './request-tell'
import type { RequestRow } from './requests'
import { ok } from './db'

export const TASK_TYPE = 'Data Request'

export async function createTask(r: RequestRow, to: string | null): Promise<string | null> {
  const who = r.assignee_id ?? to
  if (!who) return null
  const type = ok(await supabaseAdmin.from('task_manager_task_types').select('id').eq('label', TASK_TYPE).maybeSingle())
  const t = ok(await supabaseAdmin.from('task_manager_tasks').insert({
    description: `Data request: ${r.name}`.slice(0, 300), event_id: r.event_id, assigned_by: r.requester_id, assigned_to: who, task_type_id: type?.id ?? null,
    deadline: r.needed_by, status: taskStatus(r.stage, r.side), priority: 'Medium', remarks: `Open the data request: ${SITE}/smart-data/requests/${r.id}`,
  }).select('id').single())
  ok(await supabaseAdmin.from('ld_requests').update({ task_id: t!.id }).eq('id', r.id))
  return t!.id
}

export async function mirrorTask(r: RequestRow): Promise<void> {
  if (!r.task_id) return
  ok(await supabaseAdmin.from('task_manager_tasks').update({ status: taskStatus(r.stage, r.side), ...(r.assignee_id ? { assigned_to: r.assignee_id } : {}), updated_at: new Date().toISOString() }).eq('id', r.task_id))
}

/** For Task Manager's own edit routes. Null: not a data request, carry on as before. Otherwise either an error to show, or `after` to run once the task is saved. */
export async function linkedTaskEdit(taskId: string, change: Record<string, unknown>, actorId: string | null): Promise<{ error: string } | { after: () => Promise<void> } | null> {
  const found = await supabaseAdmin.from('ld_requests').select('*').eq('task_id', taskId).maybeSingle()
  if (found.error || !found.data) return null   // Smart Data must never be able to stop Task Manager
  const r = found.data as RequestRow, now = ok(await supabaseAdmin.from('task_manager_tasks').select('status, event_id, task_type_id, assigned_to').eq('id', taskId).single())!
  const changed = (k: 'status' | 'event_id' | 'task_type_id' | 'assigned_to') => k in change && (change[k] || null) !== (now[k] || null)
  if (changed('status')) return { error: 'This task follows its data request, so its status changes there. Open the data request.' }
  if (changed('event_id') || changed('task_type_id')) return { error: 'The event and type of this task come from its data request.' }
  if (!changed('assigned_to')) return { after: async () => undefined }
  const { getAbilities } = await import('./abilities'), { notDrt, audit } = await import('./requests')
  if (!actorId || !(await getAbilities({ sid: actorId }))?.lead) return { error: 'Only the DRT lead can give a data request to someone else.' }
  const to = change.assigned_to as string, bad = await notDrt(to)
  if (bad) return { error: bad }
  return { after: async () => {
    ok(await supabaseAdmin.from('ld_requests').update({ assignee_id: to, ...(r.stage === 'submitted' ? { stage: 'assigned' } : {}), updated_at: new Date().toISOString() }).eq('id', r.id))
    await audit(r.id, actorId, 'assign', { to, from: 'Task Manager' }, r.event_id)
    await tell([to], r, 'Data request assigned to you', `Needed ${r.needed_by ? `by ${r.needed_by}` : 'with no date given'}.`)
  } }
}

/** Which of these tasks belong to a data request: task id → request id. Empty if Smart Data is not set up. */
export async function linkedTasks(): Promise<Record<string, string>> {
  const { data } = await supabaseAdmin.from('ld_requests').select('id, task_id').not('task_id', 'is', null).order('created_at', { ascending: false }).limit(1000)
  return Object.fromEntries((data ?? []).map(r => [r.task_id, r.id]))
}
