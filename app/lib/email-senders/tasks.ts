import { supabaseAdmin } from '@/app/lib/supabase'
import { sendAlert } from '@/app/lib/alerts/send'
import { sameExpiry } from './godaddy'
import { ensureOnboarding } from './onboarding-core'
import { dkimSigning, googleConnect, isoWeek, mailiveryWeekly, msConnect, renewDomain, type TaskDraft } from './task-kinds'
import { msReady, OUTREACH_TENANT } from './ms-graph'
import { googleReady } from './google'
import { getThresholds } from './thresholds'
import { costLabel } from './types'

/* Guided tasks: created by EventPilot for the things only a person can do, closed by EventPilot when it can verify the result. One open task per thing (dedupe_key). */
const BASE = 'https://eventpilot.tresconglobal.com/admin/marketing/email-senders'
export type TaskRow = { id: string; kind: string; domain_id: string | null; title: string; summary: string | null; steps: { title: string; detail: string; link?: string }[]; progress: Record<string, { by: string; at: string }>; status: string; due_at: string | null; created_at: string; completed_at: string | null; completed_by: string | null; note: string | null }

export async function createTask(d: TaskDraft, dedupeKey: string, domainId: string | null, dueAt?: Date): Promise<boolean> {
  const due = dueAt ?? new Date(Date.now() + d.dueDays * 86_400_000)
  const { error } = await supabaseAdmin.from('email_tasks').insert({ kind: d.kind, dedupe_key: dedupeKey, domain_id: domainId, title: d.title, summary: d.summary, steps: d.steps, due_at: due.toISOString() })
  return !error                                           // a duplicate key means the task already exists: fine
}
/** Called right after EventPilot publishes the DKIM CNAMEs: the one step left is the Microsoft toggle. */
export async function dkimTaskFor(domainId: string): Promise<void> {
  const { data: d } = await supabaseAdmin.from('email_domains').select('id, domain, tenant_id').eq('id', domainId).maybeSingle()
  if (!d?.tenant_id) return
  const { data: t } = await supabaseAdmin.from('email_tenants').select('name').eq('id', d.tenant_id).maybeSingle()
  if (t?.name) await createTask(dkimSigning({ domain: d.domain, tenantInitial: `${t.name}.onmicrosoft.com` }), `dkim_signing:${d.id}`, d.id)
}

/** Daily: open the tasks that should exist, close the ones whose result EventPilot can verify, and tell the admins about new and overdue ones. */
export async function syncTasks(now = new Date()): Promise<{ created: number; verified: number; overdue: number }> {
  const th = await getThresholds()
  const { data: doms } = await supabaseAdmin.from('email_domains').select('id, domain, kind, tracking, expiry_date, lifecycle, purpose, admin_decision, renewal_cost, renewal_currency, notes').neq('lifecycle', 'retired')
  let created = 0
  const make = async (d: TaskDraft, key: string, id: string | null, due?: Date) => { if (await createTask(d, key, id, due)) created++ }
  for (const d of doms ?? []) {
    if (d.notes?.includes('Added automatically when it appeared') && d.kind === 'other' && !(d.purpose ?? '').trim()) { if (await ensureOnboarding(d.id, d.domain)) created++ }   // domains the GoDaddy sync added by itself start a guided onboarding
    if (d.expiry_date && d.admin_decision !== 'stop') {      // renewal: needed once the expiry is inside the warning window
      const days = Math.floor((new Date(d.expiry_date + 'T00:00:00Z').getTime() - now.getTime()) / 86_400_000)
      if (days <= th.expiry_warn_days) await make(renewDomain({ domain: d.domain, expiry: d.expiry_date, cost: costLabel(d) }), `renew_domain:${d.id}:${d.expiry_date.slice(0, 4)}`, d.id, new Date(new Date(d.expiry_date + 'T00:00:00Z').getTime() - 3 * 86_400_000))
    }
  }
  if (!(await msReady(OUTREACH_TENANT).catch(() => true))) await make(msConnect(), 'ms_connect:outreach', null)
  if (!(await googleReady().catch(() => true))) await make(googleConnect(), 'google_connect', null)
  const week = isoWeek(now)
  if (now >= new Date('2026-12-19') && now <= new Date('2027-01-31') && now.getUTCDay() === 1) await make(mailiveryWeekly({ week }), `mailivery_weekly:${week}`, null)   // Mondays through the warm-up and first weeks of sending

  // Verify open tasks whose result EventPilot can see.
  const { data: open } = await supabaseAdmin.from('email_tasks').select('*').eq('status', 'open')
  let verified = 0
  for (const t of (open ?? []) as TaskRow[]) {
    const dom = (doms ?? []).find(x => x.id === t.domain_id)
    let note: string | null = null
    if (t.kind === 'ms_connect' && (await msReady(OUTREACH_TENANT).catch(() => false))) note = 'Microsoft is connected.'
    else if (t.kind === 'google_connect' && (await googleReady().catch(() => false))) note = 'Google is connected.'
    else if (t.kind === 'classify_domain' && dom && (dom.kind !== 'other' || (dom.purpose ?? '').trim())) note = 'Kind or purpose is now set.'
    else if (t.kind === 'renew_domain') {
      const was = /before (\d{4}-\d{2}-\d{2})/.exec(t.title)?.[1]
      if (dom && dom.admin_decision === 'stop') note = 'Marked Stop by an admin: no renewal needed.'
      else if (dom && was && dom.expiry_date && !sameExpiry(dom.expiry_date, was) && dom.expiry_date > was) note = `The expiry date moved to ${dom.expiry_date}: renewed.`
    } else if (t.kind === 'mailivery_weekly') {
      const { count } = await supabaseAdmin.from('email_reputation_readings').select('id', { count: 'exact', head: true }).eq('source', 'mailivery').gte('read_at', t.created_at)
      if (count) note = 'A Mailivery reading was recorded.'
    }
    if (note) { await supabaseAdmin.from('email_tasks').update({ status: 'done', completed_at: now.toISOString(), completed_by: 'EventPilot (verified)', note }).eq('id', t.id); verified++ }
  }
  const { data: still } = await supabaseAdmin.from('email_tasks').select('id, title, due_at').eq('status', 'open')
  const overdue = (still ?? []).filter(t => t.due_at && new Date(t.due_at) < now)
  return { created, verified, overdue: overdue.length }
}

export async function openTasksHtml(): Promise<string> {
  const { data } = await supabaseAdmin.from('email_tasks').select('title, due_at').eq('status', 'open').order('due_at')
  if (!data?.length) return ''
  const now = Date.now()
  return `<p><b>${data.length} task${data.length > 1 ? 's' : ''} waiting for a person:</b></p><ul>${data.map(t => `<li>${t.due_at && new Date(t.due_at).getTime() < now ? '<b>OVERDUE: </b>' : ''}${t.title}${t.due_at ? ` (due ${t.due_at.slice(0, 10)})` : ''}</li>`).join('')}</ul><p><a href="${BASE}/tasks">Open the step-by-step tasks</a></p>`
}
export { sendAlert }
