'use client'

import { useState } from 'react'
import { Badge, Button } from '@/app/components/ui'

/* The shortlist's approval rounds (same rules as the full session videos): Internal — colleagues, everyone must submit; then Client — the
   event's client approval contacts, the first submission settles it. Either can be marked Not required. Each round covers the shortlisted
   clips that still need it; reviewers answer each clip and submit once. */

type Decision = 'approved' | 'approved_with_comments' | 'changes_requested' | 'rejected'
export type ClipLayer = { state: 'none' | 'in_review' | Decision | 'changed' | 'exempt'; comments: Array<{ name: string; decision: Decision; comment: string | null }> }
export type Approval = {
  clips: Record<string, { internal: ClipLayer; client: ClipLayer; approved: boolean }>
  layers: Record<'internal' | 'client', {
    exempt: { at: string; by: string | null } | null
    round: { id: string; status: string; sent_at: string; sent_by_name: string | null; resolved_by_name: string | null; message: string | null; clips: number; recipients: Array<{ name: string; email: string; status: string; submitted_at: string | null; last_opened_at: string | null }> } | null
    eligible: string[]
  }>
  staff: Array<{ id: string; name: string; email: string }>
  clientContacts: Array<{ id: string; name: string; email: string; is_primary: boolean }>
  defaultReviewerIds: string[]
}

export const STATE_LABEL: Record<ClipLayer['state'], string> = { none: 'Not sent', in_review: 'In review', approved: 'Approved', approved_with_comments: 'Approved with comments', changes_requested: 'Changes requested', rejected: 'Rejected', changed: 'Changed since review', exempt: 'Not required' }
export const STATE_COLOR: Record<ClipLayer['state'], 'teal' | 'amber' | 'red' | 'grey'> = { none: 'grey', in_review: 'amber', approved: 'teal', approved_with_comments: 'teal', changes_requested: 'amber', rejected: 'red', changed: 'amber', exempt: 'grey' }

/** One badge per clip: the furthest it has got. */
export function clipBadge(c: Approval['clips'][string] | undefined): { label: string; color: 'teal' | 'amber' | 'red' | 'grey' } | null {
  if (!c) return null
  if (c.approved) return { label: 'Approved', color: 'teal' }
  for (const [layer, name] of [['client', 'Client'], ['internal', 'Internal']] as const) {
    const s = c[layer].state
    if (s === 'in_review') return { label: `${name} review`, color: 'amber' }
    if (s === 'changes_requested') return { label: `${name}: changes`, color: 'amber' }
    if (s === 'rejected') return { label: `${name}: rejected`, color: 'red' }
    if (s === 'changed') return { label: 'Changed — resend', color: 'amber' }
  }
  return null
}

export default function ShortsApproval({ a, shortlisted, act }: { a: Approval; shortlisted: number; act: (b: Record<string, unknown>) => Promise<unknown> }) {
  return (
    <div style={{ display: 'grid', gap: 12, padding: '14px 16px', border: '1px solid var(--border-light)', borderRadius: 12, background: 'var(--card)' }}>
      <div>
        <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>Approval · {shortlisted} shortlisted clip{shortlisted === 1 ? '' : 's'}</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink3)', lineHeight: 1.5 }}>Shortlist clips with ☆ on each card, then send them for review. Reviewers answer every clip (approve, approve with comments, request changes or reject) and submit once. Internal first, then the client — the same rules as the full session video. A clip edited after its review goes back for review on its own.</div>
      </div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <LayerBox layer="internal" a={a} act={act} people={a.staff.map(s => ({ id: s.id, name: s.name, email: s.email }))} defaults={a.defaultReviewerIds} />
        <LayerBox layer="client" a={a} act={act} people={a.clientContacts.map(c => ({ id: c.id, name: c.name, email: c.email }))} defaults={a.clientContacts.filter(c => c.is_primary).map(c => c.id)} />
      </div>
    </div>
  )
}

function LayerBox({ layer, a, act, people, defaults }: { layer: 'internal' | 'client'; a: Approval; act: (b: Record<string, unknown>) => Promise<unknown>; people: Array<{ id: string; name: string; email: string }>; defaults: string[] }) {
  const L = a.layers[layer]
  const [picking, setPicking] = useState(false)
  const [ids, setIds] = useState<Set<string>>(new Set(defaults))
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [note, setNote] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const title = layer === 'internal' ? 'Internal review' : 'Client approval'
  const rule = layer === 'internal' ? 'Everyone you pick must submit.' : 'The first client contact to submit settles it.'
  const pending = L.round?.status === 'pending'
  const run = async (b: Record<string, unknown>, done?: string) => { setBusy(true); setErr(null); setNote(null); try { const r = await act({ ...b, layer }) as { sent?: number; emailed?: number; clips?: number }; if (done) setNote(done.replace('{n}', String(r?.clips ?? '')).replace('{p}', String(r?.sent ?? ''))); setPicking(false) } catch (e) { setErr(e instanceof Error ? e.message : 'Failed.') } finally { setBusy(false) } }
  const shown = people.filter(p => !q.trim() || p.name.toLowerCase().includes(q.toLowerCase()) || p.email.toLowerCase().includes(q.toLowerCase()))
  return (
    <div style={{ border: '1px solid var(--border-light)', borderRadius: 10, padding: 12, display: 'grid', gap: 8, alignContent: 'start' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--ink)', flex: 1 }}>{title}</div>
        {L.exempt ? <Badge color="grey">Not required</Badge> : pending ? <Badge color="amber">Out for review</Badge> : L.round ? <Badge color="teal">Last round done</Badge> : null}
      </div>
      <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{rule}</div>
      {L.exempt ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: 'var(--ink2)' }}>
          Marked not required{L.exempt.by ? ` by ${L.exempt.by}` : ''}. <Button variant="ghost" disabled={busy} onClick={() => void run({ action: 'exempt', on: false })}>Undo</Button>
        </div>
      ) : <>
        {L.round && (
          <div style={{ fontSize: 12.5, color: 'var(--ink2)', display: 'grid', gap: 3 }}>
            <div>{pending ? 'Sent' : 'Last round sent'} {new Date(L.round.sent_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{L.round.sent_by_name ? ` by ${L.round.sent_by_name}` : ''} · {L.round.clips} clip{L.round.clips === 1 ? '' : 's'}{L.round.resolved_by_name ? ` · settled by ${L.round.resolved_by_name}` : ''}</div>
            {L.round.recipients.map(r => <div key={r.email} style={{ color: 'var(--ink3)' }}>{r.name} — {r.status === 'submitted' ? 'submitted' : r.last_opened_at ? 'opened, not submitted' : 'not opened yet'}</div>)}
          </div>
        )}
        <div style={{ fontSize: 12.5, color: 'var(--ink2)' }}>
          {L.eligible.length ? <><b>{L.eligible.length}</b> shortlisted clip{L.eligible.length === 1 ? '' : 's'} ready to send{pending ? ' (sending replaces the round that is out)' : ''}.</>
            : layer === 'client' ? 'No clips are ready for the client yet — they need internal approval first (or mark internal Not required).' : 'No shortlisted clips need an internal review right now.'}
        </div>
        {picking ? (
          <div style={{ display: 'grid', gap: 6 }}>
            {people.length > 6 && <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search people…" style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 12.5 }} />}
            <div style={{ maxHeight: 180, overflowY: 'auto', display: 'grid', gap: 3 }}>
              {shown.map(p => (
                <label key={p.id} style={{ fontSize: 12.5, color: 'var(--ink2)', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={ids.has(p.id)} onChange={e => setIds(s => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n })} /> {p.name} <span style={{ color: 'var(--ink4)' }}>{p.email}</span>
                </label>
              ))}
              {!people.length && <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{layer === 'client' ? 'This event has no client approval contacts yet (Integrations → Client Approval).' : 'No colleagues on this event.'}</div>}
            </div>
            <textarea value={message} onChange={e => setMessage(e.target.value)} rows={2} placeholder="A note for the reviewers (optional)" style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 12.5, fontFamily: 'inherit', resize: 'vertical' }} />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Button variant="teal" disabled={busy || !ids.size || !L.eligible.length} onClick={() => void run({ action: 'send_round', ids: [...ids], message }, 'Sent {n} clips to {p} people.')}>{busy ? 'Sending…' : `Send ${L.eligible.length} clip${L.eligible.length === 1 ? '' : 's'}`}</Button>
              <Button variant="ghost" onClick={() => setPicking(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Button variant="teal" disabled={busy || !L.eligible.length} onClick={() => setPicking(true)}>{pending ? 'Send again…' : 'Send for review…'}</Button>
            {pending && <Button variant="ghost" disabled={busy} onClick={() => void run({ action: 'withdraw' }, 'Round withdrawn.')}>Withdraw</Button>}
            <Button variant="ghost" disabled={busy} onClick={() => void run({ action: 'exempt', on: true })}>Not required</Button>
          </div>
        )}
      </>}
      {err && <div style={{ fontSize: 12.5, color: 'var(--red)' }}>{err}</div>}
      {note && <div style={{ fontSize: 12.5, color: 'var(--success)' }}>{note}</div>}
    </div>
  )
}
