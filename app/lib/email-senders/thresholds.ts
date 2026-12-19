import { supabaseAdmin } from '@/app/lib/supabase'
import { THRESHOLD_DEFAULTS, type Thresholds } from './thresholds-shared'
export * from './thresholds-shared'

/* Reads the admin-editable alert thresholds (table email_settings). Every value has a default, so everything works before any row exists. */
export async function getThresholds(): Promise<Thresholds> {
  const t: Thresholds = { ...THRESHOLD_DEFAULTS }
  const { data } = await supabaseAdmin.from('email_settings').select('key, value')
  for (const r of data ?? []) if (r.key in t) t[r.key as keyof Thresholds] = Number(r.value)
  return t
}
