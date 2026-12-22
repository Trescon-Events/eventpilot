import { supabaseAdmin } from '@/app/lib/supabase'
import { ROLE_LABEL, type LinkRole } from './types'

/* What each domain is assigned to do, from the sender-to-event assignments people entered (email_sender_links) and its mailboxes. This is the module's own record
   of intent: it does not see live campaigns inside Closely or HubSpot. A domain with nothing assigned here may still be in use somewhere else. */
export type Usage = { mailboxes: number; assignments: { event: string; eventStatus: string; role: string }[] }
export async function domainUsage(): Promise<Map<string, Usage>> {
  const [{ data: boxes }, { data: links }] = await Promise.all([
    supabaseAdmin.from('email_mailboxes').select('id, domain_id'),
    supabaseAdmin.from('email_sender_links').select('event_id, domain_id, mailbox_id, role').eq('status', 'active'),
  ])
  const evIds = [...new Set((links ?? []).map(l => l.event_id))]
  const { data: evs } = evIds.length ? await supabaseAdmin.from('events').select('id, name, status').in('id', evIds) : { data: [] }
  const ev = new Map((evs ?? []).map(e => [e.id, e]))
  const boxDomain = new Map((boxes ?? []).map(b => [b.id, b.domain_id]))
  const out = new Map<string, Usage>(); const get = (id: string) => { let u = out.get(id); if (!u) { u = { mailboxes: 0, assignments: [] }; out.set(id, u) } return u }
  for (const b of boxes ?? []) get(b.domain_id).mailboxes++
  for (const l of links ?? []) {
    const dom = l.domain_id ?? (l.mailbox_id ? boxDomain.get(l.mailbox_id) : null); if (!dom) continue
    const e = ev.get(l.event_id); const u = get(dom)
    const a = { event: e?.name ?? 'an event', eventStatus: e?.status ?? '', role: ROLE_LABEL[l.role as LinkRole] ?? l.role }
    if (!u.assignments.some(x => x.event === a.event && x.role === a.role)) u.assignments.push(a)
  }
  return out
}
export const inActiveUse = (u?: Usage) => !!u && u.assignments.length > 0
/** One line for emails and screens. */
export function usageText(u: Usage | undefined, o: { kind: string; tracking: string }): string {
  if (o.tracking === 'portfolio') return 'not a sending domain (no mailboxes or sender assignments)'
  const base = o.kind === 'main_event' ? 'event website' : o.kind === 'transactional' ? 'system email' : ''
  const parts: string[] = []
  if (u?.mailboxes) parts.push(`${u.mailboxes} mailbox${u.mailboxes > 1 ? 'es' : ''}`)
  if (u?.assignments.length) parts.push('assigned to ' + u.assignments.map(a => `${a.event} for ${a.role}${a.eventStatus ? `, event ${a.eventStatus}` : ''}`).join('; '))
  const s = [base, ...parts].filter(Boolean).join('; ')
  return s || 'NOT used by any mailbox or event assignment'
}
