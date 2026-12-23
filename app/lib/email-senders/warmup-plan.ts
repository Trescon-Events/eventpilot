/* The warm-up volume PLAN per mailbox per day, taken from Mailivery's own schedule (read from one mailbox's dashboard on 23 Dec 2026; all 13 mailboxes share the same
   settings: ramp-up on, Fast, target 40 a day, sending every day including weekends). Past days are what was sent, 24-30 Dec is Mailivery's scheduled ramp, and from
   31 Dec the target of 40 applies. 23 Dec is an estimate (the dashboard was read early that morning). Nothing here talks to Mailivery: if its settings change, edit SCHEDULE. */
export const WARMUP_PLAN = { start: '2026-12-19', target: 40, sendReady: '2027-01-14', checkedOn: '2026-12-23' }
const SCHEDULE: Record<string, number> = {
  '2026-12-19': 4, '2026-12-20': 4, '2026-12-21': 6, '2026-12-22': 7, '2026-12-23': 10,
  '2026-12-24': 14, '2026-12-25': 20, '2026-12-26': 26, '2026-12-27': 28, '2026-12-28': 30, '2026-12-29': 32, '2026-12-30': 35,
}
export type PlanRow = { date: string; weekday: string; perMailbox: number; total: number; phase: 'sent' | 'estimate' | 'scheduled' | 'full volume' | 'send-ready' }

const DAY = 86400000
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

export function rampPlan(mailboxes: number, plan = WARMUP_PLAN): PlanRow[] {
  const t0 = Date.parse(plan.start + 'T00:00:00Z'), end = Date.parse(plan.sendReady + 'T00:00:00Z')
  const rows: PlanRow[] = []
  for (let t = t0; t <= end; t += DAY) {
    const date = iso(t), per = SCHEDULE[date] ?? plan.target
    const phase: PlanRow['phase'] = t >= end ? 'send-ready' : date < plan.checkedOn ? 'sent' : date === plan.checkedOn ? 'estimate' : SCHEDULE[date] !== undefined ? 'scheduled' : 'full volume'
    rows.push({ date, weekday: new Date(t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }), perMailbox: per, total: per * mailboxes, phase })
  }
  return rows
}
export const planFor = (date: string, mailboxes: number, plan = WARMUP_PLAN) => rampPlan(mailboxes, plan).find(r => r.date === date) ?? null
