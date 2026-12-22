'use client'
import { useState } from 'react'
import { Button } from '@/app/components/ui'

/* One small form used for adding and editing domains and mailboxes. Every submit needs a reason (it goes in the change history). Sends only the fields that changed when editing. */
export type Field = { key: string; label: string; type: 'text' | 'date' | 'number' | 'select' | 'bool'; options?: { value: string; label: string }[] }
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', width: '100%' } as const
export default function EditForm({ fields, initial, submitLabel, extra, onSubmit, onDone }: { fields: Field[]; initial: Record<string, unknown>; submitLabel: string; extra?: React.ReactNode; onSubmit: (body: Record<string, unknown>) => Promise<string | null>; onDone?: () => void }) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(f => [f.key, initial[f.key] === null || initial[f.key] === undefined ? '' : String(initial[f.key])])))
  const [reason, setReason] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  async function go() {
    setErr(''); setBusy(true)
    const changed: Record<string, unknown> = {}
    for (const f of fields) { const before = initial[f.key] === null || initial[f.key] === undefined ? '' : String(initial[f.key]); if (v[f.key] !== before) changed[f.key] = v[f.key] === '' ? null : f.type === 'number' ? Number(v[f.key]) : v[f.key] }
    const e = await onSubmit({ ...changed, reason }); setBusy(false)
    if (e) setErr(e); else onDone?.()
  }
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
        {extra}
        {fields.map(f => (
          <label key={f.key} style={{ fontSize: 12, color: 'var(--ink3)' }}>{f.label}
            {f.type === 'select' || f.type === 'bool'
              ? <select style={inp} value={v[f.key]} onChange={e => setV({ ...v, [f.key]: e.target.value })}>{f.type === 'bool' ? <><option value="">Unknown</option><option value="true">Yes</option><option value="false">No</option></> : <><option value="">—</option>{f.options!.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</>}</select>
              : <input style={inp} type={f.type} value={v[f.key]} onChange={e => setV({ ...v, [f.key]: e.target.value })} />}
          </label>))}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input style={{ ...inp, flex: 1 }} placeholder="Reason for the change (logged)" value={reason} onChange={e => setReason(e.target.value)} />
        <Button variant="teal" onClick={go} disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button>
      </div>
      {err && <div style={{ color: 'crimson', fontSize: 13 }}>{err}</div>}
    </div>)
}

const opt = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }))
export const DOMAIN_FIELDS = (tenants: { id: string; name: string }[]): Field[] => [
  { key: 'kind', label: 'Kind', type: 'select', options: opt({ main_event: 'Main event domain', outreach: 'Outreach', transactional: 'Transactional', other: 'Other' }) },
  { key: 'audience', label: 'Audience', type: 'select', options: opt({ commercial: 'Commercial', delegates: 'Delegates', both: 'Both', none: 'None' }) },
  { key: 'purpose', label: 'Purpose', type: 'text' },
  { key: 'tenant_id', label: 'Microsoft tenant', type: 'select', options: tenants.map(t => ({ value: t.id, label: t.name })) },
  { key: 'registrar', label: 'Registrar', type: 'text' }, { key: 'dns_host', label: 'DNS host', type: 'text' },
  { key: 'dns_editor', label: 'DNS edited by', type: 'select', options: opt({ us: 'Us', difc: 'DIFC', vendor: 'Vendor' }) },
  { key: 'expiry_date', label: 'Expiry date', type: 'date' }, { key: 'auto_renew', label: 'Auto-renew', type: 'bool' },
  { key: 'lifecycle', label: 'Status', type: 'select', options: opt({ planned: 'Planned', setting_up: 'Setting up', warming: 'Warming', active: 'Active', retired: 'Retired' }) },
  { key: 'renewal_cost', label: 'Yearly renewal cost', type: 'number' }, { key: 'renewal_currency', label: 'Currency (INR, AED, USD…)', type: 'text' },
  { key: 'notes', label: 'Notes', type: 'text' },
]
export const MAILBOX_FIELDS: Field[] = [
  { key: 'person', label: 'Person', type: 'text' }, { key: 'display_name', label: 'Display name', type: 'text' },
  { key: 'audience', label: 'Audience', type: 'select', options: opt({ commercial: 'Commercial', delegates: 'Delegates', none: 'None' }) },
  { key: 'licence_state', label: 'Licence', type: 'select', options: opt({ licensed: 'Licensed', shared: 'Shared (unlicensed)', none: 'None' }) },
  { key: 'warmup_tool', label: 'Warmup tool', type: 'text' }, { key: 'warmup_started_at', label: 'Warmup started', type: 'date' },
  { key: 'warmup_days', label: 'Warmup length (days)', type: 'number' }, { key: 'daily_limit', label: 'Daily limit', type: 'number' },
  { key: 'lifecycle', label: 'Status', type: 'select', options: opt({ planned: 'Planned', setting_up: 'Setting up', warming: 'Warming', active: 'Active', retired: 'Retired' }) },
  { key: 'notes', label: 'Notes', type: 'text' },
]
