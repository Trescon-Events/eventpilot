'use client'

import { useCallback, useEffect, useState } from 'react'
import AccessTab from '@/app/components/AccessTab'
import { Toast } from '@/app/components/ui'
import { Section, api, box, inputStyle, smallBtn, row, PersonPicker, type Person } from './ui'

type Me = { roles: string[]; isOwner: boolean; can: { financeAdmin: boolean; board: boolean } }
type RoleRow = { id: string; role: string; office_code: string | null; staff: Person | Person[] | null; granted: { name: string } | { name: string }[] | null }
type Group = { code: string; name: string; kind: string }
type EType = { id: string; group_code: string; name: string; active: boolean }
type Office = { code: string; name: string; active: boolean }
type Rule = { id: string; group_code: string | null; type_id: string | null; scope_kind: string; office_code: string | null; active: boolean; approver: { name: string } | { name: string }[] | null; type: { name: string } | { name: string }[] | null; event: { name: string } | { name: string }[] | null }
type Ev = { id: string; name: string }
type Rate = { id: string; currency: string; month: string; rate_to_usd: number }

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)
const TABS = [['roles', 'People and roles'], ['rules', 'Approval rules'], ['types', 'Expense types'], ['rates', 'Exchange rates'], ['offices', 'Offices'], ['toolkit', 'Toolkit access']] as const
type TabKey = (typeof TABS)[number][0]

export default function SettingsTabs() {
  const [me, setMe] = useState<Me | null>(null)
  const [tab, setTab] = useState<TabKey>('roles')
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { api('/api/finance/me').then(r => { if (r.ok) setMe(r.data) }) }, [])
  const say = useCallback((r: { ok: boolean; error?: string }, okMsg: string) => setToast({ message: r.ok ? okMsg : r.error || 'Failed', type: r.ok ? 'success' : 'error' }), [])

  if (!me) return <div style={{ padding: 24, color: 'var(--ink3)' }}>Loading…</div>
  const admin = me.can.financeAdmin, board = me.can.board
  if (!admin && !board) return <div style={{ padding: 24, color: 'var(--ink3)', maxWidth: 640 }}>Settings are for finance admins and Board members. Ask a finance admin if you need a change.</div>
  const tabs = TABS.filter(([k]) => (k === 'roles' ? true : k === 'toolkit' ? admin : admin))

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', padding: 24 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} style={{ ...smallBtn, padding: '8px 16px', fontWeight: 800, background: tab === k ? 'var(--card-hi)' : 'transparent', color: tab === k ? 'var(--ink)' : 'var(--ink3)' }}>{label}</button>
        ))}
      </div>
      {tab === 'roles' && <RolesTab me={me} say={say} />}
      {tab === 'rules' && admin && <RulesTab say={say} />}
      {tab === 'types' && admin && <TypesTab say={say} />}
      {tab === 'rates' && admin && <RatesTab say={say} />}
      {tab === 'offices' && admin && <OfficesTab say={say} />}
      {tab === 'toolkit' && admin && <AccessTab moduleKey="finance" moduleLabel="Finance Portal" />}
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}

type Say = (r: { ok: boolean; error?: string }, okMsg: string) => void

/* ── People and roles ───────────────────────────────────────────────────────────────────────── */
const ROLE_HELP: Record<string, string> = {
  finance_admin: 'Sets rules, expense types, rates, roles and subscriptions; builds the Wednesday run; sees everything.',
  finance_reviewer: 'Checks documents and sends requests to the Board. Can be limited to one office.',
  payer: 'Marks payments as paid and uploads proof of payment.',
  finance_viewer: 'Sees all requests and reports. Cannot approve or pay.',
  board_approver: 'Approves, holds, rejects or asks questions. ALSO unlocks salary and payroll, so only a Board member can give it.',
  budget_owner: 'Drafts budget breakdowns for their expense types (used from Release 1b).',
}
function RolesTab({ me, say }: { me: Me; say: Say }) {
  const [rows, setRows] = useState<RoleRow[]>([])
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [sugg, setSugg] = useState<{ id: string; name: string; email: string; role: string | null }[]>([])
  const [offices, setOffices] = useState<Office[]>([])
  const [role, setRole] = useState('finance_reviewer')
  const [office, setOffice] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => { const r = await api('/api/finance/roles'); if (r.ok) { setRows(r.data.roles); setLabels(r.data.labels); setSugg(r.data.board_suggestions ?? []) } }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load(); api('/api/finance/offices').then(r => { if (r.ok) setOffices(r.data) }) }, [load])

  const grantable = Object.keys(ROLE_HELP).filter(k => (k === 'board_approver' ? me.roles.includes('board_approver') : me.can.financeAdmin))
  async function add(p: Person, forceRole?: string) {
    const rl = forceRole ?? role
    setBusy(true)
    const r = await api('/api/finance/roles', 'POST', { staff_id: p.id, role: rl, office_code: rl === 'finance_reviewer' ? office || undefined : undefined })
    say(r, `${p.name} is now ${labels[rl] ?? rl}.`); await load(); setBusy(false)
  }
  async function end(x: RoleRow) {
    const who = one(x.staff)?.name ?? 'this person'
    if (!window.confirm(`End ${who}'s ${labels[x.role] ?? x.role} role?`)) return
    setBusy(true); const r = await api('/api/finance/roles', 'PATCH', { id: x.id }); say(r, 'Role ended.'); await load(); setBusy(false)
  }
  const roleKeys = Object.keys(ROLE_HELP)
  return (
    <>
      <Section title="Who holds which role" hint="Everyone signed in can raise a payment request without any role. Madhu can do everything by default. Nothing is deleted: ending a role keeps the history.">
        {roleKeys.map(k => {
          const list = rows.filter(r => r.role === k)
          return (
            <div key={k} style={{ marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13 }}>{labels[k] ?? k}</div>
              <div style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 4 }}>{ROLE_HELP[k]}</div>
              {list.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>No one yet.</div>}
              {list.map(x => (
                <div key={x.id} style={row}>
                  <strong>{one(x.staff)?.name}</strong>
                  <span style={{ color: 'var(--ink3)' }}>{one(x.staff)?.email}{x.office_code ? ` · ${offices.find(o => o.code === x.office_code)?.name ?? x.office_code} only` : ''} · added by {one(x.granted)?.name ?? 'the system'}</span>
                  {(k === 'board_approver' ? me.roles.includes('board_approver') : me.can.financeAdmin) &&
                    <button disabled={busy} onClick={() => end(x)} style={{ ...smallBtn, marginLeft: 'auto', color: 'var(--red)' }}>End role</button>}
                </div>
              ))}
            </div>
          )
        })}
      </Section>
      {me.roles.includes('board_approver') && sugg.length > 0 && (
        <Section title="Suggested Board members" hint="These people are filed under the Board department in the Staff Portal but do not hold the Board role here yet. Giving the Board role lets them approve payments AND unlocks salary and payroll, so check each one.">
          {sugg.map(p => (
            <div key={p.id} style={row}>
              <strong>{p.name}</strong><span style={{ color: 'var(--ink3)' }}>{p.email}{p.role ? ` · ${p.role}` : ''}</span>
              <button disabled={busy} onClick={() => { if (window.confirm(`Give ${p.name} the Board role? They will be able to approve payments and see salary and payroll.`)) add({ id: p.id, name: p.name, email: p.email }, 'board_approver') }} style={{ ...smallBtn, marginLeft: 'auto' }}>Give Board role</button>
            </div>
          ))}
        </Section>
      )}
      <Section title="Give a role" hint="Pick the role, then search for the person. A finance reviewer can be limited to one office (leave it blank for all offices).">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <select value={role} onChange={e => setRole(e.target.value)} style={inputStyle}>{grantable.map(k => <option key={k} value={k}>{labels[k] ?? k}</option>)}</select>
          {role === 'finance_reviewer' && <select value={office} onChange={e => setOffice(e.target.value)} style={inputStyle}><option value="">All offices</option>{offices.filter(o => o.active).map(o => <option key={o.code} value={o.code}>{o.name}</option>)}</select>}
          <PersonPicker onPick={p => add(p)} />
        </div>
      </Section>
    </>
  )
}

/* ── Approval rules ─────────────────────────────────────────────────────────────────────────── */
function RulesTab({ say }: { say: Say }) {
  const [rules, setRules] = useState<Rule[]>([])
  const [uncovered, setUncovered] = useState<{ group: string; type: string }[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [types, setTypes] = useState<EType[]>([])
  const [offices, setOffices] = useState<Office[]>([])
  const [events, setEvents] = useState<Ev[]>([])
  const [what, setWhat] = useState('g:')            // 'g:<group>' or 't:<typeId>'
  const [scope, setScope] = useState('all_events')
  const [eventId, setEventId] = useState('')
  const [office, setOffice] = useState('')
  const [approver, setApprover] = useState<Person | null>(null)
  const load = useCallback(async () => { const r = await api('/api/finance/rules'); if (r.ok) { setRules(r.data.rules); setUncovered(r.data.uncovered) } }, [])
  /* eslint-disable react-hooks/set-state-in-effect -- fetch on load */
  useEffect(() => {
    load()
    api('/api/finance/types').then(r => { if (r.ok) { setGroups(r.data.groups); setTypes(r.data.types); setWhat(`g:${r.data.groups[0]?.code ?? ''}`) } })
    api('/api/finance/offices').then(r => { if (r.ok) setOffices(r.data) })
    api('/api/finance/events').then(r => { if (r.ok) setEvents(r.data) })
  }, [load])
  /* eslint-enable react-hooks/set-state-in-effect */

  const describe = (r: Rule) => {
    const g = groups.find(x => x.code === r.group_code)?.name
    const what = r.type_id ? `${one(r.type)?.name ?? 'type'}` : `All ${g ?? r.group_code}`
    const sc = r.scope_kind === 'event' ? `Event: ${one(r.event)?.name ?? '?'}` : r.scope_kind === 'office' ? `Office: ${offices.find(o => o.code === r.office_code)?.name ?? r.office_code}` : { all_events: 'All events', corporate: 'Corporate', all: 'Everywhere' }[r.scope_kind] ?? r.scope_kind
    return { what, sc }
  }
  async function add() {
    if (!approver) return say({ ok: false, error: 'Choose the approver first' }, '')
    const r = await api('/api/finance/rules', 'POST', {
      ...(what.startsWith('t:') ? { type_id: what.slice(2) } : { group_code: what.slice(2) }),
      scope_kind: scope, event_id: scope === 'event' ? eventId : undefined, office_code: scope === 'office' ? office : undefined, approver_staff_id: approver.id,
    })
    say(r, 'Rule added.'); if (r.ok) { setApprover(null); await load() }
  }
  async function toggle(r: Rule) { const x = await api('/api/finance/rules', 'PATCH', { id: r.id, active: !r.active }); say(x, r.active ? 'Rule switched off.' : 'Rule switched on.'); await load() }

  return (
    <>
      {uncovered.length > 0 && (
        <div style={{ ...box, borderColor: 'var(--amber-border)', background: 'var(--amber-light)' }}>
          <div style={{ fontWeight: 800, fontSize: 13, color: 'var(--amber)' }}>No approver set for {uncovered.length} expense types</div>
          <div style={{ fontSize: 12, color: 'var(--ink2)', marginTop: 4 }}>Requests of these types skip the internal step and go straight to the finance reviewer until a rule is added: {uncovered.slice(0, 12).map(u => `${u.group} › ${u.type}`).join(', ')}{uncovered.length > 12 ? '…' : ''}</div>
        </div>
      )}
      <Section title="Who approves first" hint="The most specific rule wins: a rule for one type beats a rule for its whole group, and a rule for one event or one office beats a broad one. If the person raising the request is the approver, that step is done automatically.">
        {rules.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>No rules yet.</div>}
        {rules.map(r => { const d = describe(r); return (
          <div key={r.id} style={{ ...row, opacity: r.active ? 1 : 0.5 }}>
            <strong>{d.what}</strong><span style={{ color: 'var(--ink3)' }}>{d.sc}</span><span>→ {one(r.approver)?.name}</span>
            <button onClick={() => toggle(r)} style={{ ...smallBtn, marginLeft: 'auto' }}>{r.active ? 'Switch off' : 'Switch on'}</button>
          </div>
        ) })}
      </Section>
      <Section title="Add a rule">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <select value={what} onChange={e => setWhat(e.target.value)} style={inputStyle}>
            {groups.map(g => <optgroup key={g.code} label={g.name}><option value={`g:${g.code}`}>All of {g.name}</option>{types.filter(t => t.group_code === g.code).map(t => <option key={t.id} value={`t:${t.id}`}>{t.name}</option>)}</optgroup>)}
          </select>
          <select value={scope} onChange={e => setScope(e.target.value)} style={inputStyle}>
            <option value="all_events">All events</option><option value="event">One event</option><option value="office">One office</option><option value="corporate">Corporate</option><option value="all">Everywhere</option>
          </select>
          {scope === 'event' && <select value={eventId} onChange={e => setEventId(e.target.value)} style={inputStyle}><option value="">Choose an event</option>{events.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>}
          {scope === 'office' && <select value={office} onChange={e => setOffice(e.target.value)} style={inputStyle}><option value="">Choose an office</option>{offices.filter(o => o.active).map(o => <option key={o.code} value={o.code}>{o.name}</option>)}</select>}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <PersonPicker onPick={setApprover} placeholder="Find the approver" />
          <span style={{ fontSize: 13, alignSelf: 'center' }}>{approver ? `Approver: ${approver.name}` : ''}</span>
          <button onClick={add} style={{ ...smallBtn, fontWeight: 800 }}>Add rule</button>
        </div>
      </Section>
    </>
  )
}

/* ── Expense types ──────────────────────────────────────────────────────────────────────────── */
function TypesTab({ say }: { say: Say }) {
  const [groups, setGroups] = useState<Group[]>([])
  const [types, setTypes] = useState<EType[]>([])
  const [newName, setNewName] = useState<Record<string, string>>({})
  const load = useCallback(async () => { const r = await api('/api/finance/types?all=1'); if (r.ok) { setGroups(r.data.groups); setTypes(r.data.types) } }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load() }, [load])
  async function add(g: string) { const r = await api('/api/finance/types', 'POST', { group_code: g, name: newName[g] ?? '' }); say(r, 'Type added.'); if (r.ok) { setNewName({ ...newName, [g]: '' }); await load() } }
  async function patch(id: string, body: object, msg: string) { const r = await api('/api/finance/types', 'PATCH', { id, ...body }); say(r, msg); await load() }
  function rename(t: EType) { const n = window.prompt('New name', t.name); if (n && n.trim() && n.trim() !== t.name) patch(t.id, { name: n }, 'Renamed.') }
  return (
    <>
      {(['event', 'overhead'] as const).map(kind => (
        <Section key={kind} title={kind === 'event' ? 'Event costs' : 'Overheads'} hint={kind === 'event' ? 'Groups are fixed; you can add, rename or switch off the types under them. Nothing is deleted.' : undefined}>
          {groups.filter(g => g.kind === kind).map(g => (
            <div key={g.code} style={{ marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13 }}>{g.name}</div>
              {types.filter(t => t.group_code === g.code).map(t => (
                <div key={t.id} style={{ ...row, opacity: t.active ? 1 : 0.5 }}>
                  <span>{t.name}</span>
                  <button onClick={() => rename(t)} style={{ ...smallBtn, marginLeft: 'auto' }}>Rename</button>
                  <button onClick={() => patch(t.id, { active: !t.active }, t.active ? 'Switched off.' : 'Switched on.')} style={smallBtn}>{t.active ? 'Switch off' : 'Switch on'}</button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <input value={newName[g.code] ?? ''} onChange={e => setNewName({ ...newName, [g.code]: e.target.value })} placeholder={`Add a type under ${g.name}`} style={{ ...inputStyle, flex: 1 }} />
                <button onClick={() => add(g.code)} style={smallBtn}>Add</button>
              </div>
            </div>
          ))}
        </Section>
      ))}
    </>
  )
}

/* ── Exchange rates ─────────────────────────────────────────────────────────────────────────── */
function RatesTab({ say }: { say: Say }) {
  const [rates, setRates] = useState<Rate[]>([])
  const next = new Date(); next.setUTCDate(1)
  const [month, setMonth] = useState(next.toISOString().slice(0, 7))
  const [cur, setCur] = useState('')
  const [val, setVal] = useState('')
  const load = useCallback(async () => { const r = await api('/api/finance/rates?months=12'); if (r.ok) setRates(r.data) }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load() }, [load])
  async function save() { const r = await api('/api/finance/rates', 'PUT', { currency: cur, month, rate_to_usd: Number(val) }); say(r, 'Rate saved.'); if (r.ok) { setVal(''); await load() } }
  const months = [...new Set(rates.map(r => r.month))]
  return (
    <>
      <Section title="Set a monthly rate" hint="One fixed rate per currency per month: how many US dollars ONE unit is worth (for example 1 AED = 0.2723 USD). If a month has no rate yet, the latest earlier rate is used. A paid request keeps the rate it was paid at.">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input type="month" value={month} onChange={e => setMonth(e.target.value)} style={inputStyle} />
          <input value={cur} onChange={e => setCur(e.target.value.toUpperCase().slice(0, 3))} placeholder="Currency (AED)" style={{ ...inputStyle, width: 130 }} />
          <input value={val} onChange={e => setVal(e.target.value)} placeholder="USD per 1 unit" inputMode="decimal" style={{ ...inputStyle, width: 150 }} />
          <button onClick={save} style={{ ...smallBtn, fontWeight: 800 }}>Save rate</button>
        </div>
      </Section>
      <Section title="Rates in the last 12 months">
        {months.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>No rates yet. USD is always 1.</div>}
        {months.map(m => (
          <div key={m} style={row}><strong style={{ width: 90 }}>{m.slice(0, 7)}</strong>
            {rates.filter(r => r.month === m).map(r => <span key={r.id} style={{ color: 'var(--ink2)' }}>{r.currency} {Number(r.rate_to_usd)}</span>)}
          </div>
        ))}
      </Section>
    </>
  )
}

/* ── Offices ────────────────────────────────────────────────────────────────────────────────── */
function OfficesTab({ say }: { say: Say }) {
  const [offices, setOffices] = useState<Office[]>([])
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const load = useCallback(async () => { const r = await api('/api/finance/offices'); if (r.ok) setOffices(r.data) }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load() }, [load])
  async function add() { const r = await api('/api/finance/offices', 'POST', { code, name }); say(r, 'Office added.'); if (r.ok) { setCode(''); setName(''); await load() } }
  async function patch(o: Office, body: object, msg: string) { const r = await api('/api/finance/offices', 'PATCH', { code: o.code, ...body }); say(r, msg); await load() }
  return (
    <Section title="Offices" hint="Used for office costs, office budgets and finance reviewers. The short code matches the office on each staff record (dubai, bangalore, manipal, mangalore).">
      {offices.map(o => (
        <div key={o.code} style={{ ...row, opacity: o.active ? 1 : 0.5 }}>
          <strong>{o.name}</strong><span style={{ color: 'var(--ink3)' }}>{o.code}</span>
          <button onClick={() => { const n = window.prompt('New name', o.name); if (n && n.trim()) patch(o, { name: n }, 'Renamed.') }} style={{ ...smallBtn, marginLeft: 'auto' }}>Rename</button>
          <button onClick={() => patch(o, { active: !o.active }, o.active ? 'Switched off.' : 'Switched on.')} style={smallBtn}>{o.active ? 'Switch off' : 'Switch on'}</button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <input value={code} onChange={e => setCode(e.target.value)} placeholder="Short code (e.g. chennai)" style={{ ...inputStyle, width: 190 }} />
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Name" style={{ ...inputStyle, width: 190 }} />
        <button onClick={add} style={smallBtn}>Add office</button>
      </div>
    </Section>
  )
}
