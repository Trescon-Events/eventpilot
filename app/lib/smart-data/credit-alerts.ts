import { supabaseAdmin } from '@/app/lib/supabase'
import { notifyStaff } from '@/app/lib/notify'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { dueAlerts, readBalances, type AlertState } from './credits'
import { getSettings } from './settings'

/* Run by the data worker every hour. Tells the Super Admin, module admins, DRT lead and backup manager. */
export async function checkCredits(): Promise<number> {
  const [balances, settings, saved] = await Promise.all([
    readBalances(), getSettings(), supabaseAdmin.from('ld_settings').select('value').eq('key', 'creditAlertsSent').maybeSingle(),
  ])
  if (saved.error) throw new Error(saved.error.message)
  const before = (saved.data?.value ?? { apollo: 0, lusha: 0 }) as AlertState
  const { alerts, state } = dueAlerts(balances, settings, before)
  if (alerts.length) {
    const [roles, owner] = await Promise.all([
      supabaseAdmin.from('ld_roles').select('staff_id').in('role', ['admin', 'drt_lead']),
      supabaseAdmin.from('staff_members').select('id').eq('email', SUPER_ADMIN_EMAIL),
    ])
    const ids = [...(roles.data ?? []).map(r => r.staff_id), ...(owner.data ?? []).map(s => s.id), settings.backupManagerId].filter((x): x is string => !!x)
    const { data: staff, error } = await supabaseAdmin.from('staff_members').select('id, email').in('id', [...new Set(ids)]).eq('is_active', true).eq('account_type', 'internal')
    if (error) throw new Error(error.message)
    for (const a of alerts) {
      await notifyStaff(staff.map(s => s.id), { type: 'smart_data_credits', ...a, link: '/smart-data/usage' })
      const to = staff.map(s => s.email).filter(Boolean)
      if (to.length) await sendSystemMail({ to, subject: a.title, html: `<p>${a.body}</p><p>See Smart Data, Usage and cost, in EventPilot.</p>` }).catch(e => console.error('[smart-data] credit alert email:', e.message))
    }
  }
  if (state.apollo !== before.apollo || state.lusha !== before.lusha) {
    const { error } = await supabaseAdmin.from('ld_settings').upsert({ key: 'creditAlertsSent', value: state, updated_at: new Date().toISOString() })
    if (error) throw new Error(error.message)
  }
  return alerts.length
}
