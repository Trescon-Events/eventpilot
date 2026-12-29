/**
 * Task Manager API
 * GET  — list all tasks (with assignee/assignor names + per-assignee counts)
 * POST — create a task
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { linkedTasks } from '@/app/lib/smart-data/request-task'
import { sendTaskManagerAssigned } from '@/app/lib/email'
import { canAccessTaskManager } from './_lib/access'
import { getSession as verifiedGetSession } from '@/app/lib/access/session'

function getSession(req: NextRequest) {
  // Signature-verified (2026-09-25 cookie sweep) — never decode tcs_session by hand.
  return verifiedGetSession(req)
}

// ── GET ─────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!(await canAccessTaskManager(session))) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  // Auto-archive completed tasks from previous days ("next day" threshold)
  try {
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)
    await supabaseAdmin
      .from('task_manager_tasks')
      .update({ archived_at: new Date().toISOString() })
      .eq('status', 'Completed')
      .is('archived_at', null)
      .lt('updated_at', todayStart.toISOString())
  } catch {
    // Non-fatal if archived_at column is not yet applied in DB
  }

  const scope = req.nextUrl.searchParams.get('scope') // 'active' | 'archived' | 'all' (default 'all')

  let query = supabaseAdmin
    .from('task_manager_tasks')
    .select(`
      *,
      event:event_id ( id, name ),
      assigned_by_staff:assigned_by ( id, name, email ),
      assigned_to_staff:assigned_to ( id, name, email ),
      assigned_contact:assigned_contact_id ( id, name ),
      task_type:task_type_id ( id, label )
    `)
    .order('created_at', { ascending: false })

  if (scope === 'active') {
    query = query.is('archived_at', null)
  } else if (scope === 'archived') {
    query = query.not('archived_at', 'is', null)
  }

  let { data, error } = await query

  // Fallback resilience: If column archived_at does not exist in DB yet, query without it
  if (error && error.message.includes('archived_at')) {
    const fallbackRes = await supabaseAdmin
      .from('task_manager_tasks')
      .select(`
        *,
        event:event_id ( id, name ),
        assigned_by_staff:assigned_by ( id, name, email ),
        assigned_to_staff:assigned_to ( id, name, email ),
        assigned_contact:assigned_contact_id ( id, name ),
        task_type:task_type_id ( id, label )
      `)
      .order('created_at', { ascending: false })
    data = fallbackRes.data
    error = fallbackRes.error
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const counts: Record<string, { name: string; total: number; not_started: number; in_progress: number; completed: number }> = {}
  for (const t of data ?? []) {
    const staff = t.assigned_to_staff as { id: string; name: string } | null
    if (!staff) continue
    if (!counts[staff.id]) counts[staff.id] = { name: staff.name, total: 0, not_started: 0, in_progress: 0, completed: 0 }
    counts[staff.id].total++
    if (t.status === 'Not-Started') counts[staff.id].not_started++
    if (t.status === 'In-Progress') counts[staff.id].in_progress++
    if (t.status === 'Completed') counts[staff.id].completed++
  }

  // Active vendor IDs with a current `task-manager` module_access grant — used by the UI
  // to hide deactivated vendors from Available Now, Quick Assign, and New Task dropdowns
  // while keeping their existing & archived tasks intact.
  const { data: tmGrants } = await supabaseAdmin
    .from('module_access')
    .select('staff_id')
    .eq('module_key', 'task-manager')
  const activeVendorIds = [...new Set((tmGrants ?? []).map(g => g.staff_id))]

  // Tasks that belong to a Smart Data request link to it, and take their status from it.
  const dataRequests = await linkedTasks()
  const tasks = (data ?? []).map(t => ({ ...t, data_request_id: dataRequests[t.id] ?? null }))

  return NextResponse.json({ tasks, counts_by_assignee: counts, active_vendor_ids: activeVendorIds })
}

// ── POST ────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  const session = getSession(req)
  if (!(await canAccessTaskManager(session))) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body?.description?.trim()) return NextResponse.json({ error: 'description is required' }, { status: 400 })
  if (!body?.assigned_to) return NextResponse.json({ error: 'assigned_to is required' }, { status: 400 })
  if (!body?.task_type_id) return NextResponse.json({ error: 'task_type_id is required' }, { status: 400 })

  const { data, error } = await supabaseAdmin
    .from('task_manager_tasks')
    .insert({
      event_id:            body.event_id || null,
      description:         body.description.trim(),
      assigned_by:         body.assigned_by || session!.sid,
      assigned_to:         body.assigned_to,
      assigned_contact_id: body.assigned_contact_id || null,
      task_type_id:        body.task_type_id,
      assigned_date:       body.assigned_date || new Date().toISOString().slice(0, 10),
      deadline:            body.deadline || null,
      status:              body.status || 'Not-Started',
      priority:            body.priority || 'Medium',
      remarks:             body.remarks || null,
    })
    .select(`
      *,
      event:event_id ( id, name ),
      task_type:task_type_id ( id, label )
    `)
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Notify assigned_by + assigned_to (deduped) — non-fatal, never blocks the response.
  try {
    const recipientIds = [...new Set([data.assigned_by, data.assigned_to, session!.sid])]
    const { data: recipients } = await supabaseAdmin
      .from('staff_members')
      .select('id, name, email')
      .in('id', recipientIds)

    const byId = new Map((recipients ?? []).map(r => [r.id, r]))
    const actorName = byId.get(session!.sid)?.name ?? 'Someone'
    const notifyIds = [...new Set([data.assigned_by, data.assigned_to])]

    await Promise.all(notifyIds.map(id => {
      const staff = byId.get(id)
      if (!staff?.email) return null
      return sendTaskManagerAssigned({
        to: staff.email,
        recipientName: staff.name,
        actorName,
        taskDescription: data.description,
        eventName: (data.event as { name: string } | null)?.name ?? null,
        priority: data.priority,
        deadline: data.deadline,
      }).catch(err => console.error('sendTaskManagerAssigned failed:', err))
    }))
  } catch (err) {
    console.error('Task creation notify failed:', err)
  }

  return NextResponse.json(data, { status: 201 })
}
