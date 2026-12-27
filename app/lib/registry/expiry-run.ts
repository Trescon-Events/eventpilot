import { supabaseAdmin } from '@/app/lib/supabase'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { notifyStaff } from '@/app/lib/notify'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { CREDENTIALS } from './credentials'
import { usedBy } from './credential-usage'
import { AUTO_IDS, detectExpiry } from './expiry-detect'
import { daysLeft, dueReminder } from './expiry'

/* Daily (GitHub Action credential-expiry.yml): 1) refresh the dates EventPilot can read from the platform, 2) remind the Super Admin, once each,
   15 days before, 3 days before, and on the day it has expired. Emails carry names and dates only, never secret values. */
const PAGE = 'https://eventpilot.tresconglobal.com/admin/settings/keys'
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export async function runExpiryCheck(now = new Date()): Promise<{ refreshed: number; reminded: number }> {
  let refreshed = 0, reminded = 0
  for (const id of AUTO_IDS) {
    const d = await detectExpiry(id); if (!d.ok) continue
    await supabaseAdmin.from('credential_expiry').upsert({ credential_id: id, expires_on: d.expiresOn, source: d.expiresOn ? 'auto' : 'never', checked_at: now.toISOString(), updated_at: now.toISOString() }, { onConflict: 'credential_id' }); refreshed++
  }
  const { data } = await supabaseAdmin.from('credential_expiry').select('*').not('expires_on', 'is', null)
  const lines: string[] = []; const patches: { id: string; field: string; date: string }[] = []
  for (const r of data ?? []) {
    const due = dueReminder(r.expires_on, { r15: r.reminded_15_for, r3: r.reminded_3_for, rExp: r.reminded_expired_for }, now); if (!due) continue
    const c = CREDENTIALS.find(x => x.id === r.credential_id); if (!c) continue
    const n = daysLeft(r.expires_on, now)
    lines.push(`<li><b>${esc(c.platform)}</b>: ${n < 0 ? `<b>EXPIRED</b> on ${r.expires_on}` : `expires ${r.expires_on} (${n} day${n === 1 ? '' : 's'} left)`}<br>Used by: ${esc(usedBy(c.id).join(', '))}<br>How to renew: ${esc(c.rotate)} <a href="${esc(c.consoleUrl)}">Open console</a></li>`)
    patches.push({ id: r.credential_id, field: due === '15' ? 'reminded_15_for' : due === '3' ? 'reminded_3_for' : 'reminded_expired_for', date: r.expires_on })
  }
  if (!lines.length) return { refreshed, reminded }
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5"><p>Hi Madhu, these EventPilot credentials need renewing:</p><ul>${lines.join('')}</ul><p>After renewing, enter the new expiry date on <a href="${PAGE}">Keys &amp; Credentials</a> (the Signals tokens refresh themselves once you paste the new token).</p></div>`
  try {
    await sendSystemMail({ to: SUPER_ADMIN_EMAIL, subject: `Credentials expiring: ${lines.length} need${lines.length === 1 ? 's' : ''} renewing`, html })
    for (const p of patches) await supabaseAdmin.from('credential_expiry').update({ [p.field]: p.date }).eq('credential_id', p.id)
    reminded = lines.length
    const { data: sa } = await supabaseAdmin.from('staff_members').select('id').eq('email', SUPER_ADMIN_EMAIL).maybeSingle()
    if (sa?.id) await notifyStaff([sa.id], { type: 'credential_expiry', title: 'Credentials expiring', body: `${lines.length} credential(s) need renewing`, link: '/admin/settings/keys' })
  } catch { /* try again tomorrow: the reminders were not marked sent */ }
  return { refreshed, reminded }
}
