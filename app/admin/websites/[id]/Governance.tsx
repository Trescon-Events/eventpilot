'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Button, Input, Badge, Toast } from '@/app/components/ui'
import ConfirmDialog from '@/app/components/websites/ConfirmDialog'
import HandOver from './HandOver'
import Recipients from './Recipients'

/* The Governance pages of one website: Access (who approves publishing for THIS website, who is told about problems), Activity (every change, with who made it) and History (saved versions). */
type Approver = { id: string; staff_id: string; created_at: string; staff: { name: string; email: string; department: string | null } | null }
type Person = { id: string; name: string; email: string; department: string | null }
type Audit = { id: number; actor_name: string | null; action: string; target_type: string | null; target_id: string | null; note: string | null; created_at: string }
type Version = { id: string; kind: string; note: string | null; status: string; created_at: string; published_at: string | null; restored_from: string | null }

const statusColor = (s: string) => s === 'pass' || s === 'verified' || s === 'published' ? 'teal' : s === 'fail' || s === 'error' || s === 'rejected' ? 'red' : s === 'warn' || s === 'pending' || s === 'connected_unverified' ? 'amber' : 'grey'
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const label = (s: string) => s.replace(/_/g, ' ')

export default function Governance({ eventId, mayManage, show }: { eventId: string; mayManage: boolean; show: 'access' | 'activity' | 'history' }) {
  const [approvers, setApprovers] = useState<Approver[]>([]), [got, setGot] = useState<'no' | 'yes' | 'failed'>('no')
  const [mine, setMine] = useState<{ id: string; name: string }[] | null>(null)
  const [keeps, setKeeps] = useState<'all' | 'look' | null>(null), [adding, setAdding] = useState<Person | null>(null)
  const [audit, setAudit] = useState<Audit[]>([])
  const [versions, setVersions] = useState<Version[]>([])
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Person[]>([])
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)

  const [reload, setReload] = useState(0)
  const load = useCallback(() => setReload(n => n + 1), [])
  useEffect(() => {
    let live = true
    Promise.all([
      fetch(`/api/events/website-admin/approvers?event_id=${eventId}`).then(r => r.json()),
      fetch(`/api/events/website-admin/activity?event_id=${eventId}`).then(r => r.json()),
    ]).then(([b, c]) => {
      if (!live) return
      setGot(Array.isArray(b.approvers) ? 'yes' : 'failed'); setApprovers(b.approvers ?? []); setMine(b.mine ?? null); setKeeps(b.keeps ?? null)
      setAudit(c.audit ?? [])
      setVersions(c.versions ?? [])
    }).catch(() => { if (live) setGot('failed') })
    return () => { live = false }
  }, [eventId, reload])

  useEffect(() => {
    if (q.trim().length < 2) return
    let live = true
    const t = setTimeout(async () => {
      const r = await fetch(`/api/events/website-admin/staff-search?event_id=${eventId}&q=${encodeURIComponent(q.trim())}`).then(x => x.json()).catch(() => ({}))
      if (live) setFound(r.staff ?? [])
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, eventId])
  const shownPeople = q.trim().length >= 2 ? found : []

  async function addApprover(p: Person) {
    setAdding(null)
    const r = await fetch(`/api/events/website-admin/approvers?event_id=${eventId}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ staff_id: p.id }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setToast({ text: j.error ?? 'Could not add.', type: 'error' }); return }
    setToast({ text: `${p.name} can now put changes live on this website.`, type: 'success' }); setQ(''); setFound([]); load()
  }
  async function removeApprover(a: Approver) {
    const r = await fetch(`/api/events/website-admin/approvers?event_id=${eventId}&staff_id=${a.staff_id}`, { method: 'DELETE' })
    if (!r.ok) { const j = await r.json().catch(() => ({})); setToast({ text: j.error ?? 'Could not remove. Try again.', type: 'error' }); return }
    setToast({ text: `${a.staff?.name ?? 'Person'} removed as approver.`, type: 'success' }); load()
  }

  return (
    <>
      {show === 'access' && (
          <div style={{ display: 'grid', gap: '16px', maxWidth: '760px' }}>
            <Recipients eventId={eventId} mayManage={mayManage} />
            <Card padded>
              <div style={{ fontWeight: 700, marginBottom: '4px' }}>Who puts changes live on this website</div>
              <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '12px' }}>The approvers of this website and administrators change tracking, the cookie banner and redirects themselves: it goes live when they confirm it. {mayManage ? 'What an editor changes there waits for one of them.' : 'You are an editor, so your changes there go to one of them first.'} Nobody can change the wording of the cookie banner or the policies here. Approvers can add and remove each other here, but one always stays. An approver can also decide who may edit the website’s code.</div>
              {approvers.length === 0 && got !== 'yes' && <div style={{ fontSize: '13px', marginBottom: '10px' }}>{got === 'no' ? 'Loading…' : 'The list could not be loaded. Reload the page.'}</div>}
              {approvers.length === 0 && got === 'yes' && <div style={{ fontSize: '13px', marginBottom: '10px' }}><Badge color="amber">No approver set</Badge> Only administrators can put changes live until you add one.</div>}
              {approvers.map(a => (
                <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 0', borderBottom: '1px solid var(--border-light)' }}>
                  <div style={{ flex: 1 }}><strong>{a.staff?.name ?? 'Unknown'}</strong> <span style={{ color: 'var(--ink3)', fontSize: '12px' }}>{a.staff?.email} {a.staff?.department ? `· ${a.staff.department}` : ''}</span></div>
                  {mayManage && <Button variant="ghost" onClick={() => removeApprover(a)}>Remove</Button>}
                </div>))}
              {mayManage ? (
                <div style={{ marginTop: '14px' }}>
                  <Input placeholder="Search staff by name or email…" value={q} onChange={e => setQ(e.target.value)} />
                  {shownPeople.map(p => (
                    <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 0' }}>
                      <div style={{ flex: 1 }}>{p.name} <span style={{ color: 'var(--ink3)', fontSize: '12px' }}>{p.email}{p.department ? ` · ${p.department}` : ''}</span></div>
                      <Button variant="teal" onClick={() => setAdding(p)} disabled={approvers.some(a => a.staff_id === p.id)}>{approvers.some(a => a.staff_id === p.id) ? 'Already added' : 'Make approver'}</Button>
                    </div>))}
                </div>
              ) : <div style={{ marginTop: '10px', fontSize: '12px', color: 'var(--ink3)' }}>Only the approvers of this website and administrators can change approvers.</div>}
            </Card>
            {adding && <ConfirmDialog title={`Make ${adding.name} an approver of this website?`} effects={[`${adding.name} can change the settings of this website, without anybody else’s approval, and decides about changes of editors.`, `${adding.name} can add and remove approvers.`, `${adding.name} can also decide who may edit the website’s code.`]} action="Make approver" onConfirm={() => void addApprover(adding)} onCancel={() => setAdding(null)} />}
            {!!mine?.length && <HandOver eventId={eventId} websites={mine} keeps={keeps} onDone={load} />}
            <Card padded><div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Who may <em>use</em> Website Admin at all (marketing and web dev staff) is set in this module&apos;s access settings; approvers get in automatically.</div></Card>
          </div>
        )}
      {show === 'activity' && (
          <Card padded style={{ maxWidth: '900px' }}>
            {audit.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>No changes recorded yet.</div> : audit.map(a => (
              <div key={a.id} style={{ display: 'flex', gap: '12px', fontSize: '13px', padding: '6px 0', borderBottom: '1px solid var(--border-light)' }}>
                <span style={{ color: 'var(--ink3)', minWidth: '150px' }}>{when(a.created_at)}</span><strong style={{ minWidth: '130px' }}>{a.actor_name ?? 'System'}</strong><span>{label(a.action)}{a.note ? ` — ${a.note}` : ''}</span>
              </div>))}
          </Card>
        )}
      {show === 'history' && (
          <Card padded style={{ maxWidth: '900px' }}>
            <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '10px' }}>Every published change is saved in full. To go back to an earlier version, open the tool it belongs to (for example SEO or Tracking) and restore it there. A restore is recorded as a new change, so it can be undone too.</div>
            {versions.length === 0 ? <div style={{ fontSize: '13px' }}>Nothing published through Website Admin yet. Versions appear here as soon as the first tool (tracking, banners, SEO or rosters) publishes.</div> : versions.map(v => (
              <div key={v.id} style={{ display: 'flex', gap: '12px', alignItems: 'center', fontSize: '13px', padding: '6px 0', borderBottom: '1px solid var(--border-light)' }}>
                <span style={{ color: 'var(--ink3)', minWidth: '150px' }}>{when(v.published_at ?? v.created_at)}</span><Badge color={statusColor(v.status)}>{v.status}</Badge><strong style={{ minWidth: '90px' }}>{label(v.kind)}</strong><span style={{ flex: 1 }}>{v.note ?? ''}{v.restored_from ? ' (a restore)' : ''}</span>
              </div>))}
          </Card>
        )}
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
    </>
  )
}
