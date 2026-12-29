import { supabaseAdmin } from '@/app/lib/supabase'
import { notifyStaff } from '@/app/lib/notify'
import { sendSystemMail } from '@/app/lib/email/system-mail'

export const SITE = process.env.NEXT_PUBLIC_SITE_URL || 'https://eventpilot.tresconglobal.com'
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Bell and email. Never throws: a message that cannot be sent must not stop the work it is about. */
export async function tell(staffIds: (string | null | undefined)[], r: { id: string; name: string; event_id: string | null; umbrella_id: string | null }, title: string, body: string): Promise<void> {
  return tellAbout(staffIds, { title, body, link: `/smart-data/requests/${r.id}`, subject: `${title}: ${r.name}`, button: 'Open the data request', eventId: r.event_id, umbrellaId: r.umbrella_id })
}
export async function tellAbout(staffIds: (string | null | undefined)[], m: { title: string; body: string; link: string; subject?: string; button?: string; eventId?: string | null; umbrellaId?: string | null }): Promise<void> {
  const ids = [...new Set(staffIds.filter((x): x is string => !!x))]
  if (!ids.length) return
  try {
    await notifyStaff(ids, { type: 'smart_data_request', title: m.title, body: m.body, link: m.link, eventId: m.eventId ?? null, umbrellaId: m.umbrellaId ?? null })
    const { data } = await supabaseAdmin.from('staff_members').select('email').in('id', ids).eq('is_active', true)
    await Promise.all((data ?? []).filter(s => s.email).map(s => sendSystemMail({ to: s.email, subject: m.subject ?? m.title, html: `<p>${esc(m.body)}</p><p><a href="${SITE}${m.link}">${m.button ?? 'Open Smart Data'}</a></p>` })))
  } catch (e) { console.error('[smart-data] notice not sent:', e instanceof Error ? e.message : e) }
}
