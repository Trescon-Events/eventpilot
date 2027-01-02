'use client'
import { Badge, Button, Card } from '@/app/components/ui'
import { shortList } from '@/app/lib/website-admin/setting-changes'
import { dim } from './Attention'
import ConfirmDialog from './ConfirmDialog'

/* Saving a setting of a website. Approvers and administrators put it live themselves after a short look at what changes; what an editor saves goes to one of them. The server decides by role, these parts only show it. */
export type Waits = { id: string; by: string; note?: string | null; created_at: string; changes: string[] }
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
/** "Fouzan or Lohith", for editors: who decides. */
export const deciders = (names: string[]) => (names.length ? names.join(' or ') : 'an administrator')

const List = ({ items }: { items: string[] }) => <ul style={{ margin: 0, paddingLeft: 20, listStyle: 'disc', fontSize: 13.5, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>

/** A change that waits is always the first thing on the page, with everything it would do. */
export function WaitingCard({ waits, canApprove, approvers, busy, dirty, onApprove, onReject }: { waits: Waits; canApprove: boolean; approvers: string[]; busy: boolean; dirty?: boolean; onApprove: () => void; onReject: () => void }) {
  return (
    <Card padded color="amber">
      <div style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><div style={{ fontWeight: 800, fontSize: 15 }}>A change by {waits.by} is waiting</div><Badge color="amber">waiting for approval</Badge></div>
        <div style={dim}>Sent {when(waits.created_at)}{waits.note ? `: ${waits.note}` : ''}. {waits.changes.length ? 'It would change:' : 'It is the same as what is live now.'}</div>
        {waits.changes.length > 0 && <List items={shortList(waits.changes, 40)} />}
        {canApprove
          ? <><div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><Button variant="teal" disabled={busy} onClick={onApprove}>Put this change live</Button><Button variant="ghost" disabled={busy} onClick={onReject}>Reject</Button></div>
            <div style={dim}>Nothing else can be saved here until you decide. EventPilot does not tell {waits.by} what you decided.{dirty ? ' Putting it live drops your own unsaved edits on this page, because you started them before it.' : ''}</div></>
          : <div style={dim}>{deciders(approvers)} decides about it. Until then, nothing else can be saved here.</div>}
      </div>
    </Card>)
}

/** The short look before something goes live, or before it is sent to an approver. notes = what could not be checked. */
export function PutLiveDialog({ title, changes, note, notes, live = true, onConfirm, onCancel, action }: { title: string; changes: string[]; note: React.ReactNode; notes?: string[]; live?: boolean; onConfirm: () => void; onCancel: () => void; action?: string }) {
  return <ConfirmDialog calm={live ? 'live' : 'send'} title={title} effects={shortList(changes)} note={<>{notes?.map(n => <span key={n} style={{ display: 'block', color: 'var(--amber)', marginBottom: 6, overflowWrap: 'anywhere' }}>{n}</span>)}{note}</>} action={action ?? (live ? 'Put it live' : 'Send to an approver')} onConfirm={onConfirm} onCancel={onCancel} />
}

const SEO = '/api/events/website-admin/seo-editor'
export type Preview = { changes: string[]; notes: string[]; direct: boolean }
/** What a change of the SEO settings would do. The server looks it up on the live website, and refuses here what it would refuse when saving. */
export async function previewSeo(eventId: string, body: { base: string | null; settings?: unknown; version_id?: string }): Promise<Preview | { error: string }> {
  const r = await fetch(SEO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'preview', ...body }) }).catch(() => null), d = await r?.json().catch(() => null)
  return r?.ok && d ? d : { error: d?.error ?? 'EventPilot did not answer. Try again.' }
}
/** Why something was not saved: it stays on the page, because it says what to do. */
export const Refused = ({ text }: { text: string }) => (text ? <div role="alert" style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--amber)', marginTop: 10, overflowWrap: 'anywhere' }}>{text}</div> : null)
