'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Badge, Button } from '@/app/components/ui'
import { notify } from '@/app/lib/ui/notify'
import { SPEAKER_STATE } from '@/app/lib/smart-data/speaker-names'
import type { SpeakerRow, SpeakerView } from '@/app/lib/smart-data/speakers'

/* Approved speakers on their way to the Data Research Team. Producers only: this is loaded separately from the cards, and the client's page never uses it. */
export type DrtView = SpeakerView & { maySend: boolean; mayOpen: boolean }
const url = (batchId: string) => `/api/events/speaker-proposals/batches/${batchId}/drt`
export function useDrt(batchId: string, approved: number) {
  const [view, setView] = useState<DrtView | null>(null)
  const load = useCallback(() => fetch(url(batchId)).then(r => (r.ok ? r.json() : null)).then((v: DrtView | null) => setView(v)).catch(() => undefined), [batchId])
  useEffect(() => { if (approved) void load() }, [approved, load])
  return { view: approved ? view : null, load }
}

export function SendSpeakersBar({ batchId, view, canEdit, onSent }: { batchId: string; view: DrtView | null; canEdit: boolean; onSent: () => void }) {
  const [busy, setBusy] = useState(false), [picked, setPicked] = useState<string[]>([]), [err, setErr] = useState('')
  if (!view || !canEdit || !view.speakers.length) return null
  const requests = [...new Map(view.speakers.flatMap(s => s.request ? [[s.request.id, s.request] as const] : [])).values()], choose = view.targets.length > 1
  async function send() {
    setBusy(true); setErr('')
    const r = await fetch(url(batchId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetValues: picked }) }).then(x => x.json()).catch(() => ({ error: 'No connection. Try again.' })) as { sent?: number; already?: number; error?: string }
    setBusy(false)
    if (r.error) setErr(r.error); else notify(`${r.sent} sent to DRT.${r.already ? ` ${r.already} were already with DRT.` : ''}`)
    onSent()
  }
  return (
    <div style={{ margin: '0 0 16px', padding: '12px 16px', border: '1px solid var(--border)', borderRadius: '12px', background: 'var(--card)', display: 'grid', gap: '8px', fontSize: '14px', color: 'var(--ink2)' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: '240px' }}><strong>Contact details</strong><div style={{ fontSize: '13px', color: 'var(--ink3)' }}>{view.unsent ? `${view.unsent} approved ${view.unsent === 1 ? 'speaker is' : 'speakers are'} not with the Data Research Team yet.` : 'Every approved speaker who can be sent is with the Data Research Team.'}{view.mayOpen ? ' You approve the result before it goes to HubSpot.' : ' The result is approved before it goes to HubSpot, and shows here when it is ready.'}</div></div>
        {view.unsent > 0 && <Button variant="lime" disabled={busy || !view.maySend || (choose && !picked.length)} onClick={() => void send()}>{busy ? 'Sending…' : `Send approved speakers to DRT (${view.unsent})`}</Button>}
      </div>
      {view.unsent > 0 && choose && <div style={{ display: 'flex', gap: '6px 14px', flexWrap: 'wrap' }}><span>Speaker Target, choose one or more:</span>{view.targets.map(t => <label key={t.id}><input type="checkbox" checked={picked.includes(t.id)} onChange={e => setPicked(e.target.checked ? [...picked, t.id] : picked.filter(x => x !== t.id))} /> {t.label}</label>)}</div>}
      {view.unsent > 0 && !view.maySend && <div style={{ fontSize: '13px' }}>Only a producer assigned to this event, or an owner of this drop with the Requester role in Smart Data, can send them.</div>}
      {view.unusable.length > 0 && <div style={{ fontSize: '13px' }}>Cannot be sent yet, because a LinkedIn link, or a full name with an organisation, is needed: {view.unusable.join(', ')}.</div>}
      {requests.length > 0 && view.mayOpen && <div style={{ fontSize: '13px' }}>{requests.map(r => <Link key={r.id} href={`/smart-data/requests/${r.id}`} style={{ marginRight: '12px' }}>Open data request {r.number}</Link>)}</div>}
      {err && <div role="alert" style={{ fontSize: '13px', color: 'var(--red)' }}>{err}</div>}
    </div>
  )
}
export function SpeakerDrtLine({ row }: { row: SpeakerRow | undefined }) {
  if (!row) return null
  return <div style={{ marginBottom: '8px', fontSize: '13px', display: 'grid', gap: '3px' }}><div><Badge color={row.state === 'ready' ? 'teal' : row.state === 'with_drt' ? 'purple' : row.state === 'not_found' ? 'amber' : 'grey'}>{SPEAKER_STATE[row.state]}</Badge></div>
    {row.email && <div style={{ overflowWrap: 'anywhere' }}>{[row.email, ...(row.phones ?? [])].join(' · ')}</div>}</div>
}
