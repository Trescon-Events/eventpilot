'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Button, Toast } from '@/app/components/ui'

/* Website admins who are told about problems on THIS site (new guideline issues from the daily content check). Several people per site; its approvers choose them by name. */
type Person = { id: string; name: string; email: string; department: string | null }
type Rec = { id: string; staff_id: string; staff: { name: string; email: string; department: string | null } | null }

export default function Recipients({ eventId, mayManage }: { eventId: string; mayManage: boolean }) {
  const [list, setList] = useState<Rec[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Person[]>([])
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/recipients?event_id=${eventId}`).then(r => r.json()).then(d => { if (live) { setFailed(!Array.isArray(d.recipients)); if (Array.isArray(d.recipients)) setList(d.recipients) } }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [eventId, reload])
  useEffect(() => {
    if (q.trim().length < 2) { const t = setTimeout(() => setFound([]), 0); return () => clearTimeout(t) }
    const t = setTimeout(() => { fetch(`/api/events/website-admin/staff-search?event_id=${eventId}&q=${encodeURIComponent(q.trim())}`).then(r => r.json()).then(d => setFound(d.staff ?? [])).catch(() => {}) }, 250)
    return () => clearTimeout(t)
  }, [q, eventId])

  async function add(p: Person) {
    const r = await fetch(`/api/events/website-admin/recipients?event_id=${eventId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staff_id: p.id }) })
    const d = await r.json().catch(() => ({}))
    setToast({ text: r.ok ? `${p.name} will be told about website problems.` : (d.error ?? 'Failed.'), type: r.ok ? 'success' : 'error' })
    if (r.ok) { setQ(''); setFound([]); refresh() }
  }
  async function remove(r0: Rec) {
    const r = await fetch(`/api/events/website-admin/recipients?event_id=${eventId}&staff_id=${r0.staff_id}`, { method: 'DELETE' })
    const d = await r.json().catch(() => ({}))
    setToast({ text: r.ok ? `${r0.staff?.name ?? 'Person'} removed.` : (d.error ?? 'Could not remove. Try again.'), type: r.ok ? 'success' : 'error' }); if (r.ok) refresh()
  }
  return (
    <Card padded>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <div style={{ fontWeight: 700 }}>Who is told about website problems</div>
      <div style={{ fontSize: '13px', color: 'var(--ink3)', margin: '4px 0 10px' }}>These people get a notification and an email when the daily content check finds a new guideline issue on this site. Add as many as you want. They don&apos;t need to be approvers.</div>
      {!list?.length && <div style={{ fontSize: '13px', marginBottom: '8px' }}>{failed ? 'The list could not be loaded. Reload the page.' : list ? 'Nobody chosen yet, so nobody is told.' : 'Loading…'}</div>}
      {list?.map(r => (
        <div key={r.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0' }}>
          <strong>{r.staff?.name ?? 'Unknown'}</strong><span style={{ color: 'var(--ink3)' }}>{r.staff?.email} · {r.staff?.department ?? ''}</span>
          {mayManage && <Button variant="ghost" onClick={() => remove(r)}>Remove</Button>}
        </div>))}
      {mayManage && <>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search staff by name or email…" style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px', marginTop: '8px' }} />
        {found.map(p => <div key={p.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '6px 0' }}><span><strong>{p.name}</strong> <span style={{ color: 'var(--ink3)' }}>{p.email} · {p.department ?? ''}</span></span><Button variant="teal" onClick={() => add(p)}>Add</Button></div>)}
      </>}
    </Card>
  )
}
