'use client'
import { useEffect, useState } from 'react'
import { Badge, Button, Card, Select } from '@/app/components/ui'

type Staff = { id: string; name: string; email: string }
type Section = { key: string; label: string; owner_staff_id: string | null; backup_staff_id: string | null; effective_owner: { id: string; name: string } | null }
type Playbook = { kind: string; label: string; autoLevel: number; enabled: boolean }
type Data = { sections: Section[]; admins: string[]; staff: Staff[]; playbooks: Playbook[]; mailboxes: { mailbox: string; last_scan_at: string | null; last_error: string | null; kind_of_mailbox: string | null }[] }
type Test = { kind: string; readable: boolean; detail: string; next_step: string | null }

async function put(body: unknown) { const r = await fetch('/api/signals/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.ok ? null : ((await r.json().catch(() => ({}))).error ?? 'Failed') as string }

export default function SettingsPanel() {
  const [d, setD] = useState<Data | null>(null); const [msg, setMsg] = useState(''); const [test, setTest] = useState<Test | null>(null); const [busy, setBusy] = useState(false)
  const load = () => fetch('/api/signals/settings').then(r => r.json()).then(setD)
  useEffect(() => { load() }, [])
  if (!d) return <Card padded>Loading…</Card>
  const staffOpts = [{ id: '', name: '— none —' }, ...d.staff]
  const save = async (body: unknown) => { const e = await put(body); setMsg(e ?? 'Saved.'); load() }
  const call = async (action: 'test' | 'scan') => { setBusy(true); setTest(null); const r = await fetch('/api/signals/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) }); const j = await r.json().catch(() => ({})); setBusy(false); if (action === 'test') setTest(j); else setMsg(`Scan finished: ${JSON.stringify(j.runs?.[0] ?? j)}`); load() }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {msg && <Card padded>{msg}</Card>}
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Mailbox</h3>
        {d.mailboxes.map(m => <div key={m.mailbox} style={{ fontSize: 13 }}><b>{m.mailbox}</b> · {m.last_scan_at ? `last read ${new Date(m.last_scan_at).toLocaleString()}` : 'not read yet'}{m.kind_of_mailbox ? ` · ${m.kind_of_mailbox.replace(/_/g, ' ')}` : ''}{m.last_error ? <Badge color="red">{m.last_error}</Badge> : null}</div>)}
        {!d.mailboxes.length && <div style={{ fontSize: 13 }}>digital@tresconglobal.com will be read on the first scan.</div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><Button variant="teal" disabled={busy} onClick={() => call('test')}>Test the connection</Button><Button variant="ghost" disabled={busy} onClick={() => call('scan')}>Check now</Button></div>
        {test && <div style={{ marginTop: 10, fontSize: 13 }}><Badge color={test.readable ? 'teal' : 'amber'}>{test.readable ? 'Readable' : 'Cannot read yet'}</Badge> {test.detail}{test.next_step && <div><b>Next step:</b> {test.next_step}</div>}</div>}
      </Card>
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Section owners</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Each section has one accountable owner. Alerts go by email to that person only. The backup is reminded after 3 days; the Super Admin after 6. Until you choose someone, alerts go to the person shown in grey.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          {d.sections.map(s => (
            <div key={s.key} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 1fr', gap: 10, alignItems: 'center', fontSize: 13 }}>
              <b>{s.label}</b>
              <label>Owner <Select value={s.owner_staff_id ?? ''} onChange={e => save({ section: s.key, ownerId: e.target.value || null, backupId: s.backup_staff_id })}>{staffOpts.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>{!s.owner_staff_id && s.effective_owner && <span style={{ color: 'var(--ink3)' }}> now: {s.effective_owner.name}</span>}</label>
              <label>Backup <Select value={s.backup_staff_id ?? ''} onChange={e => save({ section: s.key, ownerId: s.owner_staff_id, backupId: e.target.value || null })}>{staffOpts.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></label>
            </div>))}
        </div>
      </Card>
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Module admins</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Admins see every section and change these settings. Hold Cmd or Ctrl to pick several.</p>
        <select multiple size={6} value={d.admins} onChange={e => save({ admins: [...e.target.selectedOptions].map(o => o.value) })} style={{ width: '100%', maxWidth: 420, padding: 6 }}>{d.staff.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>Platform admins are always admins. People who only need to see the module can be given access in Settings, Access.</div>
      </Card>
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Automatic playbooks</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Switch a playbook off and its notices go to a person instead. Billing, security, permissions, legal terms, wording and DNS are never automatic.</p>
        {d.playbooks.map(p => <label key={p.kind} style={{ display: 'flex', gap: 8, fontSize: 13, padding: '3px 0' }}><input type="checkbox" checked={p.enabled} onChange={e => save({ playbook: p.kind, enabled: e.target.checked })} />{p.label}</label>)}
      </Card>
    </div>
  )
}
