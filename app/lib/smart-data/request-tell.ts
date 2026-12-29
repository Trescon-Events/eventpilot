import { supabaseAdmin } from '@/app/lib/supabase'
import { notifyStaff } from '@/app/lib/notify'
import { sendSystemMail } from '@/app/lib/email/system-mail'

export const SITE = process.env.NEXT_PUBLIC_SITE_URL || 'https://eventpilot.tresconglobal.com'
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Bell and email. Never throws: a message that cannot be sent must not stop the work it is about. */
export async function tell(staffIds: (string | null | undefined)[], r: { id: string; name: string; event_id: string | null; umbrella_id: string | null }, title: string, body: string): Promise<void> {
  const ids = [...new Set(staffIds.filter((x): x is string => !!x))], link = `/smart-data/requests/${r.id}`
  if (!ids.length) return
  try {
    await notifyStaff(ids, { type: 'smart_data_request', title, body, link, eventId: r.event_id, umbrellaId: r.umbrella_id })
    const { data } = await supabaseAdmin.from('staff_members').select('email').in('id', ids).eq('is_active', true)
    await Promise.all((data ?? []).filter(s => s.email).map(s => sendSystemMail({ to: s.email, subject: `${title}: ${r.name}`, html: `<p>${esc(body)}</p><p><a href="${SITE}${link}">Open the data request</a></p>` })))
  } catch (e) { console.error('[smart-data] notice not sent:', e instanceof Error ? e.message : e) }
}
