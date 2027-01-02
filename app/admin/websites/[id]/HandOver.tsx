'use client'
import { useEffect, useState } from 'react'
import { Button, Card, Input, Toast } from '@/app/components/ui'
import { dim } from '@/app/components/websites/Attention'
import ConfirmDialog from '@/app/components/websites/ConfirmDialog'

/* An approver passes their work on all websites to one person, without an administrator. */
type Person = { id: string; name: string; email: string; department: string | null }
export default function HandOver({ eventId, websites, keeps, onDone }: { eventId: string; websites: { id: string; name: string }[]; keeps: 'all' | 'look' | null; onDone: () => void }) {
  const [q, setQ] = useState(''), [found, setFound] = useState<Person[]>([]), [to, setTo] = useState<Person | null>(null), [busy, setBusy] = useState(false), [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null), word = q.trim()
  useEffect(() => {
    if (word.length < 2) return
    let live = true
    const t = setTimeout(() => { fetch(`/api/events/website-admin/staff-search?event_id=${eventId}&q=${encodeURIComponent(word)}`).then(r => r.json()).then(d => { if (live) setFound(d.staff ?? []) }).catch(() => {}) }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [word, eventId])
  async function go() {
    const p = to!; setTo(null); setBusy(true)
    const r = await fetch(`/api/events/website-admin/approvers?event_id=${eventId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hand_over_to: p.id }) }).catch(() => null), d = await r?.json().catch(() => null)
    setBusy(false); setToast({ text: r?.ok ? d.message : d?.error ?? 'The handover did not go through. Try again.', type: r?.ok ? 'success' : 'error' }); if (r?.ok) { setQ(''); setFound([]) } onDone()
  }
  return (
    <Card padded>
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      <div style={{ fontWeight: 700 }}>Hand over your role</div>
      <div style={{ ...dim, margin: '4px 0 10px' }}>Somebody else takes over your websites: {websites.map(w => w.name).join(', ')}.</div>
      <Input aria-label="Person who takes over" placeholder="Search staff by name or email…" value={q} onChange={e => setQ(e.target.value)} />
      {word.length >= 2 && found.map(p => <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', fontSize: 13 }}><div style={{ flex: 1 }}>{p.name} <span style={{ color: 'var(--ink3)' }}>{p.email}{p.department ? ` · ${p.department}` : ''}</span></div><Button variant="teal" disabled={busy} onClick={() => setTo(p)}>Hand over</Button></div>)}
      {to && <ConfirmDialog title={`Hand over to ${to.name}?`} effects={[`${to.name} approves changes on ${websites.length === 1 ? websites[0].name : `all ${websites.length} websites`} and is told about problems where you were.`, `${to.name} can also add and remove approvers, and decide who may edit the code of these websites.`, keeps === 'all' ? 'You are an administrator, so you can still open and change everything.' : keeps === 'look' ? 'You no longer approve changes. You can still open these websites and send in changes, because you have that right separately.' : `You lose all access to ${websites.length === 1 ? 'this website' : 'these websites'}, and Websites leaves your menu. Only ${to.name} or another approver can give it back.`]} note="Not included: GitHub, group email addresses and your open tasks. Pass those on yourself." action="Hand over" onConfirm={() => void go()} onCancel={() => setTo(null)} />}
    </Card>)
}
