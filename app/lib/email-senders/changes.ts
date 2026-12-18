import { Resolver } from 'node:dns/promises'
import { supabaseAdmin } from '@/app/lib/supabase'
import type { TcsSession } from '@/app/lib/access/session'
import { writeAudit } from './audit'

/* Change requests: propose -> a DIFFERENT admin approves or rejects -> an admin makes the change by hand (DNS host / Microsoft admin centre) and marks it done -> the app re-checks DNS records.
   The no-self-approval rule is enforced here, in the API, and by a database constraint. Nothing in this file writes to GoDaddy, Cloudflare or Microsoft. */
export type ChangeKind = 'dns_record' | 'microsoft_setting' | 'other'
export type ChangeStatus = 'pending' | 'approved' | 'rejected' | 'done' | 'cancelled'
export type Change = { id: string; kind: ChangeKind; domain_id: string | null; title: string; details: Record<string, string>; reason: string; status: ChangeStatus; proposed_by: string; proposed_at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null; done_by: string | null; done_at: string | null; done_note: string | null; verified: boolean | null; verified_at: string | null }

export function canDecide(c: Pick<Change, 'status' | 'proposed_by'>, sid: string): { ok: boolean; why?: string } {
  if (c.status !== 'pending') return { ok: false, why: 'This request has already been decided.' }
  if (c.proposed_by === sid) return { ok: false, why: 'You proposed this change, so someone else has to approve it.' }
  return { ok: true }
}
export const canMarkDone = (c: Pick<Change, 'status'>) => c.status === 'approved'
export const canCancel = (c: Pick<Change, 'status' | 'proposed_by'>, sid: string) => c.status === 'pending' && c.proposed_by === sid

const RECORD_TYPES = ['TXT', 'CNAME', 'MX']
export function validateDetails(kind: ChangeKind, d: Record<string, unknown>): { ok: true; details: Record<string, string> } | { ok: false; error: string } {
  if (kind === 'dns_record') {
    const type = String(d.type ?? '').toUpperCase(), name = String(d.name ?? '').trim(), value = String(d.value ?? '').trim()
    if (!RECORD_TYPES.includes(type) || !name || !value) return { ok: false, error: 'A DNS change needs a record type (TXT, CNAME or MX), a name and a value.' }
    return { ok: true, details: { type, name, value } }
  }
  const text = String(d.text ?? '').trim()
  return text ? { ok: true, details: { text } } : { ok: false, error: 'Describe exactly what should change.' }
}

const norm = (s: string) => s.toLowerCase().replace(/\.$/, '').replace(/^"|"$/g, '').replace(/\s+/g, ' ').trim()
/** Does the record exist in public DNS now? `name` is relative to the domain ("@" or empty = apex). */
export async function verifyDnsRecord(domain: string, d: { type: string; name: string; value: string }): Promise<boolean> {
  const fqdn = !d.name || d.name === '@' ? domain : d.name.endsWith(domain) ? d.name : `${d.name}.${domain}`
  const r = new Resolver({ timeout: 4000, tries: 2 }); r.setServers(['1.1.1.1', '8.8.8.8'])
  const want = norm(d.value)
  try {
    if (d.type === 'TXT') return (await r.resolveTxt(fqdn)).map(c => norm(c.join(''))).some(v => v === want || v.includes(want))
    if (d.type === 'CNAME') return (await r.resolveCname(fqdn)).map(norm).includes(want)
    if (d.type === 'MX') return (await r.resolveMx(fqdn)).map(m => norm(m.exchange)).some(h => want.includes(h))
  } catch { return false }
  return false
}

export async function markDone(c: Change, note: string, s: TcsSession) {
  let verified: boolean | null = null
  if (c.kind === 'dns_record' && c.domain_id) {
    const { data: dom } = await supabaseAdmin.from('email_domains').select('domain').eq('id', c.domain_id).maybeSingle()
    if (dom) verified = await verifyDnsRecord(dom.domain, c.details as { type: string; name: string; value: string })
  }
  const patch = { status: 'done', done_by: s.sid, done_at: new Date().toISOString(), done_note: note || null, verified, verified_at: verified === null ? null : new Date().toISOString() }
  const { error } = await supabaseAdmin.from('email_change_requests').update(patch).eq('id', c.id).eq('status', 'approved')
  if (error) throw new Error('Could not save.')
  await writeAudit(s, { action: 'change_done', entity: 'email_change_requests', entityId: c.id, after: { verified }, reason: note || c.title })
  return verified
}
