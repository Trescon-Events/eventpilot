'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card, Input, SearchableSelect, Toast } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { CardHead, dim, niceDate, row } from '@/app/components/websites/Attention'

/* Post-event: one click archives a finished edition at its own address and leaves the website as the starting point of the next edition. */
type Arch = { at: string; label: string; made_at: string }
type Site = { id: string; title: string; domain: string; base: string; canArchive: boolean; event: { id: string; name: string; date: string | null; finished: boolean } | null; alreadyArchived: boolean; suggestion: string; archives: Arch[]; next: { id: string; name: string; date: string | null }[] }
type Data = { isAdmin: boolean; key: { configured: boolean; updatedAt: string | null; updatedByName: string | null }; websites: Site[] }
const api = '/api/events/website-admin/post-event'
const LATER = 'later'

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
      {s.canArchive && (ask ? <><span style={dim}>Take this archive offline?</span><Button variant="red" disabled={busy} onClick={() => act({ action: 'remove', event_id: s.id, at: a.at })}>Remove it</Button><Button variant="ghost" onClick={() => setAsk(false)}>Keep it</Button></> : <Button variant="ghost" onClick={() => setAsk(true)}>Remove</Button>)}
    </div>)
}

function Edition({ s, ready, act, busy }: { s: Site; ready: boolean; act: (b: object) => void; busy: boolean }) {
  const [open, setOpen] = useState(false); const [address, setAddress] = useState(`${s.domain}${s.suggestion}`); const [next, setNext] = useState(''); const [sure, setSure] = useState(false)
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
        <div><Button variant="teal" disabled={busy || !next} onClick={() => act({ action: 'set_next', event_id: s.id, next_event_id: next })}>Start the next edition</Button></div></div>}

      {open && !s.alreadyArchived && <div style={{ display: 'grid', gap: 16, marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border-light)' }}>
        <div style={{ display: 'grid', gap: 6, maxWidth: 480 }}><div style={{ fontWeight: 700, fontSize: 14 }}>1. Address of the archive</div><div style={dim}>Use the year of the edition that has finished.</div><Input aria-label="Address of the archive" value={address} onChange={e => { setAddress(e.target.value); setSure(false) }} placeholder={`${s.domain}${s.base.slice(0, -1)}2027/`} /></div>
        <div style={{ display: 'grid', gap: 6, maxWidth: 480 }}><div style={{ fontWeight: 700, fontSize: 14 }}>2. Next event</div><div style={dim}>From the Staff Portal.</div><SearchableSelect options={options} value={next} onChange={v => { setNext(v); setSure(false) }} placeholder="Choose the next event…" /></div>
        <div style={{ display: 'grid', gap: 6 }}><div style={{ fontWeight: 700, fontSize: 14 }}>3. Check and confirm</div>
          <ul style={{ ...dim, margin: 0, paddingLeft: 18 }}><li><b>{address.replace(/^https?:\/\//, '')}</b> shows the website exactly as it is now, with a bar that says the edition has concluded.</li><li><b>{s.domain}{s.base}</b> stays as it is and becomes the starting point of the next edition.</li></ul>
          {!s.event?.finished && <div style={{ ...dim, color: 'var(--ink)' }}><Badge color="amber">check</Badge> {s.event?.date ? `This event is dated ${niceDate(s.event.date)}, so it may not have finished.` : 'This event has no date in the Staff Portal, so EventPilot cannot tell whether it has finished.'}</div>}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}><input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /> The event is over and the website is ready to be archived.</label></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Button variant="teal" disabled={busy || !sure || !next || !address.trim()} onClick={() => act({ action: 'archive', event_id: s.id, folder: address, next_event_id: next === LATER ? null : next })}>{busy ? 'Archiving…' : 'Archive and start the next edition'}</Button><Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button></div>
      </div>}
      {s.archives.length > 0 && <div style={{ marginTop: 14 }}><CardHead title="Archives" />{s.archives.map((a, n) => <ArchiveLine key={a.at} s={s} a={a} n={n} act={act} busy={busy} />)}</div>}
    </Card>)
}

export default function PostEventPage() {
  const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [key, setKey] = useState(''); const [n, setN] = useState(0)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const load = useCallback(() => fetch(api).then(r => r.json()).then(x => { if (x.error) setErr(x.error); else { setErr(''); setD(x) } }).catch(() => setErr('Could not load. Reload the page to try again.')), [])
  useEffect(() => { void load() }, [load])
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
          {d.isAdmin ? <><ol style={{ ...dim, margin: '0 0 10px', paddingLeft: 18 }}><li>Open <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)' }}>Cloudflare API tokens</a> and choose Create Custom Token.</li><li>Permission: Account, Cloudflare Pages, Read. Account: the Trescon account.</li><li>Paste the key here.</li></ol>
            <div style={{ display: 'flex', gap: 8, maxWidth: 480 }}><Input type="password" autoComplete="off" aria-label="Cloudflare key" value={key} onChange={e => setKey(e.target.value)} /><Button variant="teal" disabled={busy || !key.trim()} onClick={() => act({ action: 'save_key', value: key })}>{busy ? 'Testing…' : 'Test and save'}</Button></div></> : <div style={dim}>Ask an administrator to add it on this page.</div>}</Card>}
        {d && sites.length === 0 && <Card padded><b>No editions here yet.</b><div style={{ ...dim, marginTop: 4 }}>Editions appear here once they are added under Set up a website.</div></Card>}
        {sites.map(s => <Edition key={`${s.id}-${n}`} s={s} ready={!!d?.key.configured} act={act} busy={busy} />)}
      </div>
    </div>)
}
