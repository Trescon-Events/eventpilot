'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { TARGET_LABEL, TARGETS } from '@/app/lib/smart-data/target-rules'

type Staff = { id: string; name: string; department: string | null }
type Data = { settings: { backupManagerId: string | null; leadAway: boolean; lookupsPerDay: number; phonesPerDay: number; requestCreditLimit: number; departmentTargets: Record<string, string> }; roles: { staff_id: string; role: string }[]; staff: Staff[]; autoRequesterDepartment: string; admin: boolean }
const ROLE_LABEL: Record<string, string> = { lookup: 'Lookup user', requester: 'Requester', drt_member: 'DRT member', drt_lead: 'DRT lead', admin: 'Module admin' }
const field = { padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border-light)', background: 'var(--card)', color: 'var(--ink)', fontSize: 13 } as const

export default function SmartDataSettingsPage() {
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [who, setWho] = useState('')
  const [role, setRole] = useState('lookup')
  const load = useCallback(() => fetch('/api/smart-data/settings').then(r => r.json()).then(j => j.error ? setErr(j.error) : setD(j)).catch(() => setErr('Could not load.')), [])
  useEffect(() => { void load() }, [load])
  async function send(body: Record<string, unknown>) {
    setErr('')
    const j = await fetch('/api/smart-data/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ error: 'Could not save.' }))
    if (j.error) setErr(j.error)
    await load()
  }
  const name = (id: string) => d?.staff.find(s => s.id === id)?.name ?? 'No longer active'
  const people = d?.staff.map(s => <option key={s.id} value={s.id}>{s.name}{s.department ? ` (${s.department})` : ''}</option>)
  const limit = (key: Exclude<keyof Data['settings'], 'backupManagerId' | 'leadAway' | 'departmentTargets'>, label: string) => (
    <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}><span style={{ width: 300 }}>{label}</span>
      <input style={{ ...field, width: 100 }} type="number" min={0} disabled={!d!.admin} key={d!.settings[key]} defaultValue={d!.settings[key]} onBlur={e => { const v = Number(e.target.value); if (v !== d!.settings[key]) void send({ action: 'setting', key, value: v }) }} />
    </label>
  )
  const table = d?.settings.departmentTargets ?? {}, departments = [...new Set([...(d?.staff.map(s => s.department?.trim() ?? '') ?? []), ...Object.keys(table)])].filter(Boolean).sort()
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Settings" description="Roles, backup manager and limits. Changes take effect at once." />
      <div style={{ padding: 24, maxWidth: 760, display: 'grid', gap: 14 }}>
        {err && <Card padded color="red">{err}</Card>}
        {!d && !err && <Card padded>Loading…</Card>}
        {d && <>
          <Card padded><div style={{ display: 'grid', gap: 10 }}>
            <b style={{ fontSize: 13 }}>Cover</b>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}><span style={{ width: 140 }}>Backup manager</span>
              <select style={field} disabled={!d.admin} value={d.settings.backupManagerId ?? ''} onChange={e => void send({ action: 'setting', key: 'backupManagerId', value: e.target.value || null })}><option value="">Nobody</option>{people}</select>
            </label>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={d.settings.leadAway} onChange={e => void send({ action: 'setting', key: 'leadAway', value: e.target.checked })} />The DRT lead is away (new requests go to the backup manager)</label>
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 10 }}>
            <b style={{ fontSize: 13 }}>Limits</b>
            {limit('lookupsPerDay', 'Lookups per person per day')}{limit('phonesPerDay', 'Phone lookups per person per day')}{limit('requestCreditLimit', 'Credits per request before the DRT lead approves')}
            <a href="/admin/credits" style={{ fontSize: 13 }}>Warnings about credits are set on the Credits page</a>
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 8 }}>
            <b style={{ fontSize: 13 }}>What each department looks people up for</b>
            <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>With one target it is filled in for them. Delegate means Bespoke Delegate for bespoke events. The Data Research Team and module admins always choose.</div>
            {departments.map(x => <label key={x} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}><span style={{ width: 200 }}>{x}</span>
              <select style={field} disabled={!d.admin} value={table[x] ?? ''} onChange={e => { const n = { ...table }; if (e.target.value) n[x] = e.target.value; else delete n[x]; void send({ action: 'setting', key: 'departmentTargets', value: n }) }}><option value="">They choose</option>{TARGETS.filter(t => t !== 'bespoke_delegate').map(t => <option key={t} value={t}>{TARGET_LABEL[t]}</option>)}</select>
            </label>)}
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 8 }}>
            <b style={{ fontSize: 13 }}>Roles</b>
            <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Everyone in {d.autoRequesterDepartment} is a requester without being added.</div>
            {d.admin && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select style={field} value={who} onChange={e => setWho(e.target.value)}><option value="">Choose a person…</option>{people}</select>
              <select style={field} value={role} onChange={e => setRole(e.target.value)}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <button style={{ ...field, fontWeight: 700 }} disabled={!who} onClick={() => void send({ action: 'add_role', staffId: who, role })}>Add</button>
            </div>}
            {d.roles.length === 0 && <div style={{ fontSize: 13 }}>No roles added yet.</div>}
            {[...d.roles].sort((a, b) => a.role.localeCompare(b.role) || name(a.staff_id).localeCompare(name(b.staff_id))).map(r => (
              <div key={r.staff_id + r.role} style={{ display: 'flex', gap: 10, fontSize: 13, borderTop: '1px solid var(--border-light)', paddingTop: 6 }}>
                <span style={{ flex: 1 }}>{name(r.staff_id)}</span><span style={{ color: 'var(--ink3)' }}>{ROLE_LABEL[r.role]}</span>
                {d.admin && <button style={{ ...field, padding: '2px 8px' }} onClick={() => void send({ action: 'remove_role', staffId: r.staff_id, role: r.role })}>Remove</button>}
              </div>
            ))}
          </div></Card>
        </>}
      </div>
    </div>
  )
}
