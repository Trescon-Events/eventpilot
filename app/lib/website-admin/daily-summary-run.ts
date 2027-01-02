import { supabaseAdmin } from '@/app/lib/supabase'
import { siteProfile } from './profiles'
import { buildDailyEmail } from './series-summary'
import { dubaiNow, isDue } from './daily-summary-time'
import { liveSummary } from './daily-summary-store'
import { notifyWebsiteAdmins } from './notify'
import { SENDER } from '@/app/lib/email/sender-names'
import { sendSystemMail } from '@/app/lib/email/system-mail'

/* Sends each website's daily summary once a day, at or after the chosen Dubai time. Called by the app's own timer (instrumentation-node.ts) and, as a backup, by the GitHub schedule through
   /api/cron/website-daily-summary. The day is claimed in the database BEFORE the email goes out, so two callers can never send it twice. A failure releases the day, so the next call tries again;
   the Access recipients are told once per failure day. */
const PATH = '__summary__'
const state = () => supabaseAdmin.from('website_content_state')

/** True for exactly one caller per website and day. */
async function claimDay(eventId: string, today: string): Promise<boolean> {
  const row = { content_hash: today, findings: { sending: true }, checked_at: new Date().toISOString() }
  const up = await state().update(row).eq('event_id', eventId).eq('path', PATH).neq('content_hash', today).select('event_id')
  if (up.error) throw new Error('Could not record the send, so nothing was sent.')
  if (up.data.length) return true
  const ins = await state().insert({ event_id: eventId, path: PATH, ...row })   // first ever send; a duplicate key means the day is already taken
  if (!ins.error) return true
  if (ins.error.code === '23505') return false
  throw new Error('Could not record the send, so nothing was sent.')
}

export async function runDueSummaries(): Promise<Record<string, string>> {
  const { data: rows } = await supabaseAdmin.from('website_versions').select('event_id').eq('kind', 'daily_summary').eq('status', 'published')
  const out: Record<string, string> = {}
  const { today, minutes } = dubaiNow()
  for (const eventId of [...new Set((rows ?? []).map(r => r.event_id as string))]) {
    const s = await liveSummary(eventId)
    if (!s || !s.enabled) { out[eventId] = 'off'; continue }
    const { data: st, error: stError } = await state().select('content_hash, findings').eq('event_id', eventId).eq('path', PATH).maybeSingle()
    if (stError) { out[eventId] = 'failed: could not read the send record'; continue }
    if (!isDue(minutes, s.send_time_dubai)) { out[eventId] = 'not due'; continue }
    if (st?.content_hash === today) { out[eventId] = 'already sent today'; continue }
    const info = (st?.findings ?? {}) as { errorDay?: string }
    let claimed = false
    try {
      const b = await buildDailyEmail(eventId, s)
      if (!b.hubspot && !b.ga4) throw new Error(b.problems.join(' ') || 'No figures were available.')   // never send an empty email
      claimed = await claimDay(eventId, today)
      if (!claimed) { out[eventId] = 'already sent today'; continue }
      await sendSystemMail({ to: s.recipients, subject: b.subject, html: b.html, sender: SENDER.dailySummary })
      await state().update({ findings: { ok: true, problems: b.problems }, checked_at: new Date().toISOString() }).eq('event_id', eventId).eq('path', PATH)
      out[eventId] = `sent to ${s.recipients.length}${b.problems.length ? ' (with gaps)' : ''}`
    } catch (e) {
      const msg = (e instanceof Error ? e.message : 'unknown').slice(0, 300)
      const failed = { content_hash: st?.content_hash ?? '', findings: { ok: false, error: msg, errorDay: today }, checked_at: new Date().toISOString() }
      // Another caller may have sent it meanwhile: only the caller that claimed the day may release it.
      if (claimed) await state().update(failed).eq('event_id', eventId).eq('path', PATH)
      else if (st) await state().update(failed).eq('event_id', eventId).eq('path', PATH).neq('content_hash', today)
      else await state().insert({ event_id: eventId, path: PATH, ...failed })
      out[eventId] = `failed: ${msg}`
      if (info.errorDay !== today) await notifyWebsiteAdmins(eventId, { subject: 'Daily summary could not be sent', html: `<p>The ${(await siteProfile(eventId))?.short ?? 'website'} daily summary email could not be sent today.</p><p>${msg.replace(/[<>&]/g, '')}</p><p>It will be retried at the next check.</p>`, bellTitle: 'Daily summary not sent', bellBody: msg, link: `/admin/events/${eventId}/website-admin` })
    }
  }
  return out
}
