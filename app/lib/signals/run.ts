import { supabaseAdmin } from '@/app/lib/supabase'
import { scopeOf } from '@/app/lib/website-admin/scope'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { notifyStaff } from '@/app/lib/notify'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { classifyByRules } from './classify'
import { ensureWwwRedirect, ensureCanonicalFix, verifyPendingFixes } from './actions'
import { classifyWithAi } from './ai-classify'
import { ensureTask } from './tasks'
import { readNewMail, type RawMail } from './intake'
import { decide, PLAYBOOK_KINDS } from './playbooks'
import { SECTIONS, type Classified, type SectionKey } from './types'

/* Signals run: read new mail, file each notice, apply its playbook, tell the right person. Called by the cron route (and the "Check now" button).
   Privacy: email text is classified in memory and discarded. Only the type, extracted facts and a one-line summary are stored. */

const BASE = 'https://eventpilot.tresconglobal.com/admin/signals'
const INTERNAL = /@tresconglobal\.com$/i            // internal people write to the group too: never read, never stored
const FIRST_SCAN_DAYS = 14
const AI_CAP_PER_RUN = 25
const REMIND_AFTER_DAYS = 3
const ESCALATE_AFTER_DAYS = 6
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

type Person = { id: string; email: string; name: string }

/** The person accountable for a section: its chosen owner, else Fouzan (Madhu's default while owners are being chosen), else the Super Admin. */
export async function ownerOf(section: SectionKey, which: 'owner' | 'backup' = 'owner'): Promise<Person | null> {
  const { data: s } = await supabaseAdmin.from('signal_sections').select('owner_staff_id, backup_staff_id').eq('key', section).maybeSingle()
  const id = which === 'owner' ? s?.owner_staff_id : s?.backup_staff_id
  if (id) { const { data: p } = await supabaseAdmin.from('staff_members').select('id, email, name, access_enabled').eq('id', id).maybeSingle(); if (p?.email && p.access_enabled !== false) return { id: p.id, email: p.email, name: p.name ?? p.email } }
  if (which === 'backup') return null
  const { data: f } = await supabaseAdmin.from('staff_members').select('id, email, name, access_enabled').ilike('name', '%fouzan%').limit(5)
  const fz = (f ?? []).find(p => p.email && p.access_enabled !== false)
  if (fz) return { id: fz.id, email: fz.email, name: fz.name ?? fz.email }
  const { data: sa } = await supabaseAdmin.from('staff_members').select('id, email, name').eq('email', SUPER_ADMIN_EMAIL).maybeSingle()
  return sa ? { id: sa.id, email: sa.email, name: sa.name ?? sa.email } : null
}

async function registeredDomains(): Promise<{ domains: Set<string>; byDomain: Map<string, string>; property: Map<string, string> }> {
  const { data } = await supabaseAdmin.from('event_sites').select('id, event_id, live_url, registrable_domain')
  const domains = new Set<string>(); const byDomain = new Map<string, string>(), onDomain = new Map<string, { id: string; root: boolean }[]>()
  const { data: managed } = await supabaseAdmin.from('signal_managed_domains').select('domain')
  for (const m of managed ?? []) domains.add((m.domain as string).toLowerCase())
  for (const r of data ?? []) {
    const ds = [r.registrable_domain as string | null, /^https?:\/\/(?:www\.)?([^/]+)/i.exec(r.live_url ?? '')?.[1] ?? null].filter(Boolean).map(d => d!.toLowerCase())
    for (const d of ds) { domains.add(d); if (r.event_id) onDomain.set(d, [...(onDomain.get(d) ?? []), { id: r.event_id as string, root: scopeOf(r.live_url as string | null)?.base === '/' }]) }
  }
  // Several editions can share one domain (worldaishow.com/philippines/ ...). An email names only the domain, so it is linked to the website at the root, or to no event when there is none.
  for (const [d, all] of onDomain) { const ids = new Set(all.map(x => x.id)), hit = ids.size === 1 ? all[0] : all.find(x => x.root); if (hit) byDomain.set(d, hit.id) }
  // Google names a property either https://site.com/ or sc-domain:site.com: only the saved one opens.
  const property = new Map<string, string>()
  const { data: conns } = await supabaseAdmin.from('site_connections').select('site_id, property_ref').eq('provider', 'search_console').not('property_ref', 'is', null)
  for (const c of conns ?? []) {
    const d = /^(?:sc-domain:|https?:\/\/(?:www\.)?)([^/]+)/i.exec(c.property_ref as string)?.[1]?.toLowerCase()
    if (d && !property.has(d)) property.set(d, c.property_ref as string)
  }
  return { domains, byDomain, property }
}

async function playbookFlags(): Promise<(kind: string) => boolean> {
  const { data } = await supabaseAdmin.from('signal_playbook_flags').select('kind, enabled')
  const m = new Map((data ?? []).map(r => [r.kind as string, r.enabled as boolean]))
  return kind => m.get(kind) ?? PLAYBOOK_KINDS.find(p => p.kind === kind)?.default ?? true
}

async function audit(itemId: string, action: string, ok: boolean, detail: string) { await supabaseAdmin.from('signal_actions').insert({ item_id: itemId, action, ok, detail: detail.slice(0, 500) }) }

export type RunResult = { mailbox: string; read: number; filed: number; needs_human: number; done_auto: number; ai_used: number; skipped: number; reminded: number; escalated: number; error: string | null }

async function fileOne(mailbox: string, m: RawMail, ctx: { reg: Awaited<ReturnType<typeof registeredDomains>>; enabled: (k: string) => boolean; aiLeft: { n: number } }): Promise<'filed' | 'skipped' | 'duplicate' | 'deferred'> {
  if (INTERNAL.test(m.from)) return 'skipped'
  const input = { subject: m.subject, from: m.from, text: m.text }
  let c: Classified | null = classifyByRules(input)
  let usedAi = false
  if (!c && ctx.aiLeft.n <= 0) return 'deferred'      // out of AI budget for this run: stop here and pick this email up next run
  if (!c) { ctx.aiLeft.n--; usedAi = true; c = await classifyWithAi(input).catch(() => null) }
  if (!c) return 'skipped'
  const d = await decide(c, { registered: ctx.reg.domains, property: d => ctx.reg.property.get(d) ?? null, enabled: ctx.enabled, actions: { wwwRedirect: ensureWwwRedirect, canonicalFix: ensureCanonicalFix } })
  const assignee = d.status === 'needs_human' ? await ownerOf(c.section) : null
  const { data: row, error } = await supabaseAdmin.from('signal_items').insert({
    message_id: m.id, mailbox, section: c.section, source: c.source, kind: c.kind, level: d.level, status: d.status, title: c.title, summary: c.summary,
    facts: { ...c.facts, ...(usedAi ? { classified_by: 'ai' } : {}), ...(d.recheck ? { recheck_fixed: d.recheck.fixed } : {}) }, site_domain: c.site_domain, event_id: c.site_domain ? ctx.reg.byDomain.get(c.site_domain) ?? null : null,
    links: d.links, steps: d.steps, handled: d.handled.map(h => ({ ...h, at: new Date().toISOString() })), assignee_staff_id: assignee?.id ?? null, deadline: c.deadline, received_at: m.receivedAt,
  }).select('id').single()
  if (error) return error.code === '23505' ? 'duplicate' : 'skipped'
  for (const h of d.handled) { await audit(row.id, h.action, h.ok, h.detail); const cid = (h as { changeId?: string }).changeId; if (cid) await supabaseAdmin.from('signal_changes').update({ item_id: row.id }).eq('id', cid) }
  return 'filed'
}

/** One email per person per run listing what the system handled by itself (levels 1 and 2), and one alert per needs-human item. */
async function notifyNew(sinceIso: string): Promise<void> {
  const { data: fresh } = await supabaseAdmin.from('signal_items').select('*').gte('created_at', sinceIso)
  const items = fresh ?? []
  for (const it of items.filter(i => i.status === 'needs_human' && !i.alerted_at)) {
    const to = it.assignee_staff_id ? (await supabaseAdmin.from('staff_members').select('id, email, name').eq('id', it.assignee_staff_id).maybeSingle()).data : null
    if (!to?.email) continue
    const steps = (it.steps as { title: string; detail: string; link?: string }[]).map(s => `<li><b>${esc(s.title)}</b><br>${esc(s.detail)}${s.link ? ` <a href="${esc(s.link)}">Open</a>` : ''}</li>`).join('')
    const links = (it.links as { label: string; url: string }[]).map(l => `<a href="${esc(l.url)}">${esc(l.label)}</a>`).join(' · ')
    const handled = (it.handled as { detail: string }[]).map(h => esc(h.detail)).join(' ')
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5"><p>Hi ${esc((to.name ?? '').split(' ')[0] || 'there')}, this one needs a person, and you are the owner for <b>${esc(SECTIONS.find(s => s.key === it.section)?.label ?? it.section)}</b>.</p><h3 style="margin:8px 0">${esc(it.title)}</h3><p>${esc(it.summary ?? '')}</p>${handled ? `<p><i>What EventPilot already checked: ${handled}</i></p>` : ''}${it.deadline ? `<p><b>Deadline: ${esc(it.deadline)}</b></p>` : ''}<p><b>What to do</b></p><ol>${steps}</ol><p>${links}</p><p><a href="${BASE}/${it.section}">Open it in EventPilot</a> to acknowledge or resolve it. If nobody acknowledges it in ${REMIND_AFTER_DAYS} days your backup is reminded.</p></div>`
    try { await sendSystemMail({ to: to.email, subject: `Action needed: ${it.title}`.slice(0, 150), html }); await supabaseAdmin.from('signal_items').update({ alerted_at: new Date().toISOString() }).eq('id', it.id); await audit(it.id, 'alert_sent', true, `Emailed ${to.email}`) }
    catch (e) { await audit(it.id, 'alert_sent', false, e instanceof Error ? e.message : 'failed') }
    await ensureTask(it as Parameters<typeof ensureTask>[0]).catch(() => false)
    await notifyStaff([to.id], { type: 'signal_needs_human', title: 'Signals: action needed', body: it.title, link: `/admin/signals/${it.section}` })
  }
  const autos = items.filter(i => i.status === 'done_auto' && i.level >= 1)
  const bySection = new Map<string, typeof autos>()
  for (const a of autos) bySection.set(a.section, [...(bySection.get(a.section) ?? []), a])
  for (const [section, list] of bySection) {
    const to = await ownerOf(section as SectionKey); if (!to) continue
    const li = list.map(a => `<li><b>${esc(a.title)}</b><br>${(a.handled as { detail: string }[]).map(h => esc(h.detail)).join(' ')}</li>`).join('')
    try { await sendSystemMail({ to: to.email, subject: `Signals: handled automatically (${list.length})`, html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5"><p>Nothing for you to do. EventPilot dealt with these on its own:</p><ul>${li}</ul><p><a href="${BASE}/${section}">See the log</a></p></div>` }) } catch (e) { console.error('[signals] notice failed', e instanceof Error ? e.message : e) }
  }
}

/** Needs-human items nobody has acknowledged: remind the backup, then the Super Admin. */
export async function remindAndEscalate(now = new Date()): Promise<{ reminded: number; escalated: number }> {
  let reminded = 0, escalated = 0
  const { data } = await supabaseAdmin.from('signal_items').select('*').eq('status', 'needs_human').not('alerted_at', 'is', null)
  for (const it of data ?? []) {
    const age = (now.getTime() - new Date(it.alerted_at).getTime()) / 86_400_000
    const mail = async (to: string, who: string) => sendSystemMail({ to, subject: `Still open (${who}): ${it.title}`.slice(0, 150), html: `<p>This signal has not been acknowledged for ${Math.floor(age)} days.</p><p><b>${esc(it.title)}</b></p><p>${esc(it.summary ?? '')}</p><p><a href="${BASE}/${it.section}">Open it in EventPilot</a></p>` })
    try {
      if (age >= ESCALATE_AFTER_DAYS && !it.escalated_at) { await mail(SUPER_ADMIN_EMAIL, 'escalated'); await supabaseAdmin.from('signal_items').update({ escalated_at: now.toISOString() }).eq('id', it.id); await audit(it.id, 'escalated', true, 'Emailed the Super Admin'); escalated++ }
      else if (age >= REMIND_AFTER_DAYS && !it.reminded_at) { const b = await ownerOf(it.section, 'backup'); if (b) { await mail(b.email, 'reminder'); await supabaseAdmin.from('signal_items').update({ reminded_at: now.toISOString() }).eq('id', it.id); await audit(it.id, 'reminded', true, `Emailed backup ${b.email}`); reminded++ } }
    } catch (e) { await audit(it.id, 'reminder', false, e instanceof Error ? e.message : 'failed') }
  }
  return { reminded, escalated }
}

/** An automatic fix was reverted because it did not work live: the signal goes back to its owner as a normal needs-human item, with an email. */
async function backToPerson(itemId: string): Promise<void> {
  const { data: it } = await supabaseAdmin.from('signal_items').select('id, section, title').eq('id', itemId).maybeSingle(); if (!it) return
  const to = await ownerOf(it.section as SectionKey)
  const steps = [{ title: 'Add the canonical tag by hand', detail: 'The automatic fix was reverted because the live page did not show the right tag in time. In the site repo, put <link rel="canonical" href="https://YOUR-DOMAIN/"> in the shared head.' }, { title: 'Mark this signal resolved', detail: 'Once the live page shows it.' }]
  await supabaseAdmin.from('signal_items').update({ status: 'needs_human', level: 3, steps, assignee_staff_id: to?.id ?? null, alerted_at: new Date().toISOString() }).eq('id', itemId)
  await audit(itemId, 'auto_revert', true, 'The automatic canonical fix did not work live and was reverted; sent back to a person.')
  if (to?.email) await sendSystemMail({ to: to.email, subject: `Action needed: ${it.title}`.slice(0, 150), html: `<div style="font-family:Arial,sans-serif;font-size:14px"><p>An automatic fix was <b>reverted</b> because the live page did not show it. This one needs a person now.</p><p><a href="${BASE}/${it.section}">Open it in Signals</a></p></div>` }).catch(() => undefined)
}

export async function runSignals(opts: { budgetMs?: number; sinceDays?: number } = {}): Promise<RunResult[]> {
  const t0 = Date.now(); const budget = opts.budgetMs ?? 45_000
  const vf = await verifyPendingFixes().catch(() => null)      // fixes made earlier: confirm them live, or revert
  for (const id of vf?.revertedItems ?? []) await backToPerson(id)
  const { data: states } = await supabaseAdmin.from('signal_mailbox_state').select('*')
  if (!states?.length) return [] // no mailbox chosen yet in Signals → Settings
  const boxes = states
  const reg = await registeredDomains(); const enabled = await playbookFlags(); const aiLeft = { n: AI_CAP_PER_RUN }
  const out: RunResult[] = []; const startedIso = new Date().toISOString()
  for (const b of boxes) {
    const r: RunResult = { mailbox: b.mailbox, read: 0, filed: 0, needs_human: 0, done_auto: 0, ai_used: 0, skipped: 0, reminded: 0, escalated: 0, error: null }
    if (Date.now() - t0 > budget) { out.push(r); continue }
    try {
      const since = b.last_received_at ? new Date(new Date(b.last_received_at).getTime() - 3_600_000) : new Date(Date.now() - (opts.sinceDays ?? FIRST_SCAN_DAYS) * 86_400_000)
      const mails = await readNewMail(b.mailbox, since)
      r.read = mails.length
      const aiBefore = aiLeft.n
      const { data: have } = mails.length ? await supabaseAdmin.from('signal_items').select('message_id').in('message_id', mails.map(m => m.id)) : { data: [] }
      const seen = new Set((have ?? []).map(h => h.message_id as string))
      let lastDone: string | null = b.last_received_at ?? null
      for (const m of mails) { if (seen.has(m.id)) { lastDone = m.receivedAt; continue } const res = await fileOne(b.mailbox, m, { reg, enabled, aiLeft }); if (res === 'deferred') break; if (res === 'filed') r.filed++; else if (res === 'skipped') r.skipped++; lastDone = m.receivedAt }
      r.ai_used = aiBefore - aiLeft.n
      const newest = lastDone
      await supabaseAdmin.from('signal_mailbox_state').upsert({ mailbox: b.mailbox, last_received_at: newest, last_scan_at: new Date().toISOString(), last_error: null, messages_seen: (b.messages_seen ?? 0) + mails.length })
    } catch (e) {
      r.error = e instanceof Error ? e.message : String(e)
      await supabaseAdmin.from('signal_mailbox_state').upsert({ mailbox: b.mailbox, last_scan_at: new Date().toISOString(), last_error: r.error.slice(0, 300) })
    }
    out.push(r)
  }
  await notifyNew(startedIso)
  const rem = await remindAndEscalate()
  for (const r of out) { r.reminded = rem.reminded; r.escalated = rem.escalated }
  const { data: counts } = await supabaseAdmin.from('signal_items').select('status').gte('created_at', startedIso)
  for (const r of out) { r.needs_human = (counts ?? []).filter(c => c.status === 'needs_human').length; r.done_auto = (counts ?? []).filter(c => c.status === 'done_auto').length }
  return out
}
