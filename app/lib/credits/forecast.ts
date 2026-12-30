// When does a tool run out, and who needs telling? Pure (PRD phase 2A, 4.1 and 4.2).
import type { Tool } from './tools'

export interface Balance { day: string; amount: number; total: number | null; cycleStart: string | null; cycleEnd: string | null; byHand: boolean; readAt: string }
/** What was sent. For low, urgent and ranOut: the lowest amount since, so a top-up can be recognised. */
export interface AlertState { low?: number; urgent?: number; ranOut?: number; renewal?: string; unreadable?: true; reminded?: string }
export interface Account { renewsOn: string | null; lowDays: number; urgentDays: number; lowLeft: number | null; lowUsedPct: number | null; urgentUsedPct: number | null; lastOkAt: string | null; createdAt: string; alerts: AlertState }
export interface Forecast { used: number | null; usedSince: 'cycle' | string | null; perDay: number | null; runsOut: string | null; daysLeft: number | null; /** new credits are due before these run out */ renewsFirst: boolean }
export interface Alert { kind: 'low' | 'urgent' | 'renewal' | 'unreadable' | 'reminder'; title: string; body: string }

const DAY = 864e5
export const indiaDay = (now: number) => new Date(now + 330 * 60_000).toISOString().slice(0, 10)
const days = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY)
const plus = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10)
const n = (x: number) => x.toLocaleString('en-GB', { maximumFractionDigits: 2 })
export const show = (t: Pick<Tool, 'unit'>, x: number) => (t.unit === 'USD' ? `$${n(x)}` : `${n(x)} ${t.unit}`)

/** From the readings alone; oldest first. Nothing is assumed: with one reading and no cycle, the pace is unknown. */
export function forecast(tool: Pick<Tool, 'measure'>, rows: Balance[], renewsOn: string | null, now: number): Forecast {
  const last = rows.at(-1), none: Forecast = { used: null, usedSince: null, perDay: null, runsOut: null, daysLeft: null, renewsFirst: false }
  if (!last || tool.measure === 'spent') return none
  const today = indiaDay(now)
  // The last 30 days, or the last two readings when they are further apart (entered by hand).
  const recent = rows.filter(r => days(r.day, last.day) <= 30), window = recent.length > 1 ? recent : rows.slice(-2)
  const fell = window.slice(1).reduce((s, r, i) => s + Math.max(0, window[i].amount - r.amount), 0), span = days(window[0].day, last.day)
  const cycleUsed = last.total !== null && last.total >= last.amount ? last.total - last.amount : null
  const cycleDays = last.cycleStart ? Math.max(1, days(last.cycleStart, last.day)) : null
  // A few days of readings say little, so the tool's own cycle is used until there is a week of them.
  const perDay = span < 7 && cycleUsed !== null && cycleDays ? cycleUsed / cycleDays : span >= 1 ? fell / span : null
  const runsOut = last.amount <= 0 ? last.day : perDay ? plus(last.day, Math.min(36_500, Math.floor(last.amount / perDay))) : null
  const daysLeft = runsOut ? Math.max(0, days(today, runsOut)) : null
  const refill = [last.cycleEnd?.slice(0, 10), renewsOn].filter((d): d is string => !!d && d >= today).sort()[0]
  return { used: cycleUsed ?? (span >= 1 ? fell : null), usedSince: cycleUsed !== null ? 'cycle' : span >= 1 ? window[0].day : null, perDay, runsOut, daysLeft, renewsFirst: !!refill && !!runsOut && last.amount > 0 && refill <= runsOut }
}

export function levels(a: Account, last: Balance | undefined, f: Forecast): { low: boolean; urgent: boolean } {
  if (!last) return { low: false, urgent: false }
  const pct = last.total ? ((last.total - last.amount) / last.total) * 100 : null, soon = (d: number) => f.daysLeft !== null && !f.renewsFirst && f.daysLeft < d
  const urgent = last.amount <= 0 || soon(a.urgentDays) || (pct !== null && a.urgentUsedPct !== null && pct >= a.urgentUsedPct)
  return { urgent, low: urgent || soon(a.lowDays) || (a.lowLeft !== null && last.amount <= a.lowLeft) || (pct !== null && a.lowUsedPct !== null && pct >= a.lowUsedPct) }
}

const UNREAD_DAYS = 2, REMIND_DAYS = 30, RENEW_DAYS = 30
/** A warning comes back only when the level has cleared AND the balance has really gone up; a slower week or a small refund is not a top-up. */
const rearm = (lowest: number | undefined, still: boolean, amount: number) => lowest === undefined || (!still && amount > lowest * 1.02 && amount > lowest) ? undefined : Math.min(lowest, amount)

export function decide(tool: Tool, a: Account, rows: Balance[], now: number, keySet: boolean): { alerts: Alert[]; state: AlertState } {
  const alerts: Alert[] = [], last = rows.at(-1), f = forecast(tool, rows, a.renewsOn, now), today = indiaDay(now), old = a.alerts
  const state: AlertState = { ...old }
  if (last && tool.measure === 'left') {
    const l = levels(a, last, f)
    state.low = rearm(old.low, l.low, last.amount); state.urgent = rearm(old.urgent, l.urgent, last.amount); state.ranOut = rearm(old.ranOut, last.amount <= 0, last.amount)
    const pace = f.perDay && f.runsOut ? ` At the present pace (${show(tool, Math.round(f.perDay * 100) / 100)} a day) that lasts until ${f.runsOut}.` : '', body = `${show(tool, last.amount)} left${last.total ? ` of ${n(last.total)}` : ''}.${pace}`
    if (l.urgent && state.urgent === undefined) { alerts.push({ kind: 'urgent', title: last.amount <= 0 ? `${tool.name} has run out` : `${tool.name} is almost out`, body }); state.urgent = last.amount; state.low = last.amount }
    else if (l.low && state.low === undefined) { alerts.push({ kind: 'low', title: `${tool.name} is running low`, body }); state.low = last.amount }
  }
  if (a.renewsOn && a.renewsOn >= today && days(today, a.renewsOn) <= RENEW_DAYS && old.renewal !== a.renewsOn) {
    alerts.push({ kind: 'renewal', title: `${tool.name} ends on ${a.renewsOn}`, body: `The contract or its credits end in ${days(today, a.renewsOn)} days. Renew it, then enter the new date on the Credits page.` })
    state.renewal = a.renewsOn
  }
  if (tool.read) {
    const silent = (keySet || !!a.lastOkAt) && now - Date.parse(a.lastOkAt ?? a.createdAt) > UNREAD_DAYS * DAY
    if (!silent) delete state.unreadable
    else if (!old.unreadable) { alerts.push({ kind: 'unreadable', title: `${tool.name}'s balance cannot be read`, body: `There has been no good reading for ${UNREAD_DAYS} days. Check the balance on its own site.` }); state.unreadable = true }
  } else {
    const since = last ? last.readAt : a.createdAt
    if (now - Date.parse(since) > REMIND_DAYS * DAY && (!old.reminded || days(old.reminded, today) >= REMIND_DAYS)) {
      alerts.push({ kind: 'reminder', title: `Enter the ${tool.measure === 'spent' ? 'spend' : 'balance'} for ${tool.name}`, body: `${tool.byHand}, so a person enters it once a month. ${last ? `The last figure is from ${last.day}.` : 'No figure has been entered yet.'}` })
      state.reminded = today
    }
  }
  return { alerts, state: JSON.parse(JSON.stringify(state)) }
}
