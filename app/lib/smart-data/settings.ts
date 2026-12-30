import { supabaseAdmin } from '@/app/lib/supabase'
import { DEPARTMENT_TARGETS } from './target-rules'

export interface SmartDataSettings {
  backupManagerId: string | null
  leadAway: boolean
  lookupsPerDay: number
  phonesPerDay: number
  requestCreditLimit: number
  /** department → the one target field its people use. Not listed: they choose */
  departmentTargets: Record<string, string>
}
// PRD section 8 defaults.
export const DEFAULTS: SmartDataSettings = { backupManagerId: null, leadAway: false, lookupsPerDay: 25, phonesPerDay: 5, requestCreditLimit: 5000, departmentTargets: DEPARTMENT_TARGETS }
export const BUSINESS_UTC_OFFSET = '+05:30'   // "today" for daily limits is an India day

export async function getSettings(): Promise<SmartDataSettings> {
  const { data, error } = await supabaseAdmin.from('ld_settings').select('key, value')
  if (error) throw new Error(error.message)
  const stored = Object.fromEntries((data ?? []).map(r => [r.key, r.value]))
  return { ...DEFAULTS, ...stored } as SmartDataSettings
}

export function dayStart(now = new Date()): string {
  const local = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)
  return new Date(`${local}T00:00:00${BUSINESS_UTC_OFFSET}`).toISOString()
}
