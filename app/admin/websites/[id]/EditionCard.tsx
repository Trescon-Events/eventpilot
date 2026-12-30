'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Button, Badge, Toast } from '@/app/components/ui'

/* Which event workspace this website currently serves. Reference documents, figures and the Website link inside the event workspace follow it. Rollover = change it (platform admin). */
type Info = { currentEventId: string; canChange: boolean; columnReady: boolean; events: { id: string; name: string; date: string | null }[] }
const sel: React.CSSProperties = { padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px', minWidth: '260px' }

export default function EditionCard({ siteId }: { siteId: string }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/edition?event_id=${siteId}`).then(r => r.json()).then(d => { if (alive && !d.error) { setInfo(d); setPick(d.currentEventId) } }).catch(() => {})
    return () => { alive = false }
  }, [siteId, reload])
  if (!info) return null
  const cur = info.events.find(e => e.id === info.currentEventId)
  async function save() {
    setBusy(true)
    const r = await fetch('/api/events/website-admin/edition', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: siteId, current_event_id: pick }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setToast({ text: r.ok ? 'Current edition changed.' : (d.error ?? 'Something went wrong.'), type: r.ok ? 'success' : 'error' })
    if (r.ok) setReload(n => n + 1)
  }
  return (
    <Card padded>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <div style={{ fontWeight: 800, fontSize: 15 }}>Current edition</div>
      <div style={{ fontSize: '13px', color: 'var(--ink3)', margin: '4px 0 10px', lineHeight: 1.6 }}>
        This website now belongs to <b>{cur?.name ?? 'unknown'}</b>. Its reference documents and figures are used for the website. When the event is over, start the next edition under <Link href="/admin/websites/post-event" style={{ color: 'var(--teal)', fontWeight: 700 }}>Post-event</Link>. History, versions and connections stay with the website.
        {!info.columnReady && <div style={{ marginTop: '6px' }}><Badge color="amber">not active yet</Badge> The database change for editions has not been applied, so this is read-only for now.</div>}
      </div>
      {info.canChange && info.columnReady && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <select style={sel} value={pick} onChange={e => setPick(e.target.value)}>{info.events.map(e => <option key={e.id} value={e.id}>{e.name}{e.date ? ` (${e.date})` : ''}</option>)}</select>
          <Button variant="teal" disabled={busy || pick === info.currentEventId} onClick={save}>{busy ? 'Saving…' : 'Make this the current edition'}</Button>
        </div>)}
    </Card>
  )
}
