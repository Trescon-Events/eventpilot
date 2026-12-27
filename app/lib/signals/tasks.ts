import { supabaseAdmin } from '@/app/lib/supabase'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'

/* Each needs-human signal also gets ONE Task Manager task for its owner, so it shows up beside their other work.
   One-way and small on purpose: Signals owns the item; the task just mirrors it. Resolving the signal completes the task,
   reopening it restarts the task. Nothing here touches Task Manager code, only its table, through the same columns its own API writes. */
const BASE = 'https://eventpilot.tresconglobal.com/admin/signals'
type Item = { id: string; section: string; title: string; summary: string | null; assignee_staff_id: string | null; deadline: string | null; kind: string; task_id: string | null; steps: { title: string; detail: string; link?: string }[] | null }

let typeId: string | null = null
async function signalsTypeId(): Promise<string | null> {
  if (typeId) return typeId
  const { data } = await supabaseAdmin.from('task_manager_task_types').select('id').eq('label', 'Signals').maybeSingle()
  typeId = data?.id ?? null
  return typeId
}

const HIGH = /billing|security|permission|legal|dns|expir/i

/** Creates the task if the signal needs a person, has an owner and has none yet. Returns true when one was created. */
export async function ensureTask(it: Item): Promise<boolean> {
  if (it.task_id || !it.assignee_staff_id) return false
  const tt = await signalsTypeId(); if (!tt) return false          // migration not run yet: skip quietly
  const { data: sa } = await supabaseAdmin.from('staff_members').select('id').eq('email', SUPER_ADMIN_EMAIL).maybeSingle()
  const steps = (it.steps ?? []).map((s, i) => `${i + 1}. ${s.title}: ${s.detail}${s.link ? ` (${s.link})` : ''}`).join('\n')
  const due = it.deadline ? it.deadline.slice(0, 10) : new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
  const { data: t, error } = await supabaseAdmin.from('task_manager_tasks').insert({
    description: `Signals: ${it.title}`.slice(0, 300), assigned_by: sa?.id ?? it.assignee_staff_id, assigned_to: it.assignee_staff_id, task_type_id: tt,
    deadline: due, status: 'Not-Started', priority: HIGH.test(`${it.kind} ${it.title}`) ? 'High' : 'Medium',
    remarks: `${it.summary ?? ''}\n\nOpen in Signals: ${BASE}/${it.section}\n\nSteps:\n${steps}`.trim(),
  }).select('id').single()
  if (error || !t) return false
  await supabaseAdmin.from('signal_items').update({ task_id: t.id }).eq('id', it.id)
  return true
}

/** Keeps the task in step when a person changes the signal in Signals. */
export async function syncTask(itemId: string, signalStatus: 'resolved' | 'needs_human' | 'acknowledged' | 'snoozed'): Promise<void> {
  const { data: it } = await supabaseAdmin.from('signal_items').select('task_id').eq('id', itemId).maybeSingle()
  if (!it?.task_id) return
  const status = signalStatus === 'resolved' ? 'Completed' : signalStatus === 'needs_human' ? 'Not-Started' : 'In-Progress'
  await supabaseAdmin.from('task_manager_tasks').update({ status }).eq('id', it.task_id)
}
