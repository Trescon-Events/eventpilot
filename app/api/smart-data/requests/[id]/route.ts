import { NextRequest, NextResponse } from 'next/server'
import { bad, listClosed, mayWork, withRequest, type Who } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { howMany, ok } from '@/app/lib/smart-data/db'
import { act, actor, addCompanies, addPeople, audit, contextOf, eventName, leadId, loadRequest, MAX_PEOPLE, stateOf, type PersonInput, type RequestRow } from '@/app/lib/smart-data/requests'
import { checkChoice, requestTarget } from '@/app/lib/smart-data/targets'
import { createTask } from '@/app/lib/smart-data/request-task'
import { ACTIONS, allowed, startBlockers, type Action } from '@/app/lib/smart-data/request-flow'
import { HUBSPOT_PORTAL } from '@/app/lib/smart-data/hubspot-fields'

/* Which value the contacts get may change until the HubSpot check that the final approval is based on. */
const mayChoose = (who: Who, r: RequestRow) => !!r.target_field && !!(r.event_id ?? r.umbrella_id) && r.side !== 'cancelled' && !['final_approval', 'delivering', 'delivered'].includes(r.stage) && !r.approvals.review && (r.requester_id === who.staffId || mayWork(who, r))
type Ctx = { params: Promise<{ id: string }> }

export const GET = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (who, r) => {
  const db = supabaseAdmin, count = (use: string) => howMany(db.from('ld_request_companies').select('id', { count: 'exact' }).eq('request_id', r.id).eq('use', use).limit(1))
  const [ctx, target, event, at, exclude, similar, companies, history, files, credits, plans] = await Promise.all([
    contextOf(r), requestTarget(r), eventName(r), count('at'), count('exclude'), count('similar'),
    db.from('ld_request_companies').select('id, use, name, domain, country').eq('request_id', r.id).order('created_at').order('id').limit(100),
    db.from('ld_audit').select('action, detail, created_at, staff_id').eq('request_id', r.id).order('id', { ascending: false }).limit(100),
    db.from('ld_request_files').select('id, name, size').eq('request_id', r.id).order('created_at'),
    db.rpc('ld_request_credits', { p_ids: [r.id] }),
    Promise.all(['create', 'update', 'same'].map(a => howMany(db.from('ld_request_people').select('id', { count: 'exact' }).eq('request_id', r.id).eq('status', 'ready').eq('plan->>action', a).limit(1)))),
  ])
  const past = ok(history) as { action: string; detail: { to?: string; for?: string; note?: string }; created_at: string; staff_id: string | null }[]
  const signed = Object.values(r.approvals).flatMap(a => a ? [a.by, a.for] : [])
  const ids = [...new Set([r.requester_id, r.assignee_id, ...signed, ...past.flatMap(h => [h.staff_id, h.detail.to, h.detail.for])].filter((x): x is string => !!x))]
  const staff: Record<string, { id: string; name: string; is_active: boolean }> = Object.fromEntries((ok(await db.from('staff_members').select('id, name, is_active').in('id', ids)) ?? []).map(s => [s.id, s]))
  const running = ctx.jobs.length ? ok(await db.from('ld_job_items').select('id').in('job_id', ctx.jobs.map(j => j.id)).in('status', ['queued', 'running']).limit(1))!.length > 0 : false
  return NextResponse.json({
    request: r, event, targetWaits: ctx.targetWaits, target: { field: r.target_field, state: target.state, values: target.values.map(v => v.label), options: target.target.confirmed, choose: mayChoose(who, r) },
    names: Object.fromEntries(Object.values(staff).map(s => [s.id, s.name])), requesterLeft: !staff[r.requester_id]?.is_active, counts: ctx.counts, jobs: ctx.jobs, running, companies: ok(companies), companyCounts: { at, exclude, similar }, history: past, files: ok(files), credits: ok(credits),
    plan: { create: plans[0], update: plans[1], same: plans[2] }, blockers: r.stage === 'list_approval' ? startBlockers(stateOf(r), ctx) : [], creditLimit: ctx.creditLimit, mappingApproved: ctx.mappingApproved,
    actions: allowed(stateOf(r), actor(who.staffId, who.can), ctx).filter(a => a !== 'resume_job' || ctx.jobs.some(j => j.status === 'paused') && r.side !== 'on_hold'), mayWork: mayWork(who, r), drt: who.can.drt, lead: who.can.lead,
    links: Object.fromEntries(Object.entries(r.lists).map(([k, id]) => [k, `https://app.hubspot.com/contacts/${HUBSPOT_PORTAL}/objectLists/${id}/filters`])),
  })
})

export const POST = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (who, r) => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, action = String(b.action ?? '')
  if ((ACTIONS as string[]).includes(action)) {
    const res = await act(r, action as Action, who.staffId, who.can, { version: typeof b.version === 'string' ? b.version : undefined, note: typeof b.note === 'string' ? b.note.slice(0, 1000) : undefined, assigneeId: typeof b.assigneeId === 'string' ? b.assigneeId : undefined })
    return 'error' in res ? bad(res.error, 409) : NextResponse.json(res)
  }
  if (r.side === 'cancelled') return bad('This request was cancelled.', 409)
  if (action === 'add_people' || action === 'add_companies' || action === 'remove_company') {
    const closed = listClosed(who, r)
    if (closed) return closed
    if (action === 'remove_company') { ok(await supabaseAdmin.from('ld_request_companies').delete().eq('request_id', r.id).eq('id', String(b.companyId))); await audit(r.id, who.staffId, action, {}, r.event_id); return NextResponse.json({ ok: true }) }
    if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > MAX_PEOPLE) return bad(`Give between 1 and ${MAX_PEOPLE.toLocaleString('en-GB')} rows.`)
    if (action === 'add_companies' && !['at', 'exclude', 'similar'].includes(String(b.use))) return bad('Say what this list is for.')
    const res = action === 'add_people' ? await addPeople(r, b.rows as PersonInput[], who.staffId).catch(e => { if (/LIST_CLOSED/.test(e?.message)) return null; throw e }) : await addCompanies(r, String(b.use), b.rows as { name?: string }[], who.staffId)
    if (!res) return bad('The list was closed while this was being added. Look at the request again.', 409)
    await audit(r.id, who.staffId, action, { ...res, ...(b.use ? { use: b.use } : {}) }, r.event_id)
    if (r.stage !== 'building') { const now = await loadRequest(r.id); if (now) await act(now, 'start', who.staffId, who.can) }
    return NextResponse.json({ ok: true, ...res })
  }
  if (action === 'set_target') {
    if (!mayChoose(who, r)) return bad('The target cannot be changed any more.', 409)
    const place = { kind: r.event_id ? 'event' as const : 'umbrella' as const, id: (r.event_id ?? r.umbrella_id)!, name: await eventName(r) }, t = await checkChoice(place, r.target_field!, b.values, false)
    if ('error' in t) return bad(t.error)
    ok(await supabaseAdmin.from('ld_requests').update({ target_values: t.values, updated_at: new Date().toISOString() }).eq('id', r.id))
    await audit(r.id, who.staffId, action, { values: t.values }, r.event_id)
    return NextResponse.json({ ok: true })
  }
  if (action === 'recreate_task') {
    if (r.task_id) return bad('This request already has a task.', 409)
    if (!who.can.drt && r.requester_id !== who.staffId) return bad('Not allowed.', 403)
    const id = await createTask(r, await leadId())
    if (!id) return bad('There is no DRT lead to give the task to. Set one in Settings.')
    await audit(r.id, who.staffId, action, {}, r.event_id)
    return NextResponse.json({ ok: true })
  }
  if (action === 'new_requester') {
    if (!who.can.lead) return bad('Only the DRT lead can change who owns a request.', 403)
    const { getAbilities } = await import('@/app/lib/smart-data/abilities'), to = String(b.staffId ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(to) || !(await getAbilities({ sid: to }))?.request) return bad('Choose someone who may raise data requests.')
    ok(await supabaseAdmin.from('ld_requests').update({ requester_id: to, updated_at: new Date().toISOString() }).eq('id', r.id))
    await audit(r.id, who.staffId, action, { to }, r.event_id)
    return NextResponse.json({ ok: true })
  }
  return bad('Unknown action.')
})
