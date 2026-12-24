import { supabaseAdmin } from '@/app/lib/supabase'
import { applyFix, ctxFor } from './dns-apply'
import { detectHost, hostReady } from './dns-providers'
import { describeChange, proposeFixes } from './dns-fixes'
import { checklist, progress, PURPOSES, SETUP_FIXES, CONNECT_STEPS, type Facts, type Purpose } from './onboarding-rules'
import { addDomainToTenant, msReady, OUTREACH_TENANT } from './ms-graph'
import { googleReady, pmEnroll, pmState } from './google'

/* Domain onboarding state. Stored in the existing email_tasks table (kind 'domain_onboarding', one per domain): progress = { purpose, skipped:{}, manual:{} }. Everything else
   is read live, so the checklist always matches reality and ticks itself as EventPilot fixes things. */
export type OnbProgress = { purpose?: Purpose; skipped?: Record<string, boolean>; manual?: Record<string, boolean> }
import { ensureOnboarding, onboardingKey as key } from './onboarding-core'
export { ensureOnboarding }
async function getRow(domainId: string) { return (await supabaseAdmin.from('email_tasks').select('id, status, progress').eq('dedupe_key', key(domainId)).maybeSingle()).data }
async function saveProgress(domainId: string, patch: (p: OnbProgress) => OnbProgress) {
  const row = await getRow(domainId); if (!row) return
  await supabaseAdmin.from('email_tasks').update({ progress: patch((row.progress ?? {}) as OnbProgress), status: 'open', completed_at: null, completed_by: null }).eq('id', row.id)   // any change reopens it; completion is re-evaluated on read
}

export async function loadFacts(domainId: string) {
  const { data: d } = await supabaseAdmin.from('email_domains').select('id, domain, kind, tenant_id, expiry_date, renewal_cost, renewal_currency, tracking').eq('id', domainId).maybeSingle()
  if (!d) return null
  await ensureOnboarding(d.id, d.domain)
  const [row, tenant, dnsQ, blQ, links, boxes, host] = await Promise.all([
    getRow(d.id),
    d.tenant_id ? supabaseAdmin.from('email_tenants').select('name').eq('id', d.tenant_id).maybeSingle() : Promise.resolve({ data: null }),
    supabaseAdmin.from('email_dns_checks').select('score, spf, dkim, dmarc, raw').eq('domain_id', d.id).order('checked_at', { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from('email_blocklist_checks').select('ok').eq('domain_id', d.id).order('checked_at', { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from('email_sender_links').select('event_id').eq('domain_id', d.id).eq('status', 'active'),
    supabaseAdmin.from('email_mailboxes').select('id', { count: 'exact', head: true }).eq('domain_id', d.id).neq('lifecycle', 'retired'),
    detectHost(d.domain),
  ])
  const linkedEvents = (links.data ?? []).map(l => l.event_id)
  const { data: evs } = linkedEvents.length ? await supabaseAdmin.from('events').select('id, name').in('id', linkedEvents) : { data: [] }
  const ready = await hostReady(host)
  const gReady = await googleReady().catch(() => false)
  const pm = gReady ? await pmState(d.domain).catch(() => null) : null
  const mReady = await msReady(OUTREACH_TENANT).catch(() => false)
  const ctx = await ctxFor(d)
  const c = dnsQ.data
  const fixes = c ? proposeFixes(ctx, c.raw ?? {}).map(p => ({ key: p.key, label: p.label, lines: p.changes.map(describeChange), auto: p.autoAllowed })) : []
  const pr = (row?.progress ?? {}) as OnbProgress
  const facts: Facts = {
    purpose: pr.purpose ?? null, skipped: pr.skipped ?? {}, manual: pr.manual ?? {},
    expiry: d.expiry_date, cost: d.renewal_cost, tenant: !!d.tenant_id, tenantName: (tenant.data as { name?: string } | null)?.name ?? null,
    host, hostReady: ready,
    dns: c ? { score: c.score, spfOk: !!c.spf?.ok, dmarcPresent: !!c.dmarc?.record, dmarcStrong: !!c.dmarc?.ok, dkimOk: !!c.dkim?.ok } : null,
    blocklistOk: blQ.data ? !!blQ.data.ok : null, links: linkedEvents.length, eventNames: (evs ?? []).map(e => e.name), mailboxes: boxes.count ?? 0, fixes,
    msReady: mReady, google: { ready: gReady, state: pm },
  }
  const items = checklist(facts), prog = progress(items)
  if (prog.complete && row?.status === 'open') await supabaseAdmin.from('email_tasks').update({ status: 'done', completed_at: new Date().toISOString(), completed_by: 'EventPilot (verified)', note: 'Every checklist item is done or skipped.' }).eq('id', row.id)
  return { domain: { id: d.id, domain: d.domain, kind: d.kind }, facts, items, progress: prog, status: prog.complete ? 'done' : (row?.status ?? 'open') }
}

export async function setPurpose(domainId: string, purpose: Purpose, actor: string): Promise<void> {
  const pre = PURPOSES[purpose]
  const { data: before } = await supabaseAdmin.from('email_domains').select('kind, audience, tracking').eq('id', domainId).maybeSingle()
  await supabaseAdmin.from('email_domains').update({ kind: pre.kind, audience: pre.audience, tracking: pre.tracking }).eq('id', domainId)
  await supabaseAdmin.from('email_audit').insert({ actor_id: actor, action: 'updated', entity: 'email_domains', entity_id: domainId, before, after: { kind: pre.kind, audience: pre.audience, tracking: pre.tracking }, reason: `Onboarding: purpose set to "${pre.label}".` })
  await saveProgress(domainId, p => ({ ...p, purpose }))
}
export const setSkipped = (domainId: string, item: string, skip: boolean) => saveProgress(domainId, p => ({ ...p, skipped: { ...(p.skipped ?? {}), [item]: skip } }))
export async function setManual(domainId: string, item: string, done: boolean) {
  await saveProgress(domainId, p => ({ ...p, manual: { ...(p.manual ?? {}), [item]: done } }))
  if (item === 'dkim_signing' && done) await supabaseAdmin.from('email_tasks').update({ status: 'done', completed_at: new Date().toISOString(), completed_by: 'Ticked in onboarding', note: 'DKIM signing confirmed in the domain onboarding.' }).eq('dedupe_key', `dkim_signing:${domainId}`).eq('status', 'open')
}

/** "Set everything up": runs the low-risk fixes the checklist shows as fixable, one after another, each re-reading live DNS first. */
export async function runSetup(domainId: string, actor: string): Promise<{ results: { fix: string; ok: boolean; message: string }[] }> {
  const f = await loadFacts(domainId); if (!f) return { results: [] }
  const keys = [...new Set(f.items.filter(i => i.state === 'fixable').flatMap(i => i.fixKeys ?? []))].filter(k => SETUP_FIXES.includes(k))
  const results: { fix: string; ok: boolean; message: string }[] = []
  for (const k of keys) { const r = await applyFix(domainId, k as never, actor, 'manual'); results.push({ fix: k, ok: r.ok, message: r.message }) }
  const steps = [...new Set(f.items.filter(i => i.state === 'fixable').flatMap(i => i.fixKeys ?? []))].filter(k => CONNECT_STEPS.includes(k))
  for (const k of CONNECT_STEPS.filter(x => steps.includes(x))) { const r = await connectStep(domainId, k, actor); results.push({ fix: k, ok: r.ok, message: r.message }) }
  return { results }
}
/** One connected-service step: add the domain to the Microsoft tenant, or enrol it in Google Postmaster Tools. */
export async function connectStep(domainId: string, step: string, actor: string): Promise<{ ok: boolean; message: string }> {
  const { data: d } = await supabaseAdmin.from('email_domains').select('id, domain').eq('id', domainId).maybeSingle(); if (!d) return { ok: false, message: 'Domain not found.' }
  let r: { ok: boolean; message: string }
  if (step === 'ms_add_domain') { const { data: t } = await supabaseAdmin.from('email_tenants').select('id, name').eq('name', OUTREACH_TENANT).maybeSingle(); r = t ? await addDomainToTenant(d, t) : { ok: false, message: 'The outreach tenant is not in the registry.' } }
  else if (step === 'pm_enroll') r = await pmEnroll(d.domain)
  else return { ok: false, message: 'Unknown step.' }
  await supabaseAdmin.from('email_audit').insert({ actor_id: actor, action: 'onboarding_step', entity: 'email_domains', entity_id: domainId, after: { step, ok: r.ok }, reason: r.message })
  return r
}
export async function openOnboardings() {
  const { data } = await supabaseAdmin.from('email_tasks').select('id, domain_id, title, created_at, progress').eq('kind', 'domain_onboarding').eq('status', 'open').order('created_at', { ascending: false })
  const ids = (data ?? []).map(t => t.domain_id).filter(Boolean) as string[]
  const { data: doms } = ids.length ? await supabaseAdmin.from('email_domains').select('id, domain').in('id', ids) : { data: [] }
  const name = new Map((doms ?? []).map(x => [x.id, x.domain]))
  return (data ?? []).map(t => ({ id: t.id, domain_id: t.domain_id as string, domain: name.get(t.domain_id as string) ?? '?', created_at: t.created_at, purpose: ((t.progress ?? {}) as OnbProgress).purpose ?? null }))
}

/** Daily: re-read every open onboarding so finished ones close themselves. */
export async function refreshOnboardings(): Promise<{ open: number; closed: number }> {
  const open = await openOnboardings(); let closed = 0
  for (const o of open) { const f = await loadFacts(o.domain_id); if (f?.status === 'done') closed++ }
  return { open: open.length - closed, closed }
}
