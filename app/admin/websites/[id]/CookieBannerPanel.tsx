'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card, Toast } from '@/app/components/ui'
import { dim } from '@/app/components/websites/Attention'
import { deciders, PutLiveDialog, WaitingCard } from '@/app/components/websites/PutLive'
import { bannerChanges } from '@/app/lib/website-admin/setting-changes'

/* The shared cookie banner of a website that sits on a series domain (worldaishow.com/…). Approvers switch it on or off themselves, editors send that to one of them; the domain's router follows
   within about five minutes. The wording is the same for every website of the series and is not edited here. */
type State = { canApprove: boolean; approvers: string[]; available: boolean; on: boolean; liveId: string | null; pending: null | { id: string; on: boolean; by: string; createdAt: string } }
const URL = '/api/events/website-admin/site-banner'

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
      {p && <WaitingCard waits={{ id: p.id, by: p.by, created_at: p.createdAt, changes: p.on === st.on ? [] : bannerChanges(p.on) }} canApprove={st.canApprove} approvers={st.approvers} busy={busy} onApprove={() => send({ action: 'publish', version_id: p.id }, 'Done.')} onReject={() => send({ action: 'reject', version_id: p.id }, 'Rejected. Nothing changed on the website.')} />}
      <Card padded>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Cookie banner</div><Badge color={st.on ? 'teal' : 'grey'}>{st.on ? 'on' : 'off'}</Badge><div style={{ flex: 1 }} />
          {!p && <Button variant={st.on ? 'ghost' : 'teal'} disabled={busy} onClick={() => setAsking(true)}>{st.on ? 'Switch off' : 'Switch on'}</Button>}
        </div>
        <div style={{ ...dim, marginTop: 6 }}>Visitors of {site} are asked about cookies, with Accept all and Preferences. Google Analytics and the advertising tags load only after they accept. The wording is the same on every website of the series and can’t be changed here.</div>
        <div style={{ ...dim, marginTop: 6 }}>{st.canApprove ? 'You switch it on or off yourself. You see what changes first.' : `You can ask for a change; ${deciders(st.approvers)} decides.`}</div>
        {!st.on && edition && <div style={{ ...dim, marginTop: 6 }}>While it is off, this website has no visits in the daily email.</div>}
      </Card>
      {asking && <PutLiveDialog live={st.canApprove} title={`Switch ${st.on ? 'off' : 'on'} the cookie banner of ${site}?`} changes={bannerChanges(!st.on)} action={st.canApprove ? `Switch it ${st.on ? 'off' : 'on'}` : undefined} note={st.canApprove ? 'The website follows within about five minutes. You can switch it back at any time.' : `Nothing changes until ${deciders(st.approvers)} approves it. EventPilot does not message them.`} onConfirm={() => void send({ action: 'submit', on: !st.on, base: st.liveId, live: st.canApprove }, 'Done.')} onCancel={() => setAsking(false)} />}
    </div>)
}
