import { supabaseAdmin } from '@/app/lib/supabase'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { notifyStaff } from '@/app/lib/notify'

/* Tell the people chosen for ONE website (Website Admin > Access > "Who is told about problems"). Bell + email. Returns how many people were reached. */
export async function notifyWebsiteAdmins(eventId: string, c: { subject: string; html: string; bellTitle: string; bellBody: string; link?: string }): Promise<number> {
  const { data: rows } = await supabaseAdmin.from('website_admin_recipients').select('staff_id').eq('event_id', eventId)
  const ids = (rows ?? []).map(r => r.staff_id as string)
  if (!ids.length) return 0
  const { data: people } = await supabaseAdmin.from('staff_members').select('id, email, access_enabled').in('id', ids)
  const active = (people ?? []).filter(p => p.email && p.access_enabled !== false)
  if (!active.length) return 0
  await notifyStaff(active.map(p => p.id as string), { type: 'website_content_check', title: c.bellTitle, body: c.bellBody, link: c.link, eventId })
  try { await sendSystemMail({ to: active.map(p => p.email as string), subject: c.subject, html: c.html }) } catch (e) { console.error('[website-notify] email failed:', e instanceof Error ? e.message : e) }
  return active.length
}
