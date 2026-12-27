import { supabaseAdmin } from '@/app/lib/supabase'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { ownerOf } from './run'
import { SECTIONS, type SectionKey } from './types'

/* Weekly digest (Mondays, GitHub Action signals-digest.yml): one email per section owner with what is still open and what was handled
   automatically this week, and one overview to the Super Admin. Sends nothing when there is nothing to say. Facts only, never email text. */
const BASE = 'https://eventpilot.tresconglobal.com/admin/signals'
const DAY = 86_400_000
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export type DItem = { section: string; title: string; status: string; level: number; created_at: string; deadline: string | null }
export type SectionSummary = { section: SectionKey; open: { title: string; ageDays: number; overdue: boolean }[]; handledAuto: number }

/** Pure: groups the signal items into one summary per section. Open = needs a person (not resolved/dismissed/auto-done). */
export function summarise(items: DItem[], now: Date): SectionSummary[] {
  const out: SectionSummary[] = []
  for (const s of SECTIONS) {
    const mine = items.filter(i => i.section === s.key)
    const open = mine.filter(i => ['needs_human', 'acknowledged', 'snoozed'].includes(i.status))
      .map(i => ({ title: i.title, ageDays: Math.floor((now.getTime() - new Date(i.created_at).getTime()) / DAY), overdue: !!i.deadline && new Date(i.deadline).getTime() < now.getTime() }))
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.ageDays - a.ageDays)
    const handledAuto = mine.filter(i => i.status === 'done_auto' && now.getTime() - new Date(i.created_at).getTime() <= 7 * DAY).length
    if (open.length || handledAuto) out.push({ section: s.key as SectionKey, open, handledAuto })
  }
  return out
}

const label = (k: string) => SECTIONS.find(s => s.key === k)?.label ?? k
const block = (x: SectionSummary) => `<h3 style="margin:16px 0 4px">${esc(label(x.section))}</h3>`
  + (x.open.length ? `<ul>${x.open.map(o => `<li>${o.overdue ? '<b style="color:#b00020">Overdue</b> · ' : ''}${esc(o.title)} <span style="color:#667">(open ${o.ageDays} day${o.ageDays === 1 ? '' : 's'})</span></li>`).join('')}</ul>` : '<p style="margin:0">Nothing waiting on a person.</p>')
  + (x.handledAuto ? `<p style="margin:4px 0 0;color:#667">${x.handledAuto} handled automatically this week.</p>` : '')
const wrap = (name: string, inner: string) => `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5"><p>Hi ${esc(name)}, here is your weekly Signals summary.</p>${inner}<p style="margin-top:16px"><a href="${BASE}">Open Signals</a></p></div>`

export async function sendWeeklyDigest(now = new Date()): Promise<{ sent: number }> {
  const { data } = await supabaseAdmin.from('signal_items').select('section, title, status, level, created_at, deadline').gte('created_at', new Date(now.getTime() - 60 * DAY).toISOString())
  const sums = summarise((data ?? []) as DItem[], now)
  if (!sums.length) return { sent: 0 }
  let sent = 0
  const byOwner = new Map<string, { name: string; email: string; blocks: SectionSummary[] }>()
  for (const x of sums) {
    const o = await ownerOf(x.section); if (!o?.email) continue
    const e = byOwner.get(o.id) ?? { name: (o.name ?? '').split(' ')[0] || 'there', email: o.email, blocks: [] }
    e.blocks.push(x); byOwner.set(o.id, e)
  }
  for (const e of byOwner.values()) {
    try { await sendSystemMail({ to: e.email, subject: 'Signals: your weekly summary', html: wrap(e.name, e.blocks.map(block).join('')) }); sent++ } catch { /* one failure must not stop the rest */ }
  }
  const attention = sums.filter(x => x.open.length)
  if (attention.length) { try { await sendSystemMail({ to: SUPER_ADMIN_EMAIL, subject: `Signals: ${attention.reduce((n, x) => n + x.open.length, 0)} open across ${attention.length} section(s)`, html: wrap('Madhu', sums.map(block).join('')) }); sent++ } catch { /* ignore */ } }
  return { sent }
}
