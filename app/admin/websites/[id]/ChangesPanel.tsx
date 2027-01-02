'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Input, Select, Toast } from '@/app/components/ui'
import { CardHead, dim, row } from '@/app/components/websites/Attention'
import type { Card as Change, Item, Step } from '@/app/lib/website-admin/site-changes'
import type { ChangesView } from '@/app/lib/website-admin/site-changes-store'
import { previewSeo, PutLiveDialog, Refused, type Preview } from '@/app/components/websites/PutLive'
import GuardedText from './GuardedText'

/* Changes: "Check my change". EventPilot compares the website with its last look, works out what kind of change it was and shows only the steps that kind needs, one at a time.
   Everything it can check itself is already ticked; a step that needs a person says what to do and where. The rules are in lib/website-admin/site-changes.ts. */
type View = ChangesView & { canApprove: boolean }
type Result = { first: boolean; changed: number; found: number; finished: number; open: number; pages: number; thin: boolean; unread: number; closed: string[] }
type Say = (key: string, value: string | null, more?: { to?: string; meta?: { title: string; description: string } }) => Promise<boolean>
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const WORD: Record<Change['kind'], string> = { new: 'New page', gone: 'Page removed', section: 'New section', added: 'Security', fact: 'Key fact', small: 'Small change', big: 'Large update' }
const LOOKS = 5, WAIT_S = 120
const post = async (url: string, body: object) => { try { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), d = await r.json().catch(() => ({})); return { ok: r.ok, d, error: r.ok ? '' : String(d.error ?? 'Something went wrong. Try again.') } } catch { return { ok: false, d: {}, error: 'No connection. Try again.' } } }
const API = '/api/events/website-admin/changes', SEO = '/api/events/website-admin/seo-editor'

export default function ChangesPanel({ eventId }: { eventId: string }) {
  const [v, setV] = useState<View | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [msg, setMsg] = useState<{ tone: 'teal' | 'amber' | 'red'; title: string; text: string } | null>(null), [address, setAddress] = useState(''), [openId, setOpenId] = useState<string | null>(null), [left, setLeft] = useState(0), [lost, setLost] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), asked = useRef(false)

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API}?event_id=${eventId}`), d = await r.json(); if (!r.ok) { setErr(d.error ?? 'Could not load. Reload the page.'); return }
      setV(d); setErr('')
      if (!asked.current) { asked.current = true; const want = new URLSearchParams(window.location.search).get('change'); setOpenId(want && d.open.some((c: Change) => c.id === want) ? want : d.open.length === 1 ? d.open[0].id : null) }
    } catch { setErr('Could not load. Reload the page.') }
  }, [eventId])
  useEffect(() => { let on = true; void Promise.resolve().then(() => { if (on) void load() }); return () => { on = false; if (timer.current) clearTimeout(timer.current) } }, [load])

  const check = useCallback(async function run(again = 0, how: { recheck?: boolean; sure?: boolean } = {}) {
    if (timer.current) clearTimeout(timer.current)
    setBusy(true); setMsg(null); setLeft(0)
    const r = await post(API, { event_id: eventId, action: 'check', page: address, sure: how.sure }), d = r.d as Result
    setBusy(false)
    setLost(r.ok ? 0 : Number(r.d.lost ?? 0))
    if (!r.ok) { setMsg({ tone: 'red', title: 'Not checked', text: r.error }); return }
    const closed = d.closed ?? [], nothing = !d.changed && !closed.length
    if (d.first) setMsg({ tone: 'teal', title: 'EventPilot now knows this website', text: `It has remembered how all ${d.pages} pages look today. From now on, press the button after each change and it shows what is left to do.` })
    else if (d.found > d.finished || (d.open && (!nothing || how.recheck))) setMsg({ tone: 'amber', title: d.found > d.finished ? `${d.found} ${d.found === 1 ? 'change' : 'changes'} found` : 'Checked again', text: `${closed.length ? `Finished: ${closed.join('; ')}. ` : ''}${d.open} ${d.open === 1 ? 'change still needs' : 'changes still need'} you. Open it below and follow the steps.` })
    else if (closed.length) setMsg({ tone: 'teal', title: 'All done, nothing for you to do', text: `${closed.join('; ')}. EventPilot checked ${d.unread ? 'what it could read' : 'it'} and ${d.unread ? 'that is' : 'everything is'} fine.` })
    else if (again < LOOKS) { setMsg({ tone: 'amber', title: 'No change is visible yet', text: 'A website needs 3 to 10 minutes after publishing. Leave this page open: EventPilot looks again by itself every two minutes.' }); setLeft(LOOKS - again); timer.current = setTimeout(() => void run(again + 1, how), WAIT_S * 1000) }
    else setMsg({ tone: 'amber', title: 'Still no change visible', text: 'Check that your change was really published. A picture or video replaced under the same file name cannot be noticed, and needs nothing more than a look at the page. If it is a new page that nothing links to yet, type its address below and check again.' })
    if (d.thin) setToast({ text: 'This website builds its pages with scripts, so EventPilot cannot read all its text.', type: 'error' })
    setAddress(''); await load()
  }, [eventId, address, load])

  if (err) return <Card padded>{err}</Card>
  if (!v) return <Card padded>Loading…</Card>
  const put = (c: Change) => setV(x => x && ({ ...x, open: c.status === 'open' ? x.open.map(o => (o.id === c.id ? c : o)) : x.open.filter(o => o.id !== c.id), done: c.status === 'done' ? [c, ...x.done] : x.done }))
  const sayFor = (id: string): Say => async (key, value, more) => {
    const r = await post(API, { event_id: eventId, action: 'say', card: id, key, value, ...more }); if (!r.ok) { setToast({ text: r.error, type: 'error' }); return false }
    put(r.d.card); if (r.d.card.status === 'done') { setOpenId(null); setToast({ text: 'Finished. Nothing is left to do for this change.', type: 'success' }) } return true
  }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <Card padded>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 320px' }}><div style={{ fontWeight: 800, fontSize: 15 }}>Did you change something on the website?</div>
            <div style={{ ...dim, marginTop: 4 }}>Publish it first, then press the button. EventPilot finds out what changed, checks it, and shows only what needs you. {v.at ? `Last look: ${when(v.at)}, ${v.pages} pages.` : 'The first time, it only remembers how the website looks today.'}</div></div>
          <Button variant="teal" disabled={busy} onClick={() => void check()}>{busy ? 'Reading the website…' : v.at ? 'Check my change' : 'Remember the website'}</Button>
        </div>
        {v.at && <details style={{ marginTop: 10 }}><summary style={{ ...dim, cursor: 'pointer' }}>My new page is not linked anywhere yet</summary>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}><div style={{ flex: '1 1 300px' }}><Input aria-label="Address of the new page" placeholder={`${v.origin}${v.base}new-page/`} value={address} onChange={e => setAddress(e.target.value)} /></div><Button variant="ghost" disabled={busy || !address.trim()} onClick={() => void check()}>Check this page</Button></div></details>}
        {busy && <div style={{ ...dim, marginTop: 10 }} role="status">This takes 10 to 60 seconds.</div>}
        {msg && <div role="status" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border-light)' }}><Badge color={msg.tone}>{msg.title}</Badge><div style={{ ...dim, marginTop: 6 }}>{msg.text}{left ? ` ${left} more ${left === 1 ? 'look' : 'looks'}.` : ''}</div></div>}
        {lost > 0 && !busy && <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><Button variant="ghost" onClick={() => void check(0, { sure: true })}>We removed these {lost} pages on purpose</Button></div>}
        {v.unread.length > 0 && <div style={{ ...dim, marginTop: 10, overflowWrap: 'anywhere' }}><Badge color="amber">not read</Badge> {v.unread.length === 1 ? 'This page' : `These ${v.unread.length} pages`} did not answer at the last look, so changes there are not seen yet: {v.unread.slice(0, 8).join(', ')}{v.unread.length > 8 ? ' …' : ''}. Check again in a few minutes.</div>}
        {v.thin && <div style={{ ...dim, marginTop: 10 }}><Badge color="amber">limited</Badge> This website builds its pages with scripts, so EventPilot sees new pages and forms but not every text change.</div>}
      </Card>

      {v.at && <Card padded>
        <CardHead title={v.open.length ? `To finish (${v.open.length})` : 'To finish'} />
        {v.open.length === 0 ? <div style={{ fontSize: 14 }}>All clear. Every change on this website is finished.</div> : v.open.map((c, n) => {
          const todo = c.steps.filter(s => s.state === 'todo').length, on = openId === c.id
          return <div key={c.id} style={{ borderTop: n ? '1px solid var(--border-light)' : 'none', padding: '10px 0' }}>
            <div style={{ display: 'flex', gap: '6px 12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <Badge color={c.kind === 'added' ? 'red' : 'amber'}>{WORD[c.kind]}</Badge>
              <div style={{ flex: '1 1 220px', minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{c.title}</div><div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{when(c.at)} · {todo} of {c.steps.length} steps left</div></div>
              <Button variant={on ? 'ghost' : 'teal'} aria-expanded={on} onClick={() => setOpenId(on ? null : c.id)}>{on ? 'Close' : 'Open'}</Button>
            </div>
            {on && <Guide key={c.id} c={c} v={v} eventId={eventId} busy={busy} say={sayFor(c.id)} again={() => void check(LOOKS, { recheck: true })} tell={(text, ok) => setToast({ text, type: ok ? 'success' : 'error' })} />}
          </div>
        })}
      </Card>}

      {v.done.length > 0 && <Card padded>
        <CardHead title="Finished" />
        {v.done.map((c, n) => <div key={c.id} style={row(n)}><Badge color="teal">done</Badge><div style={{ flex: '1 1 220px', minWidth: 0 }}><b style={{ overflowWrap: 'anywhere' }}>{c.title}</b><details><summary style={{ ...dim, cursor: 'pointer' }}>What changed</summary>{c.what.map((w, i) => <div key={i} style={{ ...dim, overflowWrap: 'anywhere' }}>{w}</div>)}</details></div><span style={dim}>{c.doneAt ? when(c.doneAt) : ''} · {c.doneBy === 'EventPilot' ? 'checked by EventPilot' : c.doneBy}</span></div>)}
      </Card>}
    </div>)
}

function Guide({ c, v, eventId, busy, say, again, tell }: { c: Change; v: View; eventId: string; busy: boolean; say: Say; again: () => void; tell: (t: string, ok: boolean) => void }) {
  const first = Math.max(0, c.steps.findIndex(s => s.state === 'todo')), [at, setAt] = useState(first), [what, setWhat] = useState(false), i = Math.min(at, c.steps.length - 1), s = c.steps[i]
  if (!s) return null
  const last = i === c.steps.length - 1, still = c.steps.findIndex((x, n) => n !== i && x.state === 'todo')
  return (
    <div style={{ marginTop: 12, padding: 14, border: '1px solid var(--border-light)', borderRadius: 12, display: 'grid', gap: 12 }}>
      <div><button onClick={() => setWhat(x => !x)} aria-expanded={what} style={{ border: 0, background: 'none', padding: 0, color: 'var(--teal)', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>{what ? 'Hide what changed' : 'What changed?'}</button>{what && c.what.map((w, n) => <div key={n} style={{ ...dim, overflowWrap: 'anywhere' }}>{w}</div>)}</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="list" aria-label="Steps">{c.steps.map((x, n) => <span role="listitem" key={x.key}><button onClick={() => setAt(n)} aria-current={n === i ? 'step' : undefined} style={{ border: `1px solid ${n === i ? 'var(--teal)' : 'var(--border-light)'}`, background: 'transparent', color: n === i ? 'var(--ink)' : 'var(--ink3)', borderRadius: 999, padding: '4px 10px', fontSize: 12.5, fontWeight: n === i ? 700 : 500, cursor: 'pointer' }}>{x.state === 'ok' ? '✓ ' : ''}{x.title}<span className="sr-only">{x.state === 'ok' ? ', done' : ', to do'}</span></button></span>)}</div>
      <StepView key={s.key} s={s} c={c} v={v} eventId={eventId} say={say} tell={tell} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderTop: '1px solid var(--border-light)', paddingTop: 12 }}>
        {i > 0 && <Button variant="ghost" onClick={() => setAt(i - 1)}>Back</Button>}
        {!last ? <Button variant={s.state === 'ok' ? 'teal' : 'ghost'} onClick={() => setAt(i + 1)}>{s.state === 'ok' ? 'Next' : 'Skip for now'}</Button> : still >= 0 && <Button variant={s.state === 'ok' ? 'teal' : 'ghost'} onClick={() => setAt(still)}>Go to the step that is left</Button>}
        {c.steps.some(x => x.items.some(it => !c.said[`fine:${it.id}`])) && <Button variant="ghost" disabled={busy} onClick={again}>{busy ? 'Reading the website…' : 'I corrected it, check again'}</Button>}
        <span style={{ ...dim, marginLeft: 'auto' }}>Step {i + 1} of {c.steps.length}</span>
      </div>
    </div>)
}

function StepView({ s, c, v, eventId, say, tell }: { s: Step; c: Change; v: View; eventId: string; say: Say; tell: (t: string, ok: boolean) => void }) {
  const [busy, setBusy] = useState(''), page = c.pages[0], url = (p: string) => v.origin + p, a = s.ask && c.said[s.ask.id]
  const act = async (key: string, value: string | null) => { setBusy(key + value); await say(key, value); setBusy('') }
  const question = s.ask && (a
    ? <div style={{ fontSize: 13.5 }}><Badge color="teal">answered</Badge> {s.ask.options.find(o => o.value === a.value)?.label ?? a.value} <span style={dim}>({a.by})</span> <Button variant="ghost" disabled={!!busy} onClick={() => void act(s.ask!.id, null)}>Change my answer</Button></div>
    : <div>{s.tool !== 'redirect' && <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>{s.ask.text}</div>}<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{s.ask.options.filter(o => !(s.tool === 'redirect' && o.value === 'moved')).map((o, n) => <Button key={o.value} variant={n && s.tool !== 'redirect' ? 'ghost' : s.tool === 'redirect' ? 'ghost' : 'teal'} disabled={!!busy} onClick={() => void act(s.ask!.id, o.value)}>{busy === s.ask!.id + o.value ? 'Saving…' : o.label}</Button>)}</div></div>)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div><div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b style={{ fontSize: 15 }}>{s.title}</b><Badge color={s.state === 'ok' ? 'teal' : 'amber'}>{s.state === 'ok' ? 'done' : 'needs you'}</Badge></div>{s.note && <div style={{ ...dim, marginTop: 4, whiteSpace: 'pre-line' }}>{s.note}</div>}</div>
      {s.key === 'look' && <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>{c.pages.slice(0, 15).map(p => <Out key={p} href={url(p)}>Open {p}</Out>)}</div>}
      {s.key === 'seo' && <Out href={`/admin/websites/${eventId}/seo`}>Open SEO</Out>}
      {s.items.length > 0 && <div>{s.items.map((i, n) => <Point key={i.id} i={i} n={n} eventId={eventId} approver={v.canApprove} said={c.said[`fine:${i.id}`]} busy={!!busy} fine={on => void act(`fine:${i.id}`, on ? 'yes' : null)} />)}</div>}
      {s.tool === 'meta' && page && !a && <MetaTool eventId={eventId} path={page} now={v.texts[page] ?? { title: '', description: '' }} say={say} tell={tell} />}
      {s.tool === 'redirect' && !a && <RedirectTool eventId={eventId} from={page} paths={v.paths} suggest={v.suggest[c.id]} approver={v.canApprove} say={say} tell={tell} />}
      {question}
      {s.key === 'google' && s.state === 'ok' && a?.value === 'show' && v.console && <div style={dim}>Optional, saves some days: <Out href={`https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(v.console)}&id=${encodeURIComponent(url(page))}`}>open this page in Search Console</Out> and press “Request indexing”.</div>}
    </div>)
}

function Point({ i, n, eventId, approver, said, busy, fine }: { i: Item; n: number; eventId: string; approver: boolean; said?: { by: string }; busy: boolean; fine: (on: boolean) => void }) {
  const mine = !i.approver || approver, check = /^(form|file):/.test(i.id)
  return (
    <div style={{ padding: '9px 0', borderTop: n ? '1px solid var(--border-light)' : 'none', opacity: said ? 0.7 : 1 }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, overflowWrap: 'anywhere' }}>{i.text}</div>
      <div style={{ ...dim, overflowWrap: 'anywhere' }}>{i.fix}</div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
        {i.page && <Out href={i.page}>Open the page</Out>}
        {i.href && <Out href={i.href === 'forms' || i.href === 'seo' ? `/admin/websites/${eventId}/${i.href}` : i.href}>{i.href === 'forms' ? 'Open Forms' : i.href === 'seo' ? 'Open SEO' : 'Open the file'}</Out>}
        {said ? <span style={dim}>Fine, says {said.by}. <Button variant="ghost" disabled={busy} onClick={() => fine(false)}>Undo</Button></span>
          : i.fixed ? <span style={dim}>Has to be corrected.</span>
          : mine ? <Button variant="ghost" disabled={busy} onClick={() => fine(true)}>{check ? 'I checked it, it works' : 'Fine as it is'}</Button>
          : <span style={dim}>Only an approver can confirm this (see <Out href={`/admin/websites/${eventId}/access`}>Access</Out>).</span>}
      </div>
    </div>)
}
function Out({ href, children }: { href: string; children: React.ReactNode }) { return <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13, overflowWrap: 'anywhere' }}>{children} ↗</a> }

type Settings = { pages: Record<string, { title?: string; description?: string }>; redirects: { from: string; to: string; code: number }[] }
type SeoState = { live: Settings; liveId: string | null; pending: null | { id: string }; canApprove: boolean; publishReady: boolean; error?: string }
const seoState = async (eventId: string): Promise<SeoState | null> => { try { const r = await fetch(`${SEO}?event_id=${eventId}`); return r.ok ? await r.json() : null } catch { return null } }
const NOT_READ = 'The SEO settings of this website could not be read. Try again.'

function MetaTool({ eventId, path, now, say, tell }: { eventId: string; path: string; now: { title: string; description: string }; say: Say; tell: (t: string, ok: boolean) => void }) {
  const [t, setT] = useState(''), [d, setD] = useState(''), [busy, setBusy] = useState(false), changed = (!!t.trim() && t.trim() !== now.title) || (!!d.trim() && d.trim() !== now.description)
  async function publish() {
    setBusy(true)
    const st = await seoState(eventId); if (!st) { setBusy(false); tell(NOT_READ, false); return }
    const own = { ...st.live.pages[path], ...(t.trim() ? { title: t.trim() } : {}), ...(d.trim() ? { description: d.trim() } : {}) }
    const r = await post(SEO, { event_id: eventId, action: 'submit', base: st.liveId, settings: { ...st.live, pages: { ...st.live.pages, [path]: own } }, note: `Title and description of ${path}` })
    if (r.ok) await say('meta', 'yes', { meta: { title: t.trim() || now.title, description: d.trim() || now.description } })
    setBusy(false); tell(r.ok ? r.d.message ?? 'Saved.' : r.error, r.ok)
  }
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ fontSize: 13.5 }}><b>Now:</b> {now.title || 'no title'}<div style={dim}>{now.description || 'no description'}</div></div>
      <details><summary style={{ cursor: 'pointer', color: 'var(--teal)', fontWeight: 700, fontSize: 13 }}>Change them (EventPilot can write suggestions)</summary>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <GuardedText eventId={eventId} kind="page_title" path={path} current={now.title} value={t} onChange={setT} limit={65} />
          <GuardedText eventId={eventId} kind="page_description" path={path} current={now.description} value={d} onChange={setD} limit={165} multiline />
          <div><Button variant="teal" disabled={busy || !changed} onClick={() => void publish()}>{busy ? 'Saving…' : 'Put the new text live'}</Button></div>
        </div></details>
    </div>)
}

function RedirectTool({ eventId, from, paths, suggest, approver, say, tell }: { eventId: string; from: string; paths: string[]; suggest?: string; approver: boolean; say: Say; tell: (t: string, ok: boolean) => void }) {
  const [to, setTo] = useState(suggest ?? ''), [busy, setBusy] = useState(false), [asking, setAsking] = useState<null | (Preview & { base: string | null; settings: Settings })>(null), [refused, setRefused] = useState('')
  async function ask() {
    setBusy(true); setRefused('')
    const st = await seoState(eventId); if (!st) { setBusy(false); return setRefused(NOT_READ) }
    // Both spellings of the old address, and nothing may lead to it any more.
    const both = [...new Set([from, from.endsWith('/') ? from.slice(0, -1) : `${from}/`])].filter(p => p.length > 1)
    const redirects = [...st.live.redirects.filter(r => !both.includes(r.from) && !both.some(f => r.from === to && r.to === f)).map(r => (both.includes(r.to) ? { ...r, to } : r)), ...both.map(f => ({ from: f, to, code: 301 }))]
    const settings = { ...st.live, redirects }, p = await previewSeo(eventId, { base: st.liveId, settings }); setBusy(false)
    if ('error' in p) setRefused(p.error); else setAsking({ ...p, base: st.liveId, settings })
  }
  async function send() {
    const a = asking!; setAsking(null); setBusy(true)
    const r = await post(SEO, { event_id: eventId, action: 'submit', base: a.base, settings: a.settings, live: approver, note: `Old page ${from} leads to ${to}` })
    if (r.ok) await say('gone', 'moved', { to })
    setBusy(false); if (r.ok) tell(r.d.message ?? 'Sent.', true); else setRefused(r.error)
  }
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ fontWeight: 700, fontSize: 14 }}>What should happen with the old address? Lead people to this page:</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><div style={{ flex: '1 1 260px' }}><Select aria-label="New page" value={to} onChange={e => setTo(e.target.value)}><option value="">Choose a page…</option>{paths.filter(p => p !== from).map(p => <option key={p} value={p}>{p}{p === suggest ? ' (suggested)' : ''}</option>)}</Select></div>
        <Button variant="teal" disabled={busy || !to} onClick={() => void ask()}>{busy ? 'One moment…' : approver ? 'Save and put live' : 'Send to an approver'}</Button></div>
      <Refused text={refused} />
      {!approver && <div style={dim}>An approver of this website decides about it under SEO.</div>}
      <div style={dim}>Or, if no other page fits:</div>
      {asking && <PutLiveDialog live={asking.direct} title={asking.direct ? 'Put this redirect live?' : 'Send this to an approver?'} changes={asking.changes} notes={asking.notes} note={asking.direct ? 'You can take it back at any time under SEO.' : 'Nothing changes until an approver decides. EventPilot does not message them.'} onConfirm={() => void send()} onCancel={() => setAsking(null)} />}
    </div>)
}
