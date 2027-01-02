'use client'
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button, Card, SearchableSelect, Toast } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import ConfirmDialog from '@/app/components/websites/ConfirmDialog'
import { CardHead, dim, niceDate, row } from '@/app/components/websites/Attention'
import SetupFlow from '@/app/components/websites/setup/SetupFlow'
import { SETUP_URL } from '@/app/components/websites/setup/useSetup'
import { STEPS } from '@/app/lib/website-admin/setup-flow'

/* "Set up a website": choose the event, then seven steps (components/websites/setup). ?event=<id> opens the setup of that event, also one that was started earlier or by somebody else. */
type Ev = { id: string; name: string; date: string | null; state: 'open' | 'live' | 'new'; step: number; by: string | null; launching: boolean; almost: string }
type Ask = { id: string; series: string; eventId: string; event: string; link: string; by: string | null; at: string; own: boolean }
type Data = { canApprove: boolean; events: Ev[]; requests: Ask[]; series: string[] }

export default function SetUpWebsitePage() { return <Suspense fallback={null}><Inner /></Suspense> }
function Inner() { const id = useSearchParams().get('event'); return id ? <SetupFlow key={id} eventId={id} /> : <Start /> }

function Start() {
  const router = useRouter(), [d, setD] = useState<Data | null>(null), [err, setErr] = useState(''), [chosen, setChosen] = useState(''), [reload, setReload] = useState(0), [busy, setBusy] = useState(false), [asking, setAsking] = useState<Ask | null>(null), [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  useEffect(() => {
    let alive = true
    fetch(SETUP_URL).then(r => r.json()).then(x => { if (!alive) return; if (x.error) setErr(x.error); else { setErr(''); setD(x) } }).catch(() => { if (alive) setErr('Could not load. Reload the page to try again.') })
    return () => { alive = false }
  }, [reload])
  const open = (id: string) => router.push(`/admin/websites/new?event=${id}`)
  async function reject(a: Ask) {
    setAsking(null); setBusy(true); const r = await fetch('/api/events/website-admin/new-website', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series: a.series, action: 'reject', version_id: a.id }) }).catch(() => null), x = await r?.json().catch(() => null)
    setBusy(false); setToast({ text: r?.ok ? a.own ? 'Your request is withdrawn.' : `The request is rejected.${a.by ? ` Tell ${a.by} yourself: EventPilot does not.` : ''}` : x?.error ?? 'That did not work. Try again.', type: r?.ok ? 'success' : 'error' }); setReload(n => n + 1)
  }
  const unfinished = d?.events.filter(e => e.state === 'open') ?? [], rest = d?.events.filter(e => e.state !== 'open' && !d.requests.some(a => a.eventId === e.id)) ?? []
  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      <PageHeader eyebrow="Websites" title="Set up a website" description="Seven short steps, once the website is published. Nothing changes on the website before the last one." />
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {err && <Card padded>{err}</Card>}{!d && !err && <Card padded>Loading…</Card>}
        {unfinished.length > 0 && <Card padded><CardHead title="Not finished yet" />{unfinished.map((e, n) => <div key={e.id} style={row(n)}>
          <div style={{ flex: 1, minWidth: 240 }}><div style={{ fontWeight: 700 }}>{e.name}</div><div style={dim}>{e.almost ? `${e.almost}.` : e.launching ? 'It was going live when the page was closed. It goes on when you open it.' : `At step ${e.step} of ${STEPS.length}, ${STEPS[Math.min(e.step, STEPS.length) - 1].name}.`}{e.by && ` Started by ${e.by}.`}</div></div>
          <Button variant="solid" onClick={() => open(e.id)}>{d?.canApprove ? 'Continue' : 'Look'}</Button></div>)}</Card>}
        {!!d?.requests.length && <Card padded><CardHead title="Requests" />{d.requests.map((a, n) => <div key={a.id} style={row(n)}>
          <div style={{ flex: 1, minWidth: 240 }}><div style={{ fontWeight: 700 }}>{a.event}</div><div style={dim}>{a.link}. {a.own ? 'Sent by you' : `Asked by ${a.by ?? 'an administrator'}`} on {niceDate(a.at)}.{!d.canApprove && ' An approver continues from here.'}</div></div>
          {d.canApprove && <Button variant="solid" onClick={() => open(a.eventId)}>Open and continue</Button>}{(d.canApprove || a.own) && <Button variant="ghost" disabled={busy} onClick={() => (a.own ? void reject(a) : setAsking(a))}>{a.own ? 'Withdraw' : 'Reject'}</Button>}</div>)}</Card>}
        {d && <Card padded style={{ overflow: 'visible' }}><CardHead title="Which event is the website for?" /><div style={dim}>From the Staff Portal. Is an event missing? Add it there first.</div>
          <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}><div style={{ flex: '1 1 320px' }}><SearchableSelect ariaLabel="Event" options={rest.map(e => ({ id: e.id, label: e.name, sublabel: `${niceDate(e.date)}${e.state === 'live' ? ', already in EventPilot' : ''}` }))} value={chosen} onChange={setChosen} placeholder="Choose the event…" /></div><Button variant="solid" disabled={!chosen} onClick={() => open(chosen)}>Start</Button></div>
          <div style={{ ...dim, marginTop: 10 }}>This is for websites of {d.series.join(', ')}. A website with an address of its own, such as Dubai FinTech Summit, is added by an administrator.</div></Card>}
      </div>
      {asking && <ConfirmDialog title={`Reject the request for ${asking.event}?`} effects={['The request leaves this list. Nothing is set up, and nothing changes on the website.', `EventPilot does not tell ${asking.by ?? 'the sender'}. Tell them yourself.`, 'They can send a new request at any time.']} action="Reject the request" onConfirm={() => void reject(asking)} onCancel={() => setAsking(null)} />}
    </div>)
}
