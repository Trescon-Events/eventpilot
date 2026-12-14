/* eslint-disable no-restricted-syntax -- email HTML: mail apps do not support CSS variables, so colours must be literal */
/*
  The scheduled work (PRD 3.1–3.3), run by GitHub Actions through /api/cron/finance-portal-sweep every hour on weekdays:
    1. Auto-move: an internal approver who has not acted in 2 working days -> the request moves to the finance check.
    2. Payment run: if anything is Board-approved and waiting, make sure this week's run exists and add what qualifies (Tuesday 6 pm cut-off).
    3. 9 am (Dubai) Monday-Friday: each internal approver gets ONE email listing what waits for them; finance reviewers get the same for finance checks.
    4. 9 am (Dubai) Thursday, Friday and Monday: each Board member gets ONE email listing everything waiting for the Board.
  Every email is recorded in fp_email_log under a key so the same email is never sent twice, even if the job runs again (or late).
  The job can run at any hour: an email goes out at the first run after 9 am that has not sent it yet.
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { REQUEST_SELECT, shapeRequests } from './requests'
import { sweepAutoMove, workingDaysBetween } from './workflow'
import { ensureCurrentRun, syncRun } from './runs'
import { boardMembers, emailsOf, financePool, itemsTable, sendFinanceMail, reqLink } from './notifications'
import { notifyStaff } from '@/app/lib/notify'
import { raiseDueRenewals } from './subscriptions'

type Shaped = Awaited<ReturnType<typeof shapeRequests>>[number]
const APP = process.env.NEXT_PUBLIC_APP_URL ?? 'https://eventpilot.tresconglobal.com'

async function alreadySent(key: string) {
  const { data } = await supabaseAdmin.from('fp_email_log').select('key').eq('key', key).maybeSingle()
  return !!data
}
async function record(key: string, to: string[]) {
  const { error } = await supabaseAdmin.from('fp_email_log').insert({ key, recipients: to })
  if (error && error.code !== '23505') console.error('[finance-portal] could not record email', key, error.message)
}

/** Send one email per person, once per key. Returns how many were sent. */
async function sendOnce(keyOf: (staffId: string) => string, byPerson: Map<string, Shaped[]>, subject: (n: number) => string, title: string, intro: string, now: Date): Promise<number> {
  const em = await emailsOf([...byPerson.keys()])
  let sent = 0
  for (const [staffId, items] of byPerson) {
    const p = em.get(staffId)
    if (!p || !items.length) continue
    const key = keyOf(staffId)
    if (await alreadySent(key)) continue
    const rows = items.map(i => ({ ...i, number: Number(i.number), by: i.requester_name ?? undefined, waited: i.waiting_since ? workingDaysBetween(new Date(i.waiting_since), now) : null }))
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2937;max-width:680px"><h2 style="font-size:17px;margin:0 0 8px">${title}</h2><p>${intro}</p>${itemsTable(rows as Parameters<typeof itemsTable>[0])}<p style="margin-top:16px"><a href="${APP}${items.length === 1 ? reqLink(items[0].id) : '/finance/approvals'}" style="color:#2563eb;font-weight:700">Open the Finance Portal</a></p><p style="color:#6b7280;font-size:12px">Finance Portal · EventPilot</p></div>`
    if (await sendFinanceMail(p.email, subject(items.length), html)) { await record(key, [p.email]); sent++ }
  }
  return sent
}

const load = async (status: string) => shapeRequests(((await supabaseAdmin.from('fp_requests').select(REQUEST_SELECT).eq('status', status).order('waiting_since', { ascending: true, nullsFirst: true })).data ?? []) as unknown as Parameters<typeof shapeRequests>[0])

/** Daily 9 am email to internal approvers (and finance reviewers) with what is waiting for them. */
export async function approverDaily(now: Date, date: string): Promise<{ internal: number; finance: number }> {
  const byApprover = new Map<string, Shaped[]>()
  for (const r of await load('awaiting_internal')) if (r.internal_approver_id) byApprover.set(r.internal_approver_id, [...(byApprover.get(r.internal_approver_id) ?? []), r])
  const internal = await sendOnce(id => `approver-daily:${id}:${date}`, byApprover, n => `${n} payment request${n === 1 ? '' : 's'} waiting for your approval`,
    'Payment requests waiting for your approval', 'These requests need your approval. If you do nothing for 2 working days they move on to the finance check.', now)
  const byReviewer = new Map<string, Shaped[]>()
  for (const r of await load('awaiting_finance')) for (const id of await financePool(r.finance_office, true)) if (id !== r.requested_by) byReviewer.set(id, [...(byReviewer.get(id) ?? []), r])
  const finance = await sendOnce(id => `finance-daily:${id}:${date}`, byReviewer, n => `${n} payment request${n === 1 ? '' : 's'} waiting for the finance check`,
    'Payment requests waiting for the finance check', 'These requests are ready for your finance check.', now)
  return { internal, finance }
}

/** Thursday / Friday / Monday 9 am: everything waiting for the Board, one email per Board member (not for their own requests). */
export async function boardEmail(kind: 'thursday' | 'friday' | 'monday', now: Date, date: string): Promise<number> {
  const waiting = await load('awaiting_board')
  if (!waiting.length) return 0
  const members = await boardMembers()
  const by = new Map<string, Shaped[]>()
  for (const m of members) { const mine = waiting.filter(r => r.requested_by !== m); if (mine.length) by.set(m, mine) }
  const lead = kind === 'thursday' ? 'This is the weekly Board batch: everything the finance team has checked and that now needs a Board decision.' : 'These requests are still waiting for a Board decision.'
  return sendOnce(id => `board-${kind}:${id}:${date}`, by, n => (kind === 'thursday' ? `Board batch: ${n} payment request${n === 1 ? '' : 's'} to decide` : `Reminder: ${n} payment request${n === 1 ? '' : 's'} still waiting for the Board`),
    kind === 'thursday' ? 'Payment requests for the Board' : 'Still waiting for the Board', `${lead} Approve before <b>Tuesday 6 pm</b> to be in Wednesday's payment run.`, now)
}

export async function runScheduled(now = new Date()) {
  const out: Record<string, unknown> = {}
  const moved = await sweepAutoMove(now); out.auto_moved = moved.moved.length
  // Subscription renewals due within 14 days get a renewal request (once per renewal date).
  out.renewals = await raiseDueRenewals(new Date(now.getTime() + 4 * 3600000).toISOString().slice(0, 10))
  // Payment run: only when something is waiting, so no empty run is created every week.
  const { count } = await supabaseAdmin.from('fp_requests').select('id', { count: 'exact', head: true }).eq('status', 'approved')
  if ((count ?? 0) > 0) {
    const run = await ensureCurrentRun({ staffId: null }, new Date(now.getTime() + 4 * 3600000).toISOString().slice(0, 10))
    const s = await syncRun({ staffId: null }, run); out.run = { date: run.run_date, added: s.ok ? s.added : 0 }
  }
  // Emails: Dubai time. Monday-Friday only, from 9 am.
  const d = new Date(now.getTime() + 4 * 3600000), dow = d.getUTCDay(), hour = d.getUTCHours(), date = d.toISOString().slice(0, 10)
  if (dow >= 1 && dow <= 5 && hour >= 9) {
    out.approver_daily = await approverDaily(now, date)
    const kind = dow === 4 ? 'thursday' : dow === 5 ? 'friday' : dow === 1 ? 'monday' : null
    if (kind) out.board_emails = await boardEmail(kind, now, date)
  }
  // A nudge in the bell on Tuesday afternoon for Board members, because the cut-off is 6 pm.
  if (dow === 2 && hour >= 14 && hour < 18) {
    const key = `board-cutoff-bell:${date}`
    const waiting = await load('awaiting_board')
    if (waiting.length && !(await alreadySent(key))) { await notifyStaff(await boardMembers(), { type: 'finance', title: 'Board approvals close at 6 pm today', body: `${waiting.length} request(s) still waiting. Approve by 6 pm to be in tomorrow's run.`, link: '/finance/board' }); await record(key, []) }
  }
  return out
}
