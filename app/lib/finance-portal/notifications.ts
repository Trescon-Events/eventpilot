/* eslint-disable no-restricted-syntax -- email HTML: mail apps do not support CSS variables, so colours must be literal */
/*
  Finance Portal notifications (PRD 3.2, 4.7): the in-app bell (existing `notifications` table via notifyStaff) and system emails
  (existing sendSystemMail / Resend). Nothing here may ever break the action that triggered it: every function catches its own errors.

  TEST MODE: if the env var FINANCE_EMAIL_DRY_RUN holds a file path, emails are NOT sent; each one is appended to that file as a line of
  JSON instead. Never set it in production. (Used by the section 8 checks so no real email goes out.)
*/
import { appendFileSync } from 'node:fs'
import { supabaseAdmin } from '@/app/lib/supabase'
import { notifyStaff } from '@/app/lib/notify'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { fmtAmount } from './format'
import type { RequestRow } from './requests'
import { refNo } from './requests'

const APP = process.env.NEXT_PUBLIC_APP_URL ?? 'https://eventpilot.tresconglobal.com'
export const reqLink = (id: string) => `/finance/requests/${id}`
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/* ── People ─────────────────────────────────────────────────────────────────────────────────── */
export async function emailsOf(ids: string[]): Promise<Map<string, { email: string; name: string }>> {
  const u = [...new Set(ids.filter(Boolean))]
  if (!u.length) return new Map()
  const { data } = await supabaseAdmin.from('staff_members').select('id, email, name').in('id', u).eq('is_active', true).eq('account_type', 'internal')
  return new Map((data ?? []).filter(s => s.email).map(s => [s.id, { email: s.email as string, name: s.name as string }]))
}

/** Active people holding a role (optionally limited to those who cover an office). */
export async function roleHolders(roles: string[], office?: string | null): Promise<string[]> {
  const { data } = await supabaseAdmin.from('fp_role_assignments').select('staff_id, role, office_code').eq('active', true).in('role', roles)
  const ids = new Set<string>()
  for (const r of data ?? []) if (r.role !== 'finance_reviewer' || !r.office_code || !office || r.office_code === office) ids.add(r.staff_id)
  return [...ids]
}
export const boardMembers = () => roleHolders(['board_approver'])
/** Who can do the finance check for this office: reviewers of the office and finance admins; Madhu too unless `forEmail` (he is a safety net, not a reviewer). */
export async function financePool(office: string | null, forEmail = false): Promise<string[]> {
  const ids = new Set(await roleHolders(['finance_reviewer', 'finance_admin'], office))
  if (!forEmail) { const { data } = await supabaseAdmin.from('staff_members').select('id').eq('email', 'md@tresconglobal.com').eq('is_active', true); for (const o of data ?? []) ids.add(o.id) }
  return [...ids]
}

/* ── Sending ────────────────────────────────────────────────────────────────────────────────── */
export async function sendFinanceMail(to: string | string[], subject: string, html: string): Promise<boolean> {
  try {
    const file = process.env.FINANCE_EMAIL_DRY_RUN
    if (file) { appendFileSync(file, JSON.stringify({ to, subject, html }) + '\n'); return true }
    await sendSystemMail({ to, subject, html })
    return true
  } catch (e) { console.error('[finance-portal] email failed:', e instanceof Error ? e.message : e); return false }
}

function wrap(title: string, body: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2937;max-width:640px"><h2 style="font-size:17px;margin:0 0 12px">${esc(title)}</h2>${body}<p style="color:#6b7280;font-size:12px;margin-top:20px">Finance Portal · EventPilot</p></div>`
}
const link = (path: string, text: string) => `<a href="${APP}${path}" style="color:#2563eb;font-weight:700">${esc(text)}</a>`

type Item = Pick<RequestRow, 'id' | 'number' | 'description' | 'amount' | 'currency' | 'due_date' | 'urgent'> & { by?: string; waited?: number | null }
export function itemsTable(items: Item[]): string {
  const rows = items.map(i => `<tr><td style="padding:6px 10px;border-bottom:1px solid #e5e7eb">${link(reqLink(i.id), refNo(i.number))}${i.urgent ? ' <b style="color:#dc2626">URGENT</b>' : ''}</td><td style="padding:6px 10px;border-bottom:1px solid #e5e7eb">${esc(i.description.slice(0, 90))}${i.by ? `<br><span style="color:#6b7280;font-size:12px">by ${esc(i.by)}</span>` : ''}</td><td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;white-space:nowrap">${esc(fmtAmount(i.amount, i.currency))}</td><td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;white-space:nowrap">due ${esc(i.due_date)}${i.waited ? `<br><span style="color:#dc2626;font-size:12px">waiting ${i.waited} day(s)</span>` : ''}</td></tr>`).join('')
  return `<table style="border-collapse:collapse;width:100%;font-size:13px">${rows}</table>`
}

/* ── Event notifications (bell + sometimes email) ───────────────────────────────────────────── */
export type FpEvent =
  | 'to_internal' | 'to_finance' | 'to_board' | 'sent_back' | 'ask_info' | 'rejected' | 'board_approved' | 'board_hold' | 'board_reject'
  | 'paid' | 'auto_moved' | 'comment'

const bell = (ids: string[], r: RequestRow, title: string, body: string) =>
  notifyStaff(ids, { type: 'finance', title, body, link: reqLink(r.id) })

/** Tell the right people that something happened to a request. `actorId` is never notified about their own action. */
export async function notifyEvent(event: FpEvent, r: RequestRow, actorId: string | null, comment = ''): Promise<void> {
  try {
    const ref = refNo(r.number), what = `${ref} · ${r.description.slice(0, 60)}`
    const not = (ids: (string | null | undefined)[]) => ids.filter((x): x is string => !!x && x !== actorId)
    const note = comment ? ` “${comment.slice(0, 200)}”` : ''
    const mailRequester = async (subject: string, lead: string) => {
      if (r.requested_by === actorId) return
      const p = (await emailsOf([r.requested_by])).get(r.requested_by)
      if (!p) return
      await sendFinanceMail(p.email, subject, wrap(subject, `<p>${esc(lead)}</p>${comment ? `<p style="background:#f3f4f6;padding:10px;border-radius:6px">${esc(comment)}</p>` : ''}<p>${link(reqLink(r.id), 'Open the request')}</p>`))
    }
    if ((event === 'rejected' || event === 'board_reject') && r.kind === 'subscription_renewal') await (await import('./subscriptions')).notifyRenewalRejected(r)
    switch (event) {
      case 'to_internal': return void await bell(not([r.internal_approver_id]), r, 'A payment request needs your approval', what)
      case 'to_finance': return void await bell(not(await financePool(r.finance_office)), r, 'A payment request is ready for the finance check', what)
      case 'to_board': {
        const board = not(await boardMembers())
        await bell(board, r, r.urgent ? 'URGENT payment request for the Board' : 'A payment request is waiting for the Board', what)
        if (r.urgent) {
          const em = await emailsOf(board)
          if (em.size) await sendFinanceMail([...em.values()].map(e => e.email), `URGENT: ${ref} needs Board approval`, wrap(`Urgent payment request ${ref}`,
            `<p><b>${esc(r.description)}</b></p><p>${esc(fmtAmount(r.amount, r.currency))} · due ${esc(r.due_date)}</p><p>Reason it cannot wait: ${esc(r.urgent_reason ?? '')}</p><p>${link(reqLink(r.id), 'Open the request')}</p>`))
        }
        return
      }
      case 'sent_back': await bell(not([r.requested_by]), r, 'Your payment request was sent back', `${what}.${note}`); return mailRequester(`${ref} was sent back to you`, 'Your payment request was sent back. Please read the comment, fix it and send it again.')
      case 'ask_info':
        await bell(not([r.requested_by]), r, 'The Board has a question about your request', `${what}.${note}`)
        await bell(not(await financePool(r.finance_office)), r, 'The Board asked the requester a question', `${what}.${note}`)           // PRD: copies the finance reviewer
        return mailRequester(`The Board has a question about ${ref}`, 'The Board asked for more information on your payment request.')
      case 'rejected': await bell(not([r.requested_by]), r, 'Your payment request was rejected', `${what}.${note}`); return mailRequester(`${ref} was rejected`, 'Your payment request was rejected.')
      case 'board_approved': return void await bell(not([r.requested_by, ...(await roleHolders(['payer', 'finance_admin']))]), r, 'Board approved a payment request', `${what}. It joins the next Wednesday run.`)
      case 'board_hold': case 'board_reject': {
        const verb = event === 'board_hold' ? 'put on hold' : 'rejected'
        const { data: steps } = await supabaseAdmin.from('fp_approval_steps').select('actor_id').eq('request_id', r.id).in('action', ['approve'])
        const involved = not([r.requested_by, r.internal_approver_id, ...(steps ?? []).map(s => s.actor_id), ...(await roleHolders(['payer', 'finance_admin']))])
        await bell(involved, r, `A payment request was ${verb} by the Board`, `${what}.${note}`)
        return mailRequester(`${ref} was ${verb} by the Board`, `The Board ${verb} your payment request.`)
      }
      case 'paid': await bell(not([r.requested_by]), r, 'Your payment has been made', what); return mailRequester(`${ref} has been paid`, 'Your payment request has been paid. The proof of payment is on the request.')
      case 'auto_moved': return void await bell(not([r.internal_approver_id, r.requested_by, ...(await financePool(r.finance_office))]), r, 'A request moved on without internal approval', `${what}. The approver did not act in 2 working days.`)
      case 'comment': return void await bell(not([r.requested_by, r.internal_approver_id, r.waiting_on_id]), r, 'New message on a payment request', `${what}.${note}`)
    }
  } catch (e) { console.error('[finance-portal] notify failed:', e) }
}
