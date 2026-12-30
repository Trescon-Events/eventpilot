// Reads every tool's balance, keeps one reading a day, and warns the people who top it up (PRD phase 2A, section 4). Server only.
import { supabaseAdmin } from '@/app/lib/supabase'
import { notifyStaff } from '@/app/lib/notify'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { CannotRead, TOOLS, toolById, type Tool } from './tools'
import { decide, forecast, indiaDay, levels, type Account, type Alert, type AlertState, type Balance, type Forecast } from './forecast'

const ok = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
const accounts = () => supabaseAdmin.from('tool_accounts'), balances = () => supabaseAdmin.from('tool_balances')
interface AccountRow { tool: string; owner_id: string | null; backup_id: string | null; renews_on: string | null; low_days: number; urgent_days: number; low_left: number | null; low_used_pct: number | null; urgent_used_pct: number | null; last_ok_at: string | null; last_error: string | null; alerts: AlertState; alerts_version: number; created_at: string }
const accountOf = (r: AccountRow): Account => ({ renewsOn: r.renews_on, lowDays: r.low_days, urgentDays: r.urgent_days, lowLeft: r.low_left === null ? null : Number(r.low_left), lowUsedPct: r.low_used_pct, urgentUsedPct: r.urgent_used_pct, lastOkAt: r.last_ok_at, createdAt: r.created_at, alerts: r.alerts ?? {} })
const keyOf = (t: Tool) => (t.key ? process.env[t.key] : undefined)

/** Every tool's settings and its readings of the last 100 days, oldest first. */
async function load(): Promise<Map<string, { row: AccountRow; rows: Balance[] }>> {
  ok(await accounts().upsert(TOOLS.map(t => ({ tool: t.id })), { onConflict: 'tool', ignoreDuplicates: true }))
  const since = indiaDay(Date.now() - 100 * 864e5), out = new Map<string, { row: AccountRow; rows: Balance[] }>()
  const [acc, ...pages] = await Promise.all([accounts().select('*'), ...[0, 1000].map(from => balances().select('*').gte('day', since).order('day').order('tool').range(from, from + 999))])   // 12 tools x 100 days
  for (const r of (ok(acc) ?? []) as AccountRow[]) out.set(r.tool, { row: r, rows: [] })
  for (const b of pages.flatMap(p => ok(p) ?? [])) out.get(b.tool)?.rows.push({ day: b.day, amount: Number(b.amount), total: b.total === null ? null : Number(b.total), cycleStart: b.cycle_start, cycleEnd: b.cycle_end, byHand: b.by_hand, readAt: b.read_at })
  return out
}

/** Asks each tool for its balance. A failure is written down as such; the last good reading stays. */
export async function readAll(http: typeof fetch = fetch): Promise<void> {
  ok(await accounts().upsert(TOOLS.map(t => ({ tool: t.id })), { onConflict: 'tool', ignoreDuplicates: true }))
  await Promise.all(TOOLS.map(async t => {
    if (!t.read) return
    const key = keyOf(t), now = new Date()
    if (!key) { ok(await accounts().update({ last_error: 'Not set up yet: its key is missing' }).eq('tool', t.id)); return }
    try {
      const r = await t.read(key, http)
      ok(await balances().upsert({ tool: t.id, day: indiaDay(now.getTime()), amount: r.amount, total: r.total ?? null, cycle_start: r.cycleStart ?? null, cycle_end: r.cycleEnd ?? null, by_hand: false, entered_by: null, read_at: now.toISOString() }))
      ok(await accounts().update({ last_ok_at: now.toISOString(), last_error: null }).eq('tool', t.id))
    } catch (e) {
      if (!(e instanceof CannotRead)) console.error(`[credits] ${t.id}:`, e instanceof Error ? e.name : 'failed')   // the name only: a message could hold the address, and the address can hold the key
      ok(await accounts().update({ last_error: e instanceof CannotRead ? e.message : 'The balance could not be saved' }).eq('tool', t.id))
    }
  }))
}

/** The person who tops up the tool, and the backup. Nobody chosen, or both have left: the Super Admin. */
async function recipients(row: AccountRow): Promise<{ id: string; email: string | null }[]> {
  const ids = [row.owner_id, row.backup_id].filter((x): x is string => !!x), active = () => supabaseAdmin.from('staff_members').select('id, email').eq('is_active', true).eq('account_type', 'internal')
  const chosen = ids.length ? ok(await active().in('id', ids)) ?? [] : []
  return chosen.length ? chosen : ok(await active().eq('email', SUPER_ADMIN_EMAIL)) ?? []
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
async function send(tool: Tool, row: AccountRow, alerts: Pick<Alert, 'title' | 'body'>[]) {
  const people = await recipients(row), to = people.map(p => p.email).filter((x): x is string => !!x)
  for (const a of alerts) {
    await notifyStaff(people.map(p => p.id), { type: 'tool_credits', title: a.title, body: a.body, link: '/admin/credits' })
    if (to.length) await sendSystemMail({ to, subject: a.title, html: `<p>${esc(a.body)}</p><p>Top up or check it here: <a href="${tool.billingUrl}">${tool.billingUrl}</a></p><p>All tools: EventPilot, Credits.</p>` }).catch(e => console.error('[credits] alert email:', e instanceof Error ? e.message : e))
  }
}
/** Marks the warnings as sent BEFORE sending them, and only one server can win that, so nobody is told twice. */
async function claim(row: AccountRow, state: AlertState): Promise<boolean> {
  return !!ok(await accounts().update({ alerts: state, alerts_version: row.alerts_version + 1 }).eq('tool', row.tool).eq('alerts_version', row.alerts_version).select('tool'))?.length
}
export async function warn(now = Date.now()): Promise<number> {
  let sent = 0
  const all = await load()
  for (const t of TOOLS) {
    const x = all.get(t.id)
    if (!x) continue
    const { alerts, state } = decide(t, accountOf(x.row), x.rows, now, !!keyOf(t))
    if (JSON.stringify(state) === JSON.stringify(x.row.alerts ?? {}) || !(await claim(x.row, state))) continue
    if (alerts.length) { await send(t, x.row, alerts); sent += alerts.length }
  }
  return sent
}
export async function checkCredits(): Promise<number> { await readAll(); return warn() }

/** Called when a job stops because a tool has nothing left. Told once, until the next top-up. */
export async function ranOut(provider: string): Promise<void> {
  const tool = toolById(provider.toLowerCase())
  if (!tool) return
  const x = (await load()).get(tool.id)
  if (!x || x.row.alerts?.ranOut !== undefined) return
  if (await claim(x.row, { ...x.row.alerts, ranOut: x.rows.at(-1)?.amount ?? 0 })) await send(tool, x.row, [{ title: `Work has stopped: ${tool.name} is out of credits`, body: `A job in EventPilot was paused because ${tool.name} has no credits left. Top it up, then press Resume on the request.` }])
}

/** Apollo's second warning level also stops new bulk phone searches (PRD phase 1, section 8). Unknown counts as reached. */
export async function apolloNearlyUsed(): Promise<boolean> {
  const row = ok(await accounts().select('urgent_used_pct').eq('tool', 'apollo').maybeSingle()), t = toolById('apollo')!, key = keyOf(t)
  if (!key) return true
  try { const r = await t.read!(key, fetch); return !r.total || ((r.total - r.amount) / r.total) * 100 >= (row?.urgent_used_pct ?? 90) } catch { return true }
}

export interface View extends Pick<Tool, 'id' | 'name' | 'does' | 'usedBy' | 'billingUrl' | 'unit' | 'measure'> {
  byHand: string | null; setUp: boolean; error: string | null; last: { amount: number; total: number | null; readAt: string; day: string } | null; level: 'ok' | 'low' | 'urgent' | 'unknown'
  forecast: Forecast; cycleEnd: string | null; renewsOn: string | null; ownerId: string | null; backupId: string | null
  lowDays: number; urgentDays: number; lowLeft: number | null; lowUsedPct: number | null; urgentUsedPct: number | null
  trend: { day: string; amount: number }[]; calls: { module: string; calls: number; credits: number }[]
}
export async function view(now = Date.now()): Promise<View[]> {
  const [all, counted] = await Promise.all([load(), supabaseAdmin.rpc('tool_calls_since', { p_day: indiaDay(now - 30 * 864e5) })])
  const calls = (ok(counted) ?? []) as { tool: string; module: string; calls: number; credits: number }[]
  return TOOLS.map(t => {
    const { row, rows } = all.get(t.id)!, a = accountOf(row), last = rows.at(-1), f = forecast(t, rows, a.renewsOn, now), l = levels(a, last, f)
    return {
      id: t.id, name: t.name, does: t.does, usedBy: t.usedBy, billingUrl: t.billingUrl, unit: t.unit, measure: t.measure, byHand: t.byHand ?? null, setUp: !t.read || !!keyOf(t), error: t.read ? row.last_error : null,
      last: last ? { amount: last.amount, total: last.total, readAt: last.readAt, day: last.day } : null, level: !last ? 'unknown' : t.measure === 'spent' ? 'ok' : l.urgent ? 'urgent' : l.low ? 'low' : 'ok',
      forecast: f, cycleEnd: last?.cycleEnd ?? null, renewsOn: a.renewsOn, ownerId: row.owner_id, backupId: row.backup_id,
      lowDays: a.lowDays, urgentDays: a.urgentDays, lowLeft: a.lowLeft, lowUsedPct: a.lowUsedPct, urgentUsedPct: a.urgentUsedPct,
      trend: rows.slice(-60).map(r => ({ day: r.day, amount: r.amount })), calls: calls.filter(c => c.tool === t.id).map(c => ({ module: c.module, calls: Number(c.calls), credits: Number(c.credits) })),
    }
  })
}

/** A figure typed by a person, only for a tool that cannot tell us itself. */
export async function enterByHand(toolId: unknown, amount: unknown, day: unknown, staffId: string): Promise<string | null> {
  const t = toolById(toolId), today = indiaDay(Date.now())
  if (!t) return 'Unknown tool.'
  if (t.read) return `${t.name} is read automatically.`
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 1e9) return 'Give the figure as a number, 0 or more.'
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || day > today || day < indiaDay(Date.now() - 90 * 864e5)) return 'Give a date within the last 90 days.'
  ok(await balances().upsert({ tool: t.id, day, amount, by_hand: true, entered_by: staffId, read_at: day === today ? new Date().toISOString() : `${day}T12:00:00+05:30` }))
  return null
}

const LIMIT: Record<string, [string, number, boolean]> = { lowDays: ['low_days', 365, false], urgentDays: ['urgent_days', 365, false], lowLeft: ['low_left', 1e9, true], lowUsedPct: ['low_used_pct', 100, true], urgentUsedPct: ['urgent_used_pct', 100, true] }
export async function change(toolId: unknown, field: string, value: unknown, staffId: string): Promise<string | null> {
  const t = toolById(toolId)
  if (!t) return 'Unknown tool.'
  let column: string
  if (field === 'ownerId' || field === 'backupId') {
    column = field === 'ownerId' ? 'owner_id' : 'backup_id'
    if (value !== null && !(typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) && ok(await supabaseAdmin.from('staff_members').select('id').eq('id', value).eq('is_active', true).eq('account_type', 'internal').maybeSingle()))) return 'Choose an active staff member.'
  } else if (field === 'renewsOn') {
    column = 'renews_on'
    if (value !== null && !(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)))) return 'Give a date.'
  } else if (LIMIT[field]) {
    const [c, max, empty] = LIMIT[field]
    column = c
    if (value === null ? !empty : !(typeof value === 'number' && Number.isInteger(value) && value >= (field.endsWith('Pct') ? 1 : 0) && value <= max)) return `Give a whole number up to ${max.toLocaleString('en-GB')}.`
  } else return 'Unknown setting.'
  ok(await accounts().update({ [column]: value, updated_by: staffId, updated_at: new Date().toISOString() }).eq('tool', t.id))
  return null
}
