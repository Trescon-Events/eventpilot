'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card, Toast } from '@/app/components/ui'
import { CardHead, dim } from '@/app/components/websites/Attention'

/* The shared cookie banner of a website that sits on a series domain (worldaishow.com/…). Anyone who works on the website asks for it to be switched on or off, an approver approves; the domain's router follows
   within about five minutes. The wording is the same for every website of the series and is not edited here. */
type State = { canApprove: boolean; available: boolean; on: boolean; pending: null | { id: string; on: boolean; createdAt: string } }
const URL = '/api/events/website-admin/site-banner'
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function CookieBannerPanel({ eventId, siteUrl }: { eventId: string; siteUrl: string }) {
  const [st, setSt] = useState<State | null>(null), [err, setErr] = useState(''), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [reload, setReload] = useState(0)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const refresh = useCallback(() => setReload(n => n + 1), [])
  useEffect(() => {
    let alive = true
    fetch(`${URL}?event_id=${eventId}`).then(r => r.json()).then(d => { if (!alive) return; if (d.error) setErr(d.error); else setSt(d) }).catch(() => { if (alive) setErr('Could not load. Reload the page to try again.') })
    return () => { alive = false }
  }, [eventId, reload])

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true)
    const r = await fetch(URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...body }) }).catch(() => null)
    const d = await r?.json().catch(() => ({})) ?? {}
    setBusy(false); setAsking(false)
    setToast({ text: r?.ok ? (d.message ?? done) : (d.error ?? 'Something went wrong. Try again.'), type: r?.ok ? 'success' : 'error' })
    refresh()
  }

  if (err) return <Card padded>{err}</Card>
  if (!st) return <Card padded>Loading…</Card>
  const site = siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''), edition = site.includes('/'), p = st.pending   // the series page itself counted visits before it had the banner
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      {p && <Card padded>
        <CardHead title="Waiting for approval" />
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Badge color="amber">{p.on ? 'Switch on' : 'Switch off'}</Badge>
          <div style={{ ...dim, flex: '1 1 220px' }}>Cookie banner and tracking on {site}. Asked for on {when(p.createdAt)}.{!st.canApprove && ' An approver of this website has to approve it.'}</div>
          {st.canApprove && <><Button variant="teal" disabled={busy} onClick={() => send({ action: 'publish', version_id: p.id }, 'Approved.')}>{busy ? 'Saving…' : 'Approve'}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => send({ action: 'reject', version_id: p.id }, 'Rejected. Nothing changed on the website.')}>Reject</Button></>}
        </div>
      </Card>}
      <Card padded>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Cookie banner</div><Badge color={st.on ? 'teal' : 'grey'}>{st.on ? 'on' : 'off'}</Badge><div style={{ flex: 1 }} />
          {!p && !asking && <Button variant={st.on ? 'ghost' : 'teal'} disabled={busy} onClick={() => setAsking(true)}>{st.on ? 'Switch off' : 'Switch on'}</Button>}
        </div>
        <div style={{ ...dim, marginTop: 6 }}>Visitors of {site} are asked about cookies, with Accept all and Preferences. Google Analytics and the advertising tags load only after they accept. The wording is the same on every website of the series.</div>
        {!st.on && edition && <div style={{ ...dim, marginTop: 6 }}>While it is off, this website has no visits in the daily email.</div>}
        {asking && <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border-light)', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ ...dim, flex: '1 1 260px' }}>{st.on ? 'The banner disappears and visits are no longer counted.' : 'After approval, every visitor who has not chosen yet sees the banner.'} The website follows about five minutes after approval.</span>
          <Button variant={st.on ? 'red' : 'teal'} disabled={busy} onClick={() => send({ action: 'submit', on: !st.on }, 'Sent for approval.')}>{busy ? 'Sending…' : 'Send for approval'}</Button><Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
        </div>}
      </Card>
    </div>)
}
