'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card, Input, ProcessingOverlay, Toast } from '@/app/components/ui'
import { CardHead, dim, row, Stats } from '@/app/components/websites/Attention'
import { KIND_NAME, USUAL } from '@/app/lib/website-admin/site-forms'
import type { CheckedForm, FormsReport } from '@/app/lib/website-admin/site-forms-store'

/* The forms of one website: which HubSpot forms its pages use, what differs from the approved setup and how to correct it. Nothing here changes HubSpot or the website. */
const PORTAL = '2953901', api = '/api/events/website-admin/forms'
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const fixes = (f: CheckedForm) => f.findings.filter(x => x.level === 'fix').length + (f.problem ? 1 : 0), looks = (f: CheckedForm) => f.findings.filter(x => x.level === 'look').length

function FormCard({ f, busy, unlink }: { f: CheckedForm; busy: boolean; unlink: () => void }) {
  const [open, setOpen] = useState(fixes(f) > 0), bad = fixes(f), soft = looks(f)
  return (
    <Card padded>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}><div style={{ fontWeight: 800, fontSize: 14.5, overflowWrap: 'anywhere' }}>{f.name}</div>
          <div style={{ ...dim, overflowWrap: 'anywhere' }}>{f.linked ? 'Added by the team; no page shows it.' : f.pages.length ? `On ${f.pages.slice(0, 4).join(', ')}${f.pages.length > 4 ? ` and ${f.pages.length - 4} more pages` : ''}` : 'In the code of the website; the page could not be told.'}</div></div>
        <Badge color="grey">{KIND_NAME[f.kind]}</Badge>
        {!f.ours ? <Badge color="grey">Magure</Badge> : bad ? <Badge color="red">{bad} to fix</Badge> : soft ? <Badge color="amber">{soft} to look at</Badge> : <Badge color="teal">as approved</Badge>}
        {f.findings.length > 0 && <Button variant="ghost" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'}</Button>}
        {f.ours && <Button variant="ghost" href={`https://app.hubspot.com/forms/${PORTAL}/editor/${f.id}/edit/form`} target="_blank" rel="noopener noreferrer">Open in HubSpot</Button>}
        {f.linked && <Button variant="ghost" disabled={busy} onClick={unlink}>Remove</Button>}
      </div>
      {f.problem && <div role="alert" style={{ fontSize: 13.5, marginTop: 8 }}>{f.problem}</div>}
      {!f.ours && <div style={{ ...dim, marginTop: 8 }}>This form belongs to Magure. Ask before you use it on a Trescon website, and do not change it.</div>}
      {open && f.findings.map((x, n) => <div key={x.key} style={{ ...row(1), marginTop: n ? 0 : 8, alignItems: 'flex-start' }}><Badge color={x.level === 'fix' ? 'red' : 'amber'}>{x.level === 'fix' ? 'fix' : 'look'}</Badge>
        <div style={{ flex: 1, minWidth: 220, lineHeight: 1.55, overflowWrap: 'anywhere' }}><b>{x.title}</b><div style={dim}>{x.detail}</div><div><b>What to do:</b> {x.todo}</div></div></div>)}
    </Card>)
}

export default function FormsPanel({ eventId }: { eventId: string }) {
  const [r, setR] = useState<FormsReport | null | undefined>(undefined), [err, setErr] = useState(''), [busy, setBusy] = useState(''), [q, setQ] = useState(''), [hits, setHits] = useState<{ id: string; name: string }[] | null>(null)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const load = useCallback(() => fetch(`${api}?event_id=${eventId}`).then(x => x.json()).then(d => { if (d.error) setErr(d.error); else setR(d.report) }).catch(() => setErr('Could not load. Reload the page to try again.')), [eventId])
  useEffect(() => { void load() }, [load])
  async function post(action: string, form?: string) {
    setBusy(action)
    const x = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action, form }) }).catch(() => null), d = await x?.json().catch(() => null)
    setBusy(''); if (x?.ok && d?.report) { setR(d.report); setErr(''); if (action === 'link') { setHits(null); setQ('') } setToast({ text: action === 'run' ? 'Check finished.' : action === 'link' ? 'Form added and checked.' : 'Removed from this list.', type: 'success' }) } else setToast({ text: d?.error ?? 'Something went wrong. Try again.', type: 'error' })
  }
  async function search() {
    setBusy('search'); const d = await fetch(`${api}?event_id=${eventId}&q=${encodeURIComponent(q.trim())}`).then(x => x.json()).catch(() => null); setBusy('')
    if (d?.forms) setHits(d.forms); else setToast({ text: d?.error ?? 'The search did not work. Try again.', type: 'error' })
  }
  if (err) return <Card padded>{err}</Card>
  if (r === undefined) return <Card padded>Loading…</Card>
  const forms = r?.forms ?? [], ours = forms.filter(f => f.ours), sorted = [...forms].sort((a, b) => fixes(b) - fixes(a) || looks(b) - looks(a) || a.name.localeCompare(b.name)), missing = USUAL.filter(k => !forms.some(f => f.kind === k && !f.findings.some(x => x.key === 'country')))
  const used = new Set(forms.map(f => f.id)), add = (f: { id: string; name: string }, n: number) => <div key={f.id} style={row(n)}><span style={{ flex: 1, minWidth: 200, overflowWrap: 'anywhere' }}>{f.name}</span>{used.has(f.id) ? <Badge color="teal">in the list</Badge> : <Button variant="ghost" disabled={!!busy} onClick={() => post('link', f.id)}>Add</Button>}</div>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      <ProcessingOverlay active={busy === 'run' || busy === 'link'} label="Checking the forms" sublabel="Reading the pages of the website and their forms. This takes up to a minute." estimatedMs={25000} />
      <Card padded>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}><div style={{ flex: 1, minWidth: 240 }}><div style={{ fontWeight: 800, fontSize: 15 }}>{r ? 'Last check' : 'Not checked yet'}</div><div style={dim}>{r ? `${when(r.at)} · ${r.pages} pages read${r.cut ? ' (the website was slow, so some pages were skipped)' : ''}` : 'EventPilot reads the website, finds its HubSpot forms and compares them with the approved setup. Nothing is changed.'}</div></div>
          <Button variant="teal" disabled={!!busy} onClick={() => post('run')}>{r ? 'Check again' : 'Check the forms'}</Button></div>
        {r && !r.namesRead && <div style={{ ...dim, marginTop: 8 }}><Badge color="amber">not complete</Badge> HubSpot did not give the list of forms, so there are no suggestions, and EventPilot could not check who is notified.</div>}
      </Card>
      {r && <>
        <Stats items={[{ value: forms.length, label: 'Forms found', color: 'teal' }, { value: ours.filter(f => !fixes(f) && !looks(f)).length, label: 'As approved', color: 'lime' }, { value: ours.reduce((n, f) => n + fixes(f), 0), label: 'To fix', color: 'red' }, { value: ours.reduce((n, f) => n + looks(f), 0), label: 'To look at', color: 'amber' }]} />
        {missing.length > 0 && <Card padded color="amber"><div style={{ fontWeight: 800, fontSize: 15 }}>Not found on this website</div><div style={{ ...dim, marginTop: 4 }}>{missing.map(k => KIND_NAME[k]).join(', ')}. An edition normally has these forms of its own. If one is left out on purpose, there is nothing to do.</div>
          {r.suggestions.filter(s => missing.includes(s.kind) && !used.has(s.id)).map(s => <div key={s.id} style={{ fontSize: 13.5, marginTop: 6 }}><b>Already in HubSpot:</b> {s.name}. Ask whoever builds the website to use it on the {KIND_NAME[s.kind].toLowerCase()} page.</div>)}</Card>}
        {sorted.map(f => <FormCard key={f.id + r.at} f={f} busy={!!busy} unlink={() => post('unlink', f.id)} />)}
        {forms.length === 0 && <Card padded><b>No HubSpot forms were found on this website.</b><div style={{ ...dim, marginTop: 4 }}>If the website has forms, add them below.</div></Card>}
        <Card padded>
          <CardHead title="Add a form" /><div style={{ ...dim, marginBottom: 8 }}>For forms that no page shows, for example an onboarding form you send as a link. This only adds it to the list here.</div>
          {r.suggestions.length > 0 && <><div style={{ fontWeight: 700, fontSize: 13.5, marginTop: 6 }}>In HubSpot, with this edition’s name</div>{r.suggestions.filter(f => !used.has(f.id)).map(add)}</>}
          <form style={{ display: 'flex', gap: 8, maxWidth: 480, marginTop: 10 }} onSubmit={e => { e.preventDefault(); if (q.trim().length > 2) void search() }}><Input aria-label="Search all forms by name" placeholder="Search all forms by name" value={q} onChange={e => setQ(e.target.value)} /><Button type="submit" variant="ghost" disabled={!!busy || q.trim().length < 3}>{busy === 'search' ? 'Searching…' : 'Search'}</Button></form>
          {hits && (hits.length ? hits.map(add) : <div style={{ ...dim, marginTop: 8 }}>No form has these words in its name.</div>)}
        </Card>
      </>}
    </div>)
}
