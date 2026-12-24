import { supabaseAdmin } from '@/app/lib/supabase'
import { sendAlert } from '@/app/lib/alerts/send'
import { FIXES, proposeFixes, describeChange, type Change, type FixCtx, type FixKey, type Proposal, type RecType } from './dns-fixes'
import { detectHost, dnsFor, hostReady, type Host } from './dns-providers'
import { lookupDomain, scoreDns } from './dns-check'
import { dkimTaskFor } from './tasks'

/* Applies, verifies and rolls back DNS fixes. The log is email_audit (action dns_fix_applied / dns_fix_failed / dns_fix_rolled_back; `after` holds the change set and
   `before` the records as they were), so no extra table is needed. Automatic fixing is OFF until an admin switches it on (email_settings.dns_autofix = 1), and even then
   only fixes marked autoAllowed on outreach domains run, at most MAX_AUTO per daily run, never a domain changed in the last 24 hours. */
const BASE = 'https://eventpilot.tresconglobal.com/admin/marketing/email-senders'
export const MAX_AUTO = 5
export const AUTOFIX_KEY = 'dns_autofix'
type Dom = { id: string; domain: string; kind: string; tenant_id: string | null }
export type ApplyResult = { ok: boolean; message: string; fixId?: number; verified?: boolean; humanAfter?: string }

export async function autofixEnabled(): Promise<boolean> {
  const { data } = await supabaseAdmin.from('email_settings').select('value').eq('key', AUTOFIX_KEY).maybeSingle()
  return Number(data?.value ?? 0) === 1
}
async function ctxFor(d: Dom): Promise<FixCtx> {
  let tenantInitial: string | null = null
  if (d.tenant_id) { const { data } = await supabaseAdmin.from('email_tenants').select('name').eq('id', d.tenant_id).maybeSingle(); if (data?.name) tenantInitial = `${data.name}.onmicrosoft.com` }
  return { domain: d.domain, kind: d.kind, microsoft: !!d.tenant_id, tenantInitial }
}
const actorName = async (id: string | null) => id ? (await supabaseAdmin.from('staff_members').select('name').eq('id', id).maybeSingle()).data?.name ?? null : 'EventPilot (automatic)'
async function log(action: string, d: Dom, actor: string | null, before: unknown, after: unknown, reason?: string): Promise<number | undefined> {
  const { data } = await supabaseAdmin.from('email_audit').insert({ actor_id: actor, actor_name: await actorName(actor), action, entity: 'domain', entity_id: d.id, before, after, reason: reason ?? null }).select('id').single()
  return data?.id
}
/** Public resolvers cache the old records for up to the TTL, so a re-check seconds after a change would still see the old ones. Re-score using what the DNS host now confirms for the records we changed, and store that as the latest check. */
async function rescoreAfter(d: Dom, changes: Change[]): Promise<number | null> {
  try {
    const raw = await lookupDomain(d.domain, !!d.tenant_id)
    for (const c of changes) {
      if (c.type === 'TXT' && c.name === '@') raw.spf = c.after.filter(v => /^v=spf1(\s|$)/i.test(v))
      else if (c.type === 'TXT' && c.name === '_dmarc') raw.dmarc = c.after.filter(v => /^v=DMARC1/i.test(v))
      else { const m = /^(selector[12])\._domainkey$/.exec(c.name); if (c.type === 'CNAME' && m) raw.dkim[m[1]] = c.after.map(v => `CNAME ${v}`) }
    }
    const { data: boxes } = await supabaseAdmin.from('email_mailboxes').select('id').eq('domain_id', d.id).limit(1)
    const r = scoreDns(raw, { microsoft: !!d.tenant_id, expectsMail: !!boxes?.length || d.kind === 'transactional' })
    await supabaseAdmin.from('email_dns_checks').insert({ domain_id: d.id, mx_ok: r.mx_ok, spf: r.spf, dkim: r.dkim, dmarc: r.dmarc, raw: { ...raw, mx_result: r.mx }, score: r.score })
    return r.score
  } catch { return null }
}
const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i])

/** Re-reads the records from the DNS host right now, re-plans the fix on them, writes, reads back, and re-checks public DNS. */
export async function applyFix(domainId: string, key: FixKey, actor: string | null, mode: 'manual' | 'auto'): Promise<ApplyResult> {
  const def = FIXES[key]; if (!def) return { ok: false, message: 'Unknown fix.' }
  const { data: d } = await supabaseAdmin.from('email_domains').select('id, domain, kind, tenant_id').eq('id', domainId).maybeSingle()
  if (!d) return { ok: false, message: 'Domain not found.' }
  if (mode === 'auto' && !(def.autoAllowed && d.kind === 'outreach')) return { ok: false, message: 'Not allowed to run automatically.' }
  const host: Host = await detectHost(d.domain)
  if (host === 'other') return { ok: false, message: 'This domain\'s DNS is hosted somewhere EventPilot cannot edit. A person has to make the change there.' }
  if (!(await hostReady(host))) return { ok: false, message: `No ${host === 'godaddy' ? 'GoDaddy write' : 'Cloudflare'} token is saved yet.` }
  const ctx = await ctxFor(d)
  let changes: Change[] = []
  try {
    const dns = await dnsFor(d.domain, host), cache = new Map<string, string[]>()
    for (const t of def.targets(ctx)) cache.set(`${t.type}:${t.name}`, await dns.read(t.type, t.name))
    changes = def.plan(ctx, (type: RecType, name: string) => cache.get(`${type}:${name}`) ?? [])
    if (!changes.length) return { ok: true, message: 'Nothing to change: the records are already correct.' }
    const { data: score0 } = await supabaseAdmin.from('email_dns_checks').select('score').eq('domain_id', d.id).order('checked_at', { ascending: false }).limit(1).maybeSingle()
    for (const c of changes) await dns.write(c.type, c.name, c.after)
    let verified = true
    for (const c of changes) { const now = await dns.read(c.type, c.name); if (!same(now, c.after)) verified = false }
    const after = await rescoreAfter(d, changes)
    const id = await log('dns_fix_applied', d, actor, { changes: changes.map(c => ({ type: c.type, name: c.name, values: c.before })) }, { fix: key, host, mode, verified, changes, score_before: score0?.score ?? null, score_after: after }, def.label)
    if (key === 'dkim_m365' && verified) await dkimTaskFor(d.id).catch(() => {})
    return { ok: true, fixId: id, verified, message: verified ? `Done: ${def.label}. The records read back correctly${after !== null ? `; DNS score is now ${after}/40` : ''}.` : 'Written, but the read-back did not match. Check the records at the DNS host.', humanAfter: def.humanAfter }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Failed'
    await log('dns_fix_failed', d, actor, null, { fix: key, host, mode, changes }, msg)
    return { ok: false, message: msg }
  }
}

/** Puts the records back as they were before a logged fix. */
export async function rollbackFix(auditId: number, actor: string): Promise<ApplyResult> {
  const { data: row } = await supabaseAdmin.from('email_audit').select('*').eq('id', auditId).eq('action', 'dns_fix_applied').maybeSingle()
  if (!row) return { ok: false, message: 'That change was not found.' }
  const { data: gone } = await supabaseAdmin.from('email_audit').select('id').eq('action', 'dns_fix_rolled_back').eq('entity_id', row.entity_id).eq('reason', String(auditId)).maybeSingle()
  if (gone) return { ok: false, message: 'Already rolled back.' }
  const { data: d } = await supabaseAdmin.from('email_domains').select('id, domain, kind, tenant_id').eq('id', row.entity_id).maybeSingle()
  if (!d) return { ok: false, message: 'Domain not found.' }
  try {
    const dns = await dnsFor(d.domain, row.after.host as Host)
    for (const c of row.before.changes as { type: RecType; name: string; values: string[] }[]) await dns.write(c.type, c.name, c.values)
    await log('dns_fix_rolled_back', d, actor, row.after, row.before, String(auditId))
    await rescoreAfter(d, (row.before.changes as { type: RecType; name: string; values: string[] }[]).map(c => ({ type: c.type, name: c.name, before: [], after: c.values })))
    return { ok: true, message: 'Rolled back: the records are as they were before.' }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : 'Rollback failed' } }
}

/** Every proposal for every sending domain, from the latest check, with where its DNS lives and whether EventPilot can apply it. */
export async function listProposals() {
  const { data: doms } = await supabaseAdmin.from('email_domains').select('id, domain, kind, tenant_id').eq('tracking', 'sending').neq('lifecycle', 'retired').order('domain')
  const { data: checks } = await supabaseAdmin.from('email_dns_checks').select('domain_id, raw, score, checked_at').order('checked_at', { ascending: false }).limit(400)
  const latest = new Map<string, { raw: { spf?: string[]; dmarc?: string[]; dkim?: Record<string, string[]> }; score: number }>()
  for (const c of checks ?? []) if (!latest.has(c.domain_id)) latest.set(c.domain_id, c)
  const { data: recentApplied } = await supabaseAdmin.from('email_audit').select('id, entity_id, after').eq('action', 'dns_fix_applied').gte('created_at', new Date(Date.now() - 7_200_000).toISOString())
  const { data: undone } = await supabaseAdmin.from('email_audit').select('reason').eq('action', 'dns_fix_rolled_back').gte('created_at', new Date(Date.now() - 7_200_000).toISOString())
  const undoneIds = new Set((undone ?? []).map(u => u.reason)), justDone = new Set((recentApplied ?? []).filter(a => !undoneIds.has(String(a.id))).map(a => `${a.entity_id}:${(a.after as { fix?: string }).fix}`))
  const out: { domain_id: string; domain: string; kind: string; host: Host; ready: boolean; score: number | null; proposals: Proposal[] }[] = []
  const readyCache = new Map<Host, boolean>()
  for (const d of doms ?? []) {
    const c = latest.get(d.id); if (!c) continue
    const proposals = proposeFixes(await ctxFor(d), c.raw).filter(p => !justDone.has(`${d.id}:${p.key}`))
    if (!proposals.length) continue
    const host = await detectHost(d.domain)
    if (!readyCache.has(host)) readyCache.set(host, await hostReady(host))
    out.push({ domain_id: d.id, domain: d.domain, kind: d.kind, host, ready: readyCache.get(host)!, score: c.score, proposals })
  }
  return out
}
export async function recentFixes(limit = 40) {
  const { data } = await supabaseAdmin.from('email_audit').select('id, actor_name, action, entity_id, before, after, reason, created_at').in('action', ['dns_fix_applied', 'dns_fix_failed', 'dns_fix_rolled_back']).order('created_at', { ascending: false }).limit(limit)
  const ids = [...new Set((data ?? []).map(r => r.entity_id))]
  const { data: doms } = ids.length ? await supabaseAdmin.from('email_domains').select('id, domain').in('id', ids) : { data: [] }
  const name = new Map((doms ?? []).map(x => [x.id, x.domain]))
  const rolled = new Set((data ?? []).filter(r => r.action === 'dns_fix_rolled_back').map(r => r.reason))
  return (data ?? []).map(r => ({ ...r, domain: name.get(r.entity_id) ?? '?', rolled_back: rolled.has(String(r.id)) }))
}

/** Safety net, run daily: a fix applied in the last 3 days whose domain now scores LOWER than before it, once public DNS has had time to settle (2 hours), is flagged to the admins with the one-click undo. Alerts once per fix.
 *  A domain with an unresolved drop is skipped by automatic fixing until someone undoes the fix or it is dismissed by being fixed again. */
export async function reviewRecentFixes(): Promise<{ flagged: number }> {
  const now = Date.now(), since = new Date(now - 3 * 86_400_000).toISOString(), settled = new Date(now - 2 * 3_600_000).toISOString()
  const { data: applied } = await supabaseAdmin.from('email_audit').select('id, entity_id, reason, after, created_at').eq('action', 'dns_fix_applied').gte('created_at', since).lte('created_at', settled)
  if (!applied?.length) return { flagged: 0 }
  const { data: marks } = await supabaseAdmin.from('email_audit').select('action, reason').in('action', ['dns_fix_regression_alerted', 'dns_fix_rolled_back']).gte('created_at', since)
  const skip = new Set((marks ?? []).map(m => m.reason))
  const lines: string[] = []
  for (const a of applied) {
    if (skip.has(String(a.id))) continue
    const before = (a.after as { score_before?: number | null }).score_before; if (typeof before !== 'number') continue
    const { data: latest } = await supabaseAdmin.from('email_dns_checks').select('score, checked_at').eq('domain_id', a.entity_id).order('checked_at', { ascending: false }).limit(1).maybeSingle()
    if (!latest || latest.checked_at < settled || latest.score >= before) continue
    const { data: dom } = await supabaseAdmin.from('email_domains').select('domain').eq('id', a.entity_id).maybeSingle()
    lines.push(`<b>${dom?.domain ?? a.entity_id}</b>: after "${a.reason}" the DNS score fell from ${before} to ${latest.score}/40.`)
    await supabaseAdmin.from('email_audit').insert({ actor_id: null, actor_name: 'EventPilot (automatic)', action: 'dns_fix_regression_alerted', entity: 'domain', entity_id: a.entity_id, reason: String(a.id), after: { before, now: latest.score } })
  }
  if (lines.length) await sendAlert('email_sender_critical', { subject: `Email senders: a DNS fix may have made things worse (${lines.length})`, html: `<p>${lines.join('</p><p>')}</p><p><b>What to do:</b> open DNS fixes, check the change in the log, and click <b>Undo</b> if it was wrong. Automatic fixing skips these domains until then.</p><p><a href="${BASE}/dns-fixes">Open DNS fixes</a></p>`, bellTitle: 'A DNS fix may have lowered a score', bellBody: lines.length + ' domain(s) scored lower after a fix', link: '/admin/marketing/email-senders/dns-fixes' })
  return { flagged: lines.length }
}

/** Daily: if automatic fixing is on, apply the allowlisted fixes (max MAX_AUTO), then tell the admins what was done and what still needs a person. */
export async function runAutofix(): Promise<{ enabled: boolean; fixed: number; failed: number }> {
  if (!(await autofixEnabled())) return { enabled: false, fixed: 0, failed: 0 }
  const since = new Date(Date.now() - 86_400_000).toISOString()
  const { data: recent } = await supabaseAdmin.from('email_audit').select('entity_id').in('action', ['dns_fix_applied', 'dns_fix_failed']).gte('created_at', since)
  const { data: bad } = await supabaseAdmin.from('email_audit').select('entity_id, reason').eq('action', 'dns_fix_regression_alerted').gte('created_at', new Date(Date.now() - 14 * 86_400_000).toISOString())
  const { data: undone } = await supabaseAdmin.from('email_audit').select('reason').eq('action', 'dns_fix_rolled_back').gte('created_at', new Date(Date.now() - 14 * 86_400_000).toISOString())
  const undoneIds = new Set((undone ?? []).map(u => u.reason))
  const busy = new Set([...(recent ?? []).map(r => r.entity_id), ...(bad ?? []).filter(b => !undoneIds.has(b.reason)).map(b => b.entity_id)])
  const done: string[] = [], failed: string[] = [], human: string[] = []
  let n = 0
  for (const dom of await listProposals()) {
    if (dom.kind !== 'outreach' || !dom.ready || busy.has(dom.domain_id)) continue
    for (const p of dom.proposals.filter(x => x.autoAllowed)) {
      if (n >= MAX_AUTO) break
      n++
      const r = await applyFix(dom.domain_id, p.key, null, 'auto')
      if (r.ok && r.fixId) { done.push(`<b>${dom.domain}</b>: ${p.label}. ${p.changes.map(describeChange).join('; ')}.`); if (p.humanAfter) human.push(`<b>${dom.domain}</b>: ${p.humanAfter}`) }
      else if (!r.ok) failed.push(`<b>${dom.domain}</b>: ${p.label} failed: ${r.message}`)
    }
  }
  if (done.length || failed.length) {
    const html = `${done.length ? `<p>EventPilot fixed ${done.length} DNS problem${done.length > 1 ? 's' : ''} by itself:</p><ul>${done.map(x => `<li>${x}</li>`).join('')}</ul><p>Each change is logged and can be undone in one click.</p>` : ''}${human.length ? `<p><b>Needs a person:</b></p><ul>${human.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}${failed.length ? `<p><b>Could not fix (needs a person):</b></p><ul>${failed.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}<p><a href="${BASE}/dns-fixes">Open DNS fixes</a></p>`
    await sendAlert(failed.length ? 'email_sender_critical' : 'email_sender_digest', { subject: `Email senders: ${done.length} DNS fix${done.length === 1 ? '' : 'es'} applied automatically${failed.length ? `, ${failed.length} need you` : ''}`, html, bellTitle: 'EventPilot fixed DNS problems', bellBody: `${done.length} fixed, ${failed.length} need a person`, link: '/admin/marketing/email-senders/dns-fixes' })
  }
  return { enabled: true, fixed: done.length, failed: failed.length }
}
