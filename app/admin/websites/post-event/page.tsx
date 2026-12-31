'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Input, SearchableSelect, Toast } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { CardHead, dim, niceDate, row } from '@/app/components/websites/Attention'
import ConfirmDialog from '@/app/components/websites/ConfirmDialog'
import StepProgress, { type Step } from '@/app/components/websites/StepProgress'

/* Post-event: archives a finished edition at its own address and leaves the website as the starting point of the next edition.
   Three confirmations (tick, warning, type the address), then real progress step by step until the archive is online. */
type Arch = { at: string; label: string; made_at: string }
type Site = { id: string; title: string; domain: string; base: string; canArchive: boolean; event: { id: string; name: string; date: string | null; finished: boolean } | null; alreadyArchived: boolean; suggestion: string; archives: Arch[]; removed: { at: string; label: string }[]; next: { id: string; name: string; date: string | null }[] }
type Data = { isAdmin: boolean; key: { configured: boolean; updatedAt: string | null; updatedByName: string | null }; websites: Site[] }
const api = '/api/events/website-admin/post-event'
const LATER = 'later'
const call = async (body: object) => {
  const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null), x = await r?.json().catch(() => null) as { error?: string; message?: string; at?: string; origin?: string; live?: boolean } | null
  if (!r?.ok || !x) throw new Error(x?.error ?? 'EventPilot did not answer. Reload the page to see how far it got.')
  return x
}
type Job = { siteId: string; title: string; url: string; steps: Step[]; started: number; ended: number | null; online: boolean | null }
const ONLINE_WAIT = 10 * 60_000

function ArchiveLine({ s, a, n, act, busy }: { s: Site; a: Arch; n: number; act: (b: object) => void; busy: boolean }) {
  const [live, setLive] = useState<boolean | null>(null); const [ask, setAsk] = useState(false)
  useEffect(() => {
    let alive = true, t: ReturnType<typeof setTimeout> | undefined, tries = 0
    const look = () => fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'check', event_id: s.id, at: a.at }) }).then(r => r.json()).then(d => { if (!alive) return; setLive(!!d.live); if (!d.live && ++tries < 16) t = setTimeout(look, 30_000) }).catch(() => {})
    void look()
    return () => { alive = false; clearTimeout(t) }
  }, [s.id, a.at])
  return (
    <div style={row(n)}>
      <div style={{ flex: 1, minWidth: 220 }}><a href={`https://${s.domain}${a.at}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, color: 'var(--teal)' }}>{s.domain}{a.at} ↗</a><div style={dim}>{a.label} · archived {niceDate(a.made_at)}</div></div>
      <Badge color={live ? 'teal' : live === null ? 'grey' : 'amber'}>{live ? 'online' : live === null ? 'checking' : 'not online yet'}</Badge>
      {s.canArchive && <Button variant="ghost" disabled={busy} onClick={() => setAsk(true)}>Remove</Button>}
      {ask && <ConfirmDialog title={`Take the archive ${s.domain}${a.at} offline?`} action="Take it offline" typeThis={a.at.split('/').at(-2)}
        effects={[<><b>{s.domain}{a.at}</b> stops working for visitors within about five minutes. Links to it from Google, emails and other websites lead to the series page.</>, <><b>{s.domain}{s.base}</b> is not changed.</>]}
        note="The saved version is kept. You can put the archive back later on this page." onCancel={() => setAsk(false)} onConfirm={() => { setAsk(false); act({ action: 'remove', event_id: s.id, at: a.at }) }} />}
    </div>)
}

function Edition({ s, ready, act, archive, busy }: { s: Site; ready: boolean; act: (b: object) => void; archive: (s: Site, address: string, next: Site['next'][number] | null) => void; busy: boolean }) {
  const [open, setOpen] = useState(false); const [address, setAddress] = useState(`${s.domain}${s.suggestion}`); const [next, setNext] = useState(''); const [sure, setSure] = useState(false); const [ask, setAsk] = useState<'' | 'archive' | 'next'>('')
  const clean = address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, ''), chosen = s.next.find(e => e.id === next) ?? null
  const options = [...s.next.map(e => ({ id: e.id, label: e.name, sublabel: niceDate(e.date) })), { id: LATER, label: 'Not in the list yet: choose later' }]
  return (
    <Card padded style={{ overflow: 'visible' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}><div style={{ fontWeight: 800, fontSize: 15 }}>{s.title}</div><div style={dim}>{s.event?.name ?? 'No event set'} · {niceDate(s.event?.date ?? null)}</div></div>
        <Badge color={s.alreadyArchived ? 'teal' : s.event?.finished ? 'amber' : 'grey'}>{s.alreadyArchived ? 'archived' : s.event?.finished ? 'event finished' : s.event?.date ? 'not finished yet' : 'date unknown'}</Badge>
        {s.canArchive && !s.alreadyArchived && !open && <Button variant={s.event?.finished ? 'teal' : 'ghost'} disabled={!ready || !s.event} onClick={() => setOpen(true)}>Archive this edition</Button>}
      </div>
      {!s.canArchive && !s.alreadyArchived && <div style={{ ...dim, marginTop: 6 }}>Only an approver of this website can archive it.</div>}

      {s.alreadyArchived && s.canArchive && <div style={{ display: 'grid', gap: 8, marginTop: 12, maxWidth: 480 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>Which event comes next?</div><div style={dim}>The edition is archived, but the website still belongs to the finished event.</div>
        <SearchableSelect options={options.slice(0, -1)} value={next} onChange={setNext} placeholder="Choose the next event…" />
        <div><Button variant="teal" disabled={busy || !next} onClick={() => setAsk('next')}>Start the next edition</Button></div>
        {ask === 'next' && chosen && <ConfirmDialog title={`Move ${s.title} to ${chosen.name}?`} action="Start the next edition" effects={[<>In EventPilot, the website belongs to <b>{chosen.name}</b> from now on.</>, <>The visitors see no change.</>]} onCancel={() => setAsk('')} onConfirm={() => { setAsk(''); act({ action: 'set_next', event_id: s.id, next_event_id: next }) }} />}</div>}

      {open && !s.alreadyArchived && <div style={{ display: 'grid', gap: 16, marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border-light)' }}>
        <div style={{ display: 'grid', gap: 6, maxWidth: 480 }}><div style={{ fontWeight: 700, fontSize: 14 }}>1. Address of the archive</div><div style={dim}>Use the year of the edition that has finished.</div><Input aria-label="Address of the archive" value={address} onChange={e => { setAddress(e.target.value); setSure(false) }} placeholder={`${s.domain}${s.base.slice(0, -1)}2027/`} /></div>
        <div style={{ display: 'grid', gap: 6, maxWidth: 480 }}><div style={{ fontWeight: 700, fontSize: 14 }}>2. Next event</div><div style={dim}>From the Staff Portal.</div><SearchableSelect options={options} value={next} onChange={v => { setNext(v); setSure(false) }} placeholder="Choose the next event…" /></div>
        <div style={{ display: 'grid', gap: 6 }}><div style={{ fontWeight: 700, fontSize: 14 }}>3. Check and confirm</div>
          <ul style={{ ...dim, margin: 0, paddingLeft: 18 }}><li><b>{address.replace(/^https?:\/\//, '')}</b> shows the website as it is now, with a bar that says the edition has concluded. Its ticket buttons and forms are switched off.</li><li><b>{s.domain}{s.base}</b> stays as it is and becomes the starting point of the next edition.</li></ul>
          {!s.event?.finished && <div style={{ ...dim, color: 'var(--ink)' }}><Badge color="amber">check</Badge> {s.event?.date ? `This event is dated ${niceDate(s.event.date)}, so it may not have finished.` : 'This event has no date in the Staff Portal, so EventPilot cannot tell whether it has finished.'}</div>}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}><input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /> The event is over and the website is ready to be archived.</label></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Button variant="teal" disabled={busy || !sure || !next || !clean} onClick={() => setAsk('archive')}>Archive and start the next edition</Button><Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button></div>
        {ask === 'archive' && <ConfirmDialog title={`Archive ${s.event?.name ?? s.title}?`} action="Yes, archive this edition" typeThis={clean.split('/').at(-1)}
          effects={[<>The website as it is now is saved and shown to everyone at <b>{clean}</b>, with a bar at the top that says the edition has concluded.</>, <>Ticket buttons and enquiry forms inside the archive are switched off. People see a note that the edition has concluded.</>, <>Later changes to the website do not reach the archive. Finish any last corrections before you continue.</>, chosen ? <>In EventPilot, the website moves to <b>{chosen.name}</b>.</> : <>The website stays with the finished event until you choose the next one.</>, <><b>{s.domain}{s.base}</b> keeps showing the same website until the team changes it.</>]}
          note={<>{!s.event?.finished && <b style={{ color: 'var(--red)' }}>EventPilot cannot confirm that this event is over. </b>}It takes up to ten minutes. You see every step.</>} onCancel={() => setAsk('')} onConfirm={() => { setAsk(''); archive(s, address, chosen) }} />}
      </div>}
      {s.archives.length > 0 && <div style={{ marginTop: 14 }}><CardHead title="Archives" />{s.archives.map((a, n) => <ArchiveLine key={a.at} s={s} a={a} n={n} act={act} busy={busy} />)}</div>}
      {s.canArchive && s.removed.map((a, n) => <div key={a.at} style={row(n)}><div style={{ ...dim, flex: 1, minWidth: 220 }}>{s.domain}{a.at} was taken offline.</div><Button variant="ghost" disabled={busy} onClick={() => act({ action: 'put_back', event_id: s.id, at: a.at })}>Put it back</Button></div>)}
    </Card>)
}

export default function PostEventPage() {
  const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [key, setKey] = useState(''); const [n, setN] = useState(0)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const load = useCallback(() => fetch(api).then(r => r.json()).then(x => { if (x.error) setErr(x.error); else { setErr(''); setD(x) } }).catch(() => setErr('Could not load. Reload the page to try again.')), [])
  useEffect(() => { void load() }, [load])
  const [job, setJob] = useState<Job | null>(null); const [now, setNow] = useState(0); const alive = useRef(true), jobBox = useRef<HTMLDivElement>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const running = !!job && !job.ended, saving = running && job.steps.slice(0, -1).some(x => x.state !== 'done')
  useEffect(() => { if (!running) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [running])
  useEffect(() => { if (!saving) return; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop) }, [saving])
  async function archive(s: Site, address: string, next: Site['next'][number] | null) {
    const url = `${s.domain}/${address.trim().toLowerCase().replace(/^https?:\/\//, '').replace(s.domain, '').replace(/^\/+|\/+$/g, '')}/`, started = Date.now()
    let steps: Step[] = ['Check the new address', 'Find the published version of the website', 'Save the archive', ...(next ? [`Move the website to ${next.name}`] : []), 'Put the archive online'].map(label => ({ label, state: 'waiting' }))
    const show = (o: Partial<Job> = {}) => { if (alive.current) setJob({ siteId: s.id, title: `Archiving ${s.event?.name ?? s.title}`, url, steps, started, ended: null, online: null, ...o }) }
    const set = (i: number, state: Step['state'], detail?: string) => { steps = steps.map((x, n) => (n === i ? { ...x, state, detail } : x)); show() }
    let i = 0, saved = false
    const run = async <T,>(detail: string, work: () => Promise<T>, after: string): Promise<T> => { set(i, 'running', detail); const r = await work(); set(i, 'done', after); i++; return r }
    setNow(started); show(); setTimeout(() => jobBox.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50)
    try {
      const { at } = await run('Making sure nothing else uses it.', () => call({ action: 'check_address', event_id: s.id, folder: address }), `${url} is free.`)
      const { origin } = await run('Comparing the live website with the versions in Cloudflare.', () => call({ action: 'find_version', event_id: s.id }), 'Found, and it matches what visitors see now.')
      await run('Checking the version once more, then saving it.', () => call({ action: 'archive', event_id: s.id, folder: address, origin }), 'Saved.'); saved = true
      if (next) await run('Changing the current edition in EventPilot.', () => call({ action: 'set_next', event_id: s.id, next_event_id: next.id }), 'Done.')
      set(i, 'running', 'This usually takes up to five minutes. You can leave this page; it continues without you.')
      void load()
      for (;;) {
        const live = await call({ action: 'check', event_id: s.id, at }).then(x => !!x.live, () => false)
        if (!alive.current) return
        if (live) { set(i, 'done', `${url} is online.`); show({ ended: Date.now(), online: true }); setNow(Date.now()); return }
        if (Date.now() - started > ONLINE_WAIT) { set(i, 'failed', 'The archive is saved, but it is not online after ten minutes. Nothing is lost and there is no need to archive again. Check the list below later; if it still says "not online yet", tell an administrator.'); show({ ended: Date.now(), online: false }); return }
        await new Promise(r => setTimeout(r, 15_000))
      }
    } catch (e) {
      set(i, 'failed', `${e instanceof Error ? e.message : 'Something went wrong.'}${saved ? ' The archive itself is saved. Choose the next event again below.' : ''}`); show({ ended: Date.now(), online: null }); setNow(Date.now()); await load(); setN(k => k + 1)
    }
  }
  async function act(body: object) {
    setBusy(true)
    const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null), x = await r?.json().catch(() => ({})) ?? {}
    setBusy(false); setKey(''); setToast({ text: r?.ok ? x.message ?? 'Done.' : x.error ?? 'Something went wrong. Try again.', type: r?.ok ? 'success' : 'error' })
    if (r?.ok) { await load(); setN(k => k + 1) }
  }
  const sites = [...(d?.websites ?? [])].sort((a, b) => Number(b.event?.finished && !b.alreadyArchived) - Number(a.event?.finished && !a.alreadyArchived) || a.title.localeCompare(b.title))
  return (
    <div style={{ padding: 24, maxWidth: 1000 }}>
      <PageHeader eyebrow="Websites" title="Post-event" description="When an edition is over, keep it at its own address and start the next one. The website itself is not changed." />
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {err && <Card padded>{err}</Card>}
        {!d && !err && <Card padded>Loading…</Card>}
        {d && !d.key.configured && <Card padded color="amber"><div style={{ fontWeight: 800, fontSize: 15 }}>One setup step is left</div>
          <div style={{ ...dim, margin: '4px 0 8px' }}>EventPilot needs a Cloudflare key that can only read which website version is live. It is added once and works for every website.</div>
          {d.isAdmin ? <><ol style={{ ...dim, margin: '0 0 10px', paddingLeft: 18, listStyle: 'decimal' }}>
            <li>Open <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)' }}>Cloudflare API tokens</a> and click <b>Create token</b>.</li>
            <li>Token name: <b>EventPilot websites (read Pages)</b>.</li>
            <li>Under Policies, click <b>Start from scratch</b> and choose <b>Start with an Account policy</b> (not Zone, not User).</li>
            <li>Change <b>All accounts</b> to the <b>Trescon</b> account only.</li>
            <li>Search the permissions for <b>Pages</b>. At Cloudflare Pages tick <b>Read</b> only, not Edit.</li>
            <li>Token expiration: <b>No expiration</b>. Leave the IP address filter empty.</li>
            <li>Click <b>Continue to summary</b>, create the token and copy it. Cloudflare shows it only once.</li>
            <li>Paste it here and click <b>Test and save</b>.</li>
          </ol>
            <div style={{ display: 'flex', gap: 8, maxWidth: 480 }}><Input type="password" autoComplete="off" aria-label="Cloudflare key" value={key} onChange={e => setKey(e.target.value)} /><Button variant="teal" disabled={busy || !key.trim()} onClick={() => act({ action: 'save_key', value: key })}>{busy ? 'Testing…' : 'Test and save'}</Button></div></> : <div style={dim}>Ask an administrator to add it on this page.</div>}</Card>}
        {d && sites.length === 0 && <Card padded><b>No editions here yet.</b><div style={{ ...dim, marginTop: 4 }}>Editions appear here once they are added under Set up a website.</div></Card>}
        {job && <div ref={jobBox}><StepProgress title={job.online ? 'The archive is online' : job.title} steps={job.steps} seconds={Math.max(0, Math.round(((job.ended ?? now) - job.started) / 1000))} footer={
          job.online ? <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Button variant="teal" href={`https://${job.url}`} target="_blank" rel="noopener noreferrer">Open the archive</Button><Button variant="ghost" onClick={() => setJob(null)}>Close</Button></div>
          : job.ended ? <Button variant="ghost" onClick={() => setJob(null)}>Close</Button>
          : saving ? <b style={{ fontSize: 13.5 }}>Keep this page open until the archive is saved.</b> : null} /></div>}
        {sites.filter(s => !(running && job.siteId === s.id)).map(s => <Edition key={`${s.id}-${n}`} s={s} ready={!!d?.key.configured} act={act} archive={archive} busy={busy || running} />)}
      </div>
    </div>)
}
