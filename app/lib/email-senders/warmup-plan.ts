/* The warm-up volume PLAN, so people can see what each mailbox should be sending each day. It mirrors what was set by hand in the Mailivery dashboard on 19 Dec 2026
   (target 40 a day per mailbox, ramp-up on, "Fast" = 14 days, sending every day including weekends). Mailivery's exact daily curve is not published, so the numbers
   are an approximate straight line; compare them with the "Warm-up Speed" and "Emails Sent Today" figures on the Mailivery dashboard. Nothing here talks to Mailivery. */
export const WARMUP_PLAN = { start: '2026-12-19', rampDays: 14, target: 40, sendReady: '2027-01-14' }
export type PlanRow = { date: string; weekday: string; perMailbox: number; total: number; phase: 'ramping' | 'full volume' | 'send-ready' }

const DAY = 86400000
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

export function rampPlan(mailboxes: number, plan = WARMUP_PLAN): PlanRow[] {
  const t0 = Date.parse(plan.start + 'T00:00:00Z'), end = Date.parse(plan.sendReady + 'T00:00:00Z')
  const rows: PlanRow[] = []
  for (let t = t0, d = 1; t <= end; t += DAY, d++) {
    const per = Math.min(plan.target, Math.max(1, Math.round((plan.target * d) / plan.rampDays)))
    rows.push({ date: iso(t), weekday: new Date(t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }), perMailbox: per, total: per * mailboxes, phase: t >= end ? 'send-ready' : d >= plan.rampDays ? 'full volume' : 'ramping' })
  }
  return rows
}
export const planFor = (date: string, mailboxes: number, plan = WARMUP_PLAN) => rampPlan(mailboxes, plan).find(r => r.date === date) ?? null
