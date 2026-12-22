import { supabaseAdmin } from '@/app/lib/supabase'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { notifyStaff } from '@/app/lib/notify'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { MODULE_KEY } from './access'
import { shouldOpen, nextCycleMonth, inMonth, monthLabel, dueAt, reminderDue, verdictFor, readyToFinalise, adminAction, type Decision } from './renewal-rules'
import { costLabel } from './types'

/* Monthly domain renewal review. Opens on/after the 15th for the domains expiring NEXT month, emails the reviewers (people chosen by admins in Settings),
   collects keep/discard answers with comments, and sends the combined list to the console admins once everyone has submitted (or after the deadline). */
const LINK = 'https://eventpilot.tresconglobal.com/admin/marketing/email-senders/renewals/review'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
type Dom = { id: string; domain: string; expiry_date: string | null; auto_renew: boolean | null; renewal_cost: number | string | null; renewal_currency: string | null; kind: string; tracking: string }
type Person = { id: string; name: string; email: string | null }

export async function adminPeople(): Promise<Person[]> {
  const { data: ma } = await supabaseAdmin.from('module_access').select('staff_id').eq('module_key', MODULE_KEY).eq('tier', 'admin')
  const ids = (ma ?? []).map(r => r.staff_id as string)
  const { data } = await supabaseAdmin.from('staff_members').select('id, name, email, access_enabled').or(`${ids.length ? `id.in.(${ids.join(',')}),` : ''}email.eq.${SUPER_ADMIN_EMAIL}`)
  return (data ?? []).filter(p => p.access_enabled !== false) as Person[]
}
export async function peopleByIds(ids: string[]): Promise<Person[]> {
  if (!ids.length) return []
  const { data } = await supabaseAdmin.from('staff_members').select('id, name, email, access_enabled').in('id', ids)
  return (data ?? []).filter(p => p.access_enabled !== false) as Person[]
}
async function mail(people: Person[], subject: string, html: string, bellTitle: string, bellBody: string): Promise<boolean> {
  const to = people.filter(p => p.email); if (!to.length) return false
  await notifyStaff(to.map(p => p.id), { type: 'email_sender_renewal', title: bellTitle, body: bellBody, link: '/admin/marketing/email-senders/renewals/review' })
  try { await sendSystemMail({ to: to.map(p => p.email!), subject, html }); return true } catch (e) { console.error('[renewal-review] email failed:', e instanceof Error ? e.message : e); return false }
}
const usageOf = (d: Dom, used: Set<string>) => d.tracking === 'portfolio' ? 'not a sending domain' : d.kind === 'main_event' ? 'event website' : d.kind === 'transactional' ? 'system email' : used.has(d.id) ? 'used by mailboxes/events' : 'NOT USED by any mailbox or event'
const line = (d: Dom, used: Set<string>) => `<b>${esc(d.domain)}</b>, expires ${d.expiry_date}, cost ${costLabel(d) ?? 'not entered'} a year, auto-renew ${d.auto_renew === null ? 'unknown' : d.auto_renew ? 'on' : 'OFF'}, ${usageOf(d, used)}`

async function usedSet(): Promise<Set<string>> {
  const [m, l] = await Promise.all([supabaseAdmin.from('email_mailboxes').select('domain_id'), supabaseAdmin.from('email_sender_links').select('domain_id').eq('status', 'active')])
  return new Set<string>([...(m.data ?? []).map(x => x.domain_id), ...(l.data ?? []).map(x => x.domain_id).filter(Boolean)])
}
const DOMCOLS = 'id, domain, expiry_date, auto_renew, renewal_cost, renewal_currency, kind, tracking'

export async function finalise(cycleId: string, incomplete: boolean): Promise<boolean> {
  const { data: c } = await supabaseAdmin.from('email_renewal_cycles').select('*').eq('id', cycleId).single(); if (!c || c.final_sent_at) return false
  const [{ data: doms }, { data: dec }] = await Promise.all([supabaseAdmin.from('email_domains').select(DOMCOLS).in('id', c.domain_ids), supabaseAdmin.from('email_renewal_decisions').select('*').eq('cycle_id', cycleId)])
  const names = new Map((await peopleByIds([...c.reviewer_ids, ...(dec ?? []).map(d => d.staff_id)])).map(p => [p.id, p.name])); const used = await usedSet()
  const items = (doms ?? []).sort((a, b) => (a.expiry_date ?? '').localeCompare(b.expiry_date ?? '')).map(d => {
    const mine = (dec ?? []).filter(x => x.domain_id === d.id) as (Decision & { domain_id: string })[]
    const v = verdictFor(mine, c.reviewer_ids)
    const answers = mine.map(x => `${esc(names.get(x.staff_id) ?? 'Someone')}: <b>${x.decision === 'keep' ? 'KEEP' : 'DISCARD'}</b>${x.comment ? ` (“${esc(x.comment)}”)` : ''}`).join('<br>')
    return `<li style="margin-bottom:10px">${line(d as Dom, used)}<br>Team answer: <b>${v.verdict.toUpperCase()}</b>${answers ? `<br>${answers}` : ''}<br><i>What to do: ${esc(adminAction(v.verdict, d.auto_renew))}</i></li>`
  })
  const html = `<p>The renewal review for domains expiring in <b>${monthLabel(c.cycle_month)}</b> is ${c.reviewer_ids.length === 0 ? '<b>closed with no reviewers set up</b> (add reviewers in Email Senders > Settings; every domain below defaults to KEEP)' : incomplete ? '<b>closed without every reviewer answering</b> (deadline passed; unanswered domains default to KEEP)' : 'complete: every reviewer has submitted'}.</p><ol>${items.join('')}</ol><p>Please act on each domain at the registrar, then mark it done: <a href="${LINK}">Open the review</a>.</p>`
  const ok = await mail(await adminPeople(), `Domain renewals for ${monthLabel(c.cycle_month)}: decisions ready for you`, html, 'Domain renewal decisions ready', `${items.length} domain(s) expiring in ${monthLabel(c.cycle_month)} need your action.`)
  if (ok) await supabaseAdmin.from('email_renewal_cycles').update({ final_sent_at: new Date().toISOString(), final_incomplete: incomplete }).eq('id', cycleId)
  return ok
}

export async function runRenewalCycle(now = new Date()): Promise<{ opened?: string; reminded: number; finalised: number; note?: string }> {
  const out = { reminded: 0, finalised: 0 } as { opened?: string; reminded: number; finalised: number; note?: string }
  if (shouldOpen(now)) {
    const month = nextCycleMonth(now)
    const { data: ex } = await supabaseAdmin.from('email_renewal_cycles').select('id').eq('cycle_month', month).maybeSingle()
    if (!ex) {
      const { data: all } = await supabaseAdmin.from('email_domains').select(DOMCOLS).neq('lifecycle', 'retired')
      const doms = (all ?? []).filter(d => inMonth(d.expiry_date, month)) as Dom[]
      if (!doms.length) out.note = `No domains expire in ${monthLabel(month)}.`
      else {
        const { data: rv } = await supabaseAdmin.from('email_renewal_reviewers').select('staff_id')
        const reviewers = await peopleByIds((rv ?? []).map(r => r.staff_id))
        const { data: cyc } = await supabaseAdmin.from('email_renewal_cycles').insert({ cycle_month: month, domain_ids: doms.map(d => d.id), reviewer_ids: reviewers.map(r => r.id), opened_at: now.toISOString(), due_at: dueAt(now).toISOString() }).select('id').single()
        if (cyc) {
          out.opened = month; const used = await usedSet()
          if (reviewers.length) {
            const html = `<p>${doms.length} domain${doms.length > 1 ? 's expire' : ' expires'} in <b>${monthLabel(month)}</b>. For each one, please decide <b>keep</b> (renew it) or <b>discard</b> (let it lapse), add a comment if you like, then press Submit. Costs are what GoDaddy charges a year. A domain nobody answers for is renewed by default. Please finish by ${dueAt(now).toISOString().slice(0, 10)}.</p><ol>${doms.map(d => `<li>${line(d, used)}</li>`).join('')}</ol><p><a href="${LINK}">Open the review</a> (sign in to EventPilot). You will see what others have answered.</p>`
            await mail(reviewers, `Domain renewals for ${monthLabel(month)}: please decide keep or discard`, html, 'Domain renewal review', `${doms.length} domain(s) expiring in ${monthLabel(month)} need your decision.`)
          }
        }
      }
    }
  }
  const { data: open } = await supabaseAdmin.from('email_renewal_cycles').select('*').is('final_sent_at', null)
  for (const c of open ?? []) {
    const { data: subs } = await supabaseAdmin.from('email_renewal_submissions').select('staff_id').eq('cycle_id', c.id)
    const r = readyToFinalise(c.reviewer_ids, (subs ?? []).map(s => s.staff_id), new Date(c.due_at), now)
    if (r.ready) { if (await finalise(c.id, r.incomplete || c.reviewer_ids.length === 0)) out.finalised++; continue }
    const due = reminderDue(new Date(c.opened_at), now, c.reminded_3, c.reminded_7)
    if (due) {
      const waiting = await peopleByIds(c.reviewer_ids.filter((id: string) => !(subs ?? []).some(s => s.staff_id === id)))
      if (await mail(waiting, `Reminder: domain renewal review for ${monthLabel(c.cycle_month)}`, `<p>You have not submitted your answers yet. It takes a minute: <a href="${LINK}">open the review</a>. Due ${String(c.due_at).slice(0, 10)}; domains nobody answers for are renewed by default.</p>`, 'Domain renewal review reminder', `Please submit your answers for ${monthLabel(c.cycle_month)}.`)) { await supabaseAdmin.from('email_renewal_cycles').update(due === 3 ? { reminded_3: true } : { reminded_7: true, reminded_3: true }).eq('id', c.id); out.reminded++ }
    }
  }
  return out
}
