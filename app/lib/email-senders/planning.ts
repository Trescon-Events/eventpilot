import type { Domain, Mailbox, DnsCheck, BlocklistCheck } from './types'
import { warmupInfo } from './types'

/* Setup checklist (derived from the registry and the latest checks, so it can never go stale) and the capacity maths. */
export type ChecklistItem = { label: string; done: boolean | null; hint?: string }
export function setupChecklist(d: Domain, boxes: Mailbox[], dns?: DnsCheck, bl?: BlocklistCheck): ChecklistItem[] {
  const ms = d.tenant_id !== null
  const items: ChecklistItem[] = [
    { label: 'Registrar and DNS host recorded', done: !!(d.registrar || d.dns_host), hint: 'Fill in where the domain is bought and where its DNS lives.' },
    { label: 'Expiry date recorded', done: !!d.expiry_date, hint: 'Add the renewal date so we can warn before it lapses.' },
    { label: 'Mail server (MX) correct', done: dns ? !!dns.mx_ok : null },
    { label: 'SPF published', done: dns ? !!dns.spf.record : null },
    { label: ms ? 'DKIM keys (selector1 and selector2) published' : 'DKIM key published', done: dns ? (ms ? dns.dkim.selectors.length === 2 : dns.dkim.selectors.length > 0) : null },
    { label: 'DMARC at quarantine or reject', done: dns ? dns.dmarc.policy === 'quarantine' || dns.dmarc.policy === 'reject' : null },
    { label: 'Not on a blocklist', done: bl ? bl.ok : null },
  ]
  if (d.kind === 'outreach') {
    items.push({ label: 'Mailboxes created', done: boxes.length > 0 })
    items.push({ label: 'Warmup started on every mailbox', done: boxes.length > 0 && boxes.every(m => !!m.warmup_started_at) })
    items.push({ label: 'Warmup finished (send-ready)', done: boxes.length > 0 && boxes.every(m => warmupInfo(m).status === 'Ready') })
  }
  return items
}

const DAY = 86_400_000
export type WeekRow = { weekStart: string; commercial: number; delegates: number }
/** Mailboxes that are send-ready by each week start, times the safe daily volume per mailbox. `safePerMailbox` is the number the team trusts for cold outreach (editable on screen). */
export function capacityByWeek(boxes: Mailbox[], safePerMailbox: number, weeks = 10, from = new Date()): WeekRow[] {
  const rows: WeekRow[] = []
  for (let w = 0; w < weeks; w++) {
    const at = new Date(from.getTime() + w * 7 * DAY)
    const ready = (aud: Mailbox['audience']) => boxes.filter(m => m.audience === aud && m.lifecycle !== 'retired' && m.warmup_started_at && new Date(m.warmup_started_at + 'T00:00:00Z').getTime() + m.warmup_days * DAY <= at.getTime())
    const cap = (aud: Mailbox['audience']) => ready(aud).reduce((s, m) => s + Math.min(safePerMailbox, m.daily_limit ?? safePerMailbox), 0)
    rows.push({ weekStart: at.toISOString().slice(0, 10), commercial: cap('commercial'), delegates: cap('delegates') })
  }
  return rows
}
