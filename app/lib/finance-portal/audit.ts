/*
  Finance Portal audit log: one row for every action (PRD 4.6). Append-only — the database refuses edits and deletes.
  THROWS if the row cannot be written, so a route never reports success for an action that left no trace:
  routes call it right after the change inside their own try/catch and return 500 if it fails.
*/
import { supabaseAdmin } from '@/app/lib/supabase'

export interface AuditEntry {
  actorId: string | null          // null = the system (a scheduled job)
  action: string                  // e.g. 'request.create', 'role.grant', 'rule.update'
  recordType: string              // e.g. 'request', 'role', 'approval_rule'
  recordId?: string | null
  requestId?: string | null       // set when the action belongs to a payment request, for its trail
  oldValues?: unknown
  newValues?: unknown
  note?: string | null
}

export async function logAudit(e: AuditEntry): Promise<void> {
  const { error } = await supabaseAdmin.from('fp_audit_log').insert({
    actor_id: e.actorId, action: e.action, record_type: e.recordType, record_id: e.recordId ?? null,
    request_id: e.requestId ?? null, old_values: e.oldValues ?? null, new_values: e.newValues ?? null, note: e.note ?? null,
  })
  if (error) throw new Error(`Audit log write failed: ${error.message}`)
}
