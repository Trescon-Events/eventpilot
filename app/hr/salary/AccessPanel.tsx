'use client'

import { useCallback, useEffect, useState } from 'react'

type Person = { id: string; name: string; email: string; department?: string | null }
type Grant = { id: string; note: string | null; created_at: string; staff: Person | Person[] | null; granted: { name: string } | { name: string }[] | null }
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

/* "Who can see salary" — shown only to Board members (the API answers 403 to anyone else, so the panel hides). */
export default function SalaryAccessPanel() {
  const [data, setData] = useState<{ board: (Person | Person[])[]; grants: Grant[] } | null>(null)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Person[]>([])
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const r = await fetch('/api/hr/salary-access')
    if (r.ok) setData(await r.json()); else setData(null)
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load() }, [load])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the list when the search box is emptied
    if (q.trim().length < 2) { setResults([]); return }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/hr/salary-access?q=${encodeURIComponent(q.trim())}`)
      setResults(r.ok ? await r.json() : [])
    }, 250)
    return () => clearTimeout(t)
  }, [q])

  if (!data) return null

  async function add(p: Person) {
    setBusy(true); setMsg('')
    const r = await fetch('/api/hr/salary-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staff_id: p.id, note }) })
    const j = await r.json().catch(() => ({}))
    setMsg(r.ok ? `${p.name} can now see salary and payroll.` : j.error || 'Could not add')
    if (r.ok) { setQ(''); setResults([]); setNote(''); await load() }
    setBusy(false)
  }
  async function end(g: Grant) {
    const who = one(g.staff)?.name ?? 'this person'
    if (!window.confirm(`Remove ${who}'s access to salary and payroll?`)) return
    setBusy(true); setMsg('')
    const r = await fetch('/api/hr/salary-access', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: g.id }) })
    setMsg(r.ok ? `${who}'s access was removed.` : 'Could not remove')
    await load(); setBusy(false)
  }

  const box = { border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card)', padding: 16, margin: '16px auto 0', maxWidth: 1200 } as const
  return (
    <div style={{ padding: '0 32px' }}>
      <div style={box}>
        <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--ink)' }}>Who can see salary and payroll</div>
        <div style={{ fontSize: 12, color: 'var(--ink3)', margin: '4px 0 12px' }}>
          Only Board members, plus the people listed here. Only a Board member can change this list. Every change is recorded.
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink)', marginBottom: 10 }}>
          <strong>Board:</strong> {data.board.map(b => one(b)?.name).filter(Boolean).join(', ') || 'none'}
        </div>
        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Extra people</div>
        {data.grants.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 8 }}>No one added yet.</div>}
        {data.grants.map(g => (
          <div key={g.id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 12, padding: '4px 0' }}>
            <span style={{ fontWeight: 700 }}>{one(g.staff)?.name}</span>
            <span style={{ color: 'var(--ink3)' }}>{one(g.staff)?.email}{g.note ? ` · ${g.note}` : ''} · added by {one(g.granted)?.name ?? 'unknown'}</span>
            <button disabled={busy} onClick={() => end(g)} style={{ marginLeft: 'auto', fontSize: 12, border: '1px solid var(--border)', borderRadius: 6, padding: '3px 10px', background: 'transparent', color: 'var(--red)', cursor: 'pointer' }}>Remove</button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person to add (name or email)" style={{ flex: '1 1 260px', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13, fontFamily: 'inherit' }} />
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Reason (optional)" style={{ flex: '1 1 200px', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13, fontFamily: 'inherit' }} />
        </div>
        {results.map(p => (
          <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 12, padding: '6px 0' }}>
            <span style={{ fontWeight: 700 }}>{p.name}</span><span style={{ color: 'var(--ink3)' }}>{p.email}{p.department ? ` · ${p.department}` : ''}</span>
            <button disabled={busy} onClick={() => add(p)} style={{ marginLeft: 'auto', fontSize: 12, border: '1px solid var(--border)', borderRadius: 6, padding: '3px 10px', background: 'transparent', color: 'var(--ink)', cursor: 'pointer' }}>Give access</button>
          </div>
        ))}
        {msg && <div style={{ fontSize: 12, marginTop: 8, color: 'var(--ink)' }}>{msg}</div>}
      </div>
    </div>
  )
}
