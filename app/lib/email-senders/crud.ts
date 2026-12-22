import { supabaseAdmin } from '@/app/lib/supabase'
import type { TcsSession } from '@/app/lib/access/session'
import { writeAudit } from './audit'

/* Create/edit for the registry. Only whitelisted fields are accepted, values are checked against the allowed lists, every change needs a reason and is written to the audit log with before and after. */
type Spec = Record<string, { type: 'text' | 'enum' | 'date' | 'int' | 'bool' | 'uuid' | 'money' | 'currency'; values?: string[]; nullable?: boolean }>
const LIFE = ['planned', 'setting_up', 'warming', 'active', 'retired']
export const DOMAIN_SPEC: Spec = {
  kind: { type: 'enum', values: ['main_event', 'outreach', 'transactional', 'other'] }, audience: { type: 'enum', values: ['commercial', 'delegates', 'both', 'none'] },
  purpose: { type: 'text', nullable: true }, tenant_id: { type: 'uuid', nullable: true }, registrar: { type: 'text', nullable: true }, dns_host: { type: 'text', nullable: true },
  dns_editor: { type: 'enum', values: ['us', 'difc', 'vendor'], nullable: true }, expiry_date: { type: 'date', nullable: true }, auto_renew: { type: 'bool', nullable: true },
  lifecycle: { type: 'enum', values: LIFE }, notes: { type: 'text', nullable: true },
  renewal_cost: { type: 'money', nullable: true }, renewal_currency: { type: 'currency', nullable: true },
}
export const MAILBOX_SPEC: Spec = {
  display_name: { type: 'text', nullable: true }, person: { type: 'text', nullable: true }, audience: { type: 'enum', values: ['commercial', 'delegates', 'none'] },
  licence_state: { type: 'enum', values: ['licensed', 'shared', 'none'] }, warmup_tool: { type: 'text', nullable: true }, warmup_started_at: { type: 'date', nullable: true },
  warmup_days: { type: 'int' }, daily_limit: { type: 'int', nullable: true }, lifecycle: { type: 'enum', values: LIFE }, notes: { type: 'text', nullable: true },
}

export function clean(spec: Spec, input: Record<string, unknown>): { ok: true; row: Record<string, unknown> } | { ok: false; error: string } {
  const row: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input)) {
    const f = spec[k]; if (!f) continue
    if (v === null || v === '') { if (!f.nullable) return { ok: false, error: `${k} cannot be empty.` }; row[k] = null; continue }
    if (f.type === 'enum' && !f.values!.includes(String(v))) return { ok: false, error: `${k} has an unknown value.` }
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return { ok: false, error: `${k} must be a date (YYYY-MM-DD).` }
    if (f.type === 'int' && !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 100000)) return { ok: false, error: `${k} must be a whole number.` }
    if (f.type === 'money' && !(/^\d{1,8}(\.\d{1,2})?$/.test(String(v)))) return { ok: false, error: `${k} must be an amount like 1250 or 1250.50.` }
    if (f.type === 'currency' && !/^[A-Za-z]{3}$/.test(String(v))) return { ok: false, error: `${k} must be a 3-letter currency code such as INR, AED or USD.` }
    if (f.type === 'uuid' && !/^[0-9a-f-]{36}$/i.test(String(v))) return { ok: false, error: `${k} is not valid.` }
    row[k] = f.type === 'int' ? Number(v) : f.type === 'money' ? Number(v) : f.type === 'currency' ? String(v).trim().toUpperCase() : f.type === 'bool' ? v === true || v === 'true' : typeof v === 'string' ? v.trim() : v
  }
  return { ok: true, row }
}

export async function updateRow(table: 'email_domains' | 'email_mailboxes', spec: Spec, id: string, input: Record<string, unknown>, reason: string, s: TcsSession) {
  const c = clean(spec, input); if (!c.ok) return { error: c.error, status: 400 }
  if (!Object.keys(c.row).length) return { error: 'Nothing to change.', status: 400 }
  if (!reason.trim()) return { error: 'Add a short reason for the change.', status: 400 }
  const { data: before } = await supabaseAdmin.from(table).select('*').eq('id', id).maybeSingle()
  if (!before) return { error: 'Not found.', status: 404 }
  const { data, error } = await supabaseAdmin.from(table).update(c.row).eq('id', id).select('*').single()
  if (error) return { error: 'Could not save.', status: 500 }
  await writeAudit(s, { action: 'updated', entity: table, entityId: id, before: Object.fromEntries(Object.keys(c.row).map(k => [k, (before as Record<string, unknown>)[k]])), after: c.row, reason })
  return { row: data }
}
