import { supabaseAdmin } from '@/app/lib/supabase'
import type { TcsSession } from '@/app/lib/access/session'

/* Append-only change history for the Email Senders registry. Every change made through the module goes through here. */
export async function writeAudit(session: TcsSession, p: { action: string; entity: string; entityId?: string; before?: unknown; after?: unknown; reason?: string }) {
  const { data } = await supabaseAdmin.from('staff_members').select('name').eq('id', session.sid).maybeSingle()
  await supabaseAdmin.from('email_audit').insert({ actor_id: session.sid, actor_name: data?.name ?? null, action: p.action, entity: p.entity, entity_id: p.entityId ?? null, before: p.before ?? null, after: p.after ?? null, reason: p.reason ?? null })
}
