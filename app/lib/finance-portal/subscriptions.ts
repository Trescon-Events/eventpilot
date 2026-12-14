/*
  The subscription register and its renewals (PRD 3.5).
  · Finance admins keep the register. Only the LAST 4 digits of a card are ever stored.
  · 14 days before a monthly/yearly renewal, the portal raises a renewal request (kind 'subscription_renewal') in the owner's name and sends
    it through the normal chain (approver from the rules, finance check, Board). Usage-credit subscriptions are never raised automatically:
    top-ups are normal requests (kind 'top_up') linked to the subscription.
  · When a renewal is paid, the next renewal date moves forward by one billing cycle.
  · A rejected renewal means "cancel it before it renews": the owner and finance are told.
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { notifyStaff } from '@/app/lib/notify'
import { logAudit } from './audit'
import { isUuid, type FpContext } from './access'
import { loadRequest, type RequestRow } from './requests'
import { submitRequest } from './workflow'
import { roleHolders, emailsOf, sendFinanceMail, reqLink } from './notifications'

export const CYCLES = ['monthly', 'yearly', 'usage'] as const
export const CYCLE_LABEL: Record<string, string> = { monthly: 'Monthly', yearly: 'Yearly', usage: 'Usage credits' }
const COST_KINDS = ['event', 'office', 'corporate'] as const
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))

export interface SubInput {
  tool_name: string; owner_staff_id: string | null; purpose: string | null; billing_cycle: (typeof CYCLES)[number]; next_renewal_date: string | null
  amount: number; currency: string; card_last4: string | null; cost_kind: (typeof COST_KINDS)[number]; event_id: string | null; office_code: string | null; expense_type_id: string | null
}

/** Plain checks of the register form. */
export function parseSubInput(b: Record<string, unknown> | null): { error: string } | { value: SubInput } {
  if (!b) return { error: 'Missing details' }
  const tool = typeof b.tool_name === 'string' ? b.tool_name.trim().slice(0, 120) : ''
  if (tool.length < 2) return { error: 'Enter the name of the tool' }
  const cycle = b.billing_cycle
  if (!(CYCLES as readonly string[]).includes(cycle as string)) return { error: 'Choose monthly, yearly or usage credits' }
  const amount = Number(b.amount)
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e10) return { error: 'Amount must be zero or more' }
  const currency = typeof b.currency === 'string' ? b.currency.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(currency)) return { error: 'Currency must be a 3-letter code such as USD, AED, INR' }
  const date = b.next_renewal_date === '' || b.next_renewal_date == null ? null : b.next_renewal_date
  if (date !== null && !isDate(date)) return { error: 'Choose the next renewal date' }
  if (cycle !== 'usage' && date === null) return { error: 'Choose the next renewal date' }
  let card: string | null = null
  if (b.card_last4 !== undefined && b.card_last4 !== null && String(b.card_last4).trim() !== '') {
    card = String(b.card_last4).replace(/[\s-]/g, '')
    if (!/^\d{4}$/.test(card)) return { error: 'Enter only the LAST 4 digits of the card — never the full number' }
  }
  const ck = (COST_KINDS as readonly string[]).includes(b.cost_kind as string) ? (b.cost_kind as SubInput['cost_kind']) : 'corporate'
  if (ck === 'event' && !isUuid(b.event_id)) return { error: 'Choose the event' }
  if (ck === 'office' && !(typeof b.office_code === 'string' && b.office_code)) return { error: 'Choose the office' }
  return { value: {
    tool_name: tool, owner_staff_id: isUuid(b.owner_staff_id) ? b.owner_staff_id : null, purpose: typeof b.purpose === 'string' ? b.purpose.trim().slice(0, 300) || null : null,
    billing_cycle: cycle as SubInput['billing_cycle'], next_renewal_date: date as string | null, amount: Math.round(amount * 100) / 100, currency, card_last4: card,
    cost_kind: ck, event_id: ck === 'event' ? (b.event_id as string) : null, office_code: ck === 'office' ? (b.office_code as string) : null,
    expense_type_id: isUuid(b.expense_type_id) ? b.expense_type_id : null,
  } }
}

/** Database-backed checks for the register form. */
export async function checkSubRefs(v: SubInput): Promise<string | null> {
  if (v.owner_staff_id) { const { data } = await supabaseAdmin.from('staff_members').select('id').eq('id', v.owner_staff_id).eq('is_active', true).eq('account_type', 'internal').maybeSingle(); if (!data) return 'The owner must be active staff' }
  if (v.expense_type_id) { const { data } = await supabaseAdmin.from('fp_expense_types').select('id, active').eq('id', v.expense_type_id).maybeSingle(); if (!data || !data.active) return 'That expense type is not available' }
  if (v.event_id) { const { data } = await supabaseAdmin.from('events').select('id').eq('id', v.event_id).maybeSingle(); if (!data) return 'Unknown event' }
  if (v.office_code) { const { data } = await supabaseAdmin.from('fp_offices').select('code').eq('code', v.office_code).eq('active', true).maybeSingle(); if (!data) return 'Unknown office' }
  return null
}

/** The "Software and subscriptions" expense type (the default for subscriptions). */
export async function softwareTypeId(): Promise<string | null> {
  const { data } = await supabaseAdmin.from('fp_expense_types').select('id').eq('name', 'Software and subscriptions').eq('active', true).limit(1)
  return data?.[0]?.id ?? null
}

/** Add one billing cycle to a date, keeping the day of the month where possible (31 Jan + 1 month = 28/29 Feb). */
export function addCycle(date: string, cycle: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const months = cycle === 'yearly' ? 12 : 1
  const total = (m - 1) + months, ny = y + Math.floor(total / 12), nm = total % 12
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

interface SubRow { id: string; tool_name: string; owner_staff_id: string | null; purpose: string | null; billing_cycle: string; next_renewal_date: string | null; amount: number | string; currency: string
  cost_kind: string; event_id: string | null; office_code: string | null; expense_type_id: string | null; status: string; created_by: string | null }

/* ── Automatic renewal requests ─────────────────────────────────────────────────────────────── */
/** Raise (and send) a renewal request for every active monthly/yearly subscription renewing within 14 days that has none yet for that date. */
export async function raiseDueRenewals(today: string): Promise<{ raised: string[]; skipped: string[] }> {
  const raised: string[] = [], skipped: string[] = []
  const { data: subs } = await supabaseAdmin.from('fp_subscriptions').select('*').eq('status', 'active').in('billing_cycle', ['monthly', 'yearly'])
    .lte('next_renewal_date', addDays(today, 14)).gte('next_renewal_date', addDays(today, -7))
  const dflt = await softwareTypeId()
  for (const s of (subs ?? []) as SubRow[]) {
    try {
      const date = s.next_renewal_date!
      const { data: have } = await supabaseAdmin.from('fp_requests').select('id').eq('subscription_id', s.id).eq('kind', 'subscription_renewal').eq('due_date', date).limit(1)
      if (have?.length) continue
      const ownerId = s.owner_staff_id ?? s.created_by
      const owner = ownerId ? (await emailsOf([ownerId])).get(ownerId) : null
      const typeId = s.expense_type_id ?? dflt
      if (!ownerId || !owner || !typeId) {
        skipped.push(`${s.tool_name}: ${!owner ? 'no active owner' : 'no expense type'}`)
        await notifyStaff(await roleHolders(['finance_admin']), { type: 'finance', title: `Renewal for ${s.tool_name} could not be raised`, body: !owner ? 'The subscription has no active owner. Set one in the register.' : 'No expense type is set.', link: '/finance/subscriptions' })
        continue
      }
      let financeOffice: string | null = s.office_code
      if (!financeOffice) {
        const { data: st } = await supabaseAdmin.from('staff_members').select('office_id').eq('id', ownerId).maybeSingle()
        if (st?.office_id) { const { data: o } = await supabaseAdmin.from('fp_offices').select('code').eq('code', st.office_id).maybeSingle(); financeOffice = o?.code ?? null }
      }
      const { data: ins, error } = await supabaseAdmin.from('fp_requests').insert({
        kind: 'subscription_renewal', requested_by: ownerId, cost_kind: s.cost_kind, event_id: s.event_id, office_code: s.office_code, expense_type_id: typeId,
        subscription_id: s.id, description: `Renewal: ${s.tool_name} (${CYCLE_LABEL[s.billing_cycle].toLowerCase()})${s.purpose ? ` — ${s.purpose}` : ''}`.slice(0, 600),
        amount: Number(s.amount) > 0 ? s.amount : 0.01, currency: s.currency, due_date: date, stage: 'planned', payment_kind: 'full', status: 'planned', finance_office: financeOffice,
      }).select('id, number').single()
      if (error) { if (error.code !== '23505') console.error('[finance-portal] renewal insert failed', error.message); continue }
      await logAudit({ actorId: null, action: 'request.create', recordType: 'request', recordId: ins.id, requestId: ins.id, newValues: { kind: 'subscription_renewal', subscription_id: s.id, due_date: date }, note: 'Raised automatically, 14 days before the renewal' })
      const row = await loadRequest(ins.id)
      if (row) {
        const r = await submitRequest({ staffId: ownerId } as FpContext, row as unknown as RequestRow)
        if (!r.ok) skipped.push(`${s.tool_name}: raised but not sent (${r.error})`)
      }
      await notifyStaff([ownerId], { type: 'finance', title: `Renewal request raised for ${s.tool_name}`, body: `Renews on ${date}. It is going through approval so the card is not charged before it is approved.`, link: reqLink(ins.id) })
      raised.push(`${s.tool_name} ${date}`)
    } catch (e) { console.error('[finance-portal] renewal failed for', s.tool_name, e); skipped.push(`${s.tool_name}: error`) }
  }
  return { raised, skipped }
}

/** After a renewal is paid: move the subscription's next renewal date forward one cycle (only if it still points at the date that was just paid). */
export async function advanceAfterPayment(r: Pick<RequestRow, 'id' | 'kind' | 'subscription_id' | 'due_date'>, actorId: string | null): Promise<void> {
  if (r.kind !== 'subscription_renewal' || !r.subscription_id) return
  try {
    const { data: s } = await supabaseAdmin.from('fp_subscriptions').select('id, billing_cycle, next_renewal_date').eq('id', r.subscription_id).maybeSingle()
    if (!s || s.next_renewal_date !== r.due_date || s.billing_cycle === 'usage') return
    const next = addCycle(s.next_renewal_date, s.billing_cycle)
    const { error } = await supabaseAdmin.from('fp_subscriptions').update({ next_renewal_date: next, updated_at: new Date().toISOString() }).eq('id', s.id).eq('next_renewal_date', r.due_date)
    if (error) throw new Error(error.message)
    await logAudit({ actorId, action: 'subscription.renewal_advanced', recordType: 'subscription', recordId: s.id, requestId: r.id, oldValues: { next_renewal_date: s.next_renewal_date }, newValues: { next_renewal_date: next } })
  } catch (e) { console.error('[finance-portal] could not advance the renewal date', e) }
}

/** A renewal was rejected: the owner and finance are told to cancel the subscription before it renews. */
export async function notifyRenewalRejected(r: Pick<RequestRow, 'id' | 'subscription_id' | 'due_date'>): Promise<void> {
  try {
    if (!r.subscription_id) return
    const { data: s } = await supabaseAdmin.from('fp_subscriptions').select('tool_name, owner_staff_id').eq('id', r.subscription_id).maybeSingle()
    if (!s) return
    const people = [...new Set([...(s.owner_staff_id ? [s.owner_staff_id] : []), ...(await roleHolders(['finance_admin']))])]
    const title = `Cancel ${s.tool_name} before ${r.due_date}`
    await notifyStaff(people, { type: 'finance', title, body: 'Its renewal was rejected, which means it should be cancelled before it renews. Mark it cancelled in the register once done.', link: '/finance/subscriptions' })
    const em = await emailsOf(people)
    if (em.size) await sendFinanceMail([...em.values()].map(e => e.email), title, `<div style="font-family:Arial,sans-serif;font-size:14px"><h2 style="font-size:17px">${title.replace(/</g, '&lt;')}</h2><p>The renewal was rejected, so the subscription should be cancelled with the provider before it renews. Once it is cancelled, mark it as cancelled in the Finance Portal register.</p></div>`)
  } catch (e) { console.error('[finance-portal] renewal-rejected notice failed', e) }
}

