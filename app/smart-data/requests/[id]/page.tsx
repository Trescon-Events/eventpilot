'use client'
import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Badge, Button, Card, type BadgeColor } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useBreadcrumbLabel } from '@/app/lib/nav/breadcrumb-labels'
import { api, Err, field, Label, ListInput, Many, small, StageBadge, td, th } from '@/app/components/smart-data/kit'
import { STAGES, STAGE_LABEL, type Action } from '@/app/lib/smart-data/request-flow'
import { TARGET_LABEL } from '@/app/lib/smart-data/target-rules'
import { summary, USE_LABEL } from '@/app/lib/smart-data/summary'
import type { RequestRow } from '@/app/lib/smart-data/requests'

type Data = {
  request: RequestRow; event: string; targetWaits: string | null; target: { field: string | null; state: string; values: string[]; options: { id: string; label: string }[]; choose: boolean }; names: Record<string, string>; counts: Record<string, number>; jobs: { id: string; kind: string; status: string; paused_why: string | null }[]; running: boolean
  companies: { id: string; use: string; name: string; domain: string | null; country: string | null }[]; companyCounts: { at: number; exclude: number; similar: number }; history: { action: string; detail: Record<string, unknown>; created_at: string; staff_id: string | null }[]; files: { id: string; name: string; size: number }[]
  credits: { provider: string; credits: number }[]; plan: { create: number; update: number; same: number }; blockers: string[]; creditLimit: number; mappingApproved: boolean; actions: Action[]; mayWork: boolean; requesterLeft: boolean; drt: boolean; lead: boolean; links: Record<string, string>
}
type Person = {
  id: string; status: string; why: string[]; reasons: string[]; notes: string[]; input: Record<string, string>; l2: string[]; plan?: { action: string } | null; sent_at: string | null; send_error: string | null; name: string; jobTitle?: string; country?: string; linkedinUrl?: string
  company?: { id: string; name: string; domain: string | null; l2: string[]; guess?: string[]; guessWhy?: string } | null; email?: { address?: string; status: string } | null; phones?: { phone: string; do_not_call: boolean }[]; hasPhone: boolean
}
const STATUS: Record<string, [string, BadgeColor]> = { listed: ['On the list', 'grey'], enriching: ['Working', 'purple'], ready: ['Ready', 'teal'], needs_completion: ['Needs a look', 'amber'], blocked: ['Not to be contacted', 'red'], excluded: ['Excluded', 'grey'], duplicate: ['Duplicate', 'grey'], dropped: ['Removed', 'grey'] }
const LABEL: Record<Action, string> = {
  assign: 'Assign', start: 'Start work', submit_list: 'Send the list for approval', approve_list: 'Approve the list', approve_cost: 'Approve the cost', approve_phones: 'Approve phone numbers', send_back: 'Send back', finish_review: 'Send for final approval', approve_final: 'Approve and send to HubSpot',
  retry_send: 'Try the failed ones again', finish_without: 'Finish without them', send_more: 'Send the new ones to HubSpot', undo: 'Undo the HubSpot send', resume_job: 'Resume', hold: 'Put on hold', resume: 'Take off hold', cancel: 'Cancel request',
}
const ASKS: Partial<Record<Action, string>> = { send_back: 'What needs to change?', hold: 'Why is it on hold?', cancel: 'Why is it cancelled?' }
const SURE: Partial<Record<Action, string>> = {
  undo: 'This takes everyone in this request off both HubSpot lists, and puts back the values that were replaced. The contacts themselves stay in HubSpot.', approve_final: 'The contacts are written to HubSpot now, and added to the lists for this request.', finish_without: 'The request closes as delivered. The contacts that failed are not sent.',
}
const HISTORY: Record<string, string> = { submitted: 'Request sent', set_target: 'HubSpot target chosen', speaker_rejected: 'The client rejected a speaker', enriched: 'Enrichment finished', checked: 'HubSpot check finished', delivered: 'Delivered to HubSpot', add_people: 'People added', found_people: 'People found and added', found_companies: 'Companies looked for in Apollo', read_list: 'List read', exclude_people: 'People to leave out added', let_back: 'People no longer left out', add_companies: 'Companies added', remove_company: 'Company removed', fix: 'Details corrected', retry: 'Tried again', drop: 'People removed', restore: 'People put back', keep_email: 'Kept the email in HubSpot', company: 'HubSpot company chosen', download: 'Contacts downloaded', file: 'File added', recreate_task: 'Task made again', new_requester: 'New requester' }
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export default function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params), url = `/api/smart-data/requests/${id}`, lostFiles = useSearchParams().get('files')
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [ask, setAsk] = useState<Action | null>(null), [note, setNote] = useState(''), [version, setVersion] = useState(0)
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]), [owners, setOwners] = useState<{ id: string; name: string }[]>([]), [cats, setCats] = useState<string[]>([])
  useBreadcrumbLabel(id, d ? `${d.request.number}. ${d.request.name}` : undefined)
  const load = useCallback(() => api<Data>(url).then(r => { if (r.error) setErr(r.error); else setD(r) }), [url])
  useEffect(() => { void load(); void api<{ team: { id: string; name: string }[]; requesters: { id: string; name: string }[]; categories: { l2: string }[] }>('/api/smart-data/options').then(r => { if (!r.error) { setTeam(r.team); setOwners(r.requesters); setCats(r.categories.map(c => c.l2)) } }) }, [load])
  // While work is running the page keeps itself up to date. The work goes on without it.
  const live = !!d && (d.jobs.some(j => j.status !== 'paused') || ['enriching', 'delivering'].includes(d.request.stage)) && !d.request.side
  useEffect(() => { if (!live) return; const t = setInterval(() => { void load(); setVersion(v => v + 1) }, 5000); return () => clearInterval(t) }, [live, load])

  async function send(body: Record<string, unknown>, path = ''): Promise<Record<string, unknown> | null> {
    setBusy(true); setErr(''); setMsg('')
    const r = await api<Record<string, unknown>>(url + path, body)
    setBusy(false)
    if (r.error) { setErr(r.error); await load(); return null }
    setAsk(null); setNote(''); setVersion(v => v + 1); await load()
    return r
  }
  if (!d) return <div><PageHeader eyebrow="Smart Data" title="Data request" /><div style={{ padding: 24 }}><Err>{err}</Err>{!err && <Card padded>Loading…</Card>}</div></div>
  const r = d.request, name = (x?: string | null) => x ? d.names[x] ?? 'Someone who has left' : 'Nobody yet', c = d.counts, paused = d.jobs.find(j => j.status === 'paused'), listOpen = d.mayWork && ['submitted', 'assigned', 'building'].includes(r.stage) && !r.side?.match(/hold|cancel/)
  const lines = summary({ event: r.event_id || r.umbrella_id ? d.event : `no particular event (${r.no_event_reason})`, purpose: r.purpose, target: d.target.values.length ? `${TARGET_LABEL[d.target.field!]}: ${d.target.values.join(' and ')}` : undefined, phoneReason: r.phone_reason, brief: r.brief, wanted: r.wanted, neededBy: r.needed_by, wantsPhone: r.wants_phone, people: 0, companies: d.companyCounts })
  const main: Action[] = ['start', 'submit_list', 'approve_list', 'approve_cost', 'approve_phones', 'finish_review', 'approve_final', 'retry_send', 'send_more', 'resume_job', 'resume'], paid = d.credits.filter(x => x.provider === 'apollo' || x.provider === 'lusha'), used = paid.reduce((a, x) => a + Number(x.credits), 0), checks = d.credits.filter(x => !paid.includes(x)).reduce((a, x) => a + Number(x.credits), 0)
  const press = (a: Action) => ASKS[a] || SURE[a] ? (setAsk(a), setNote('')) : void send({ action: a, version: r.updated_at })
  const at = r.approvals, signed = ([['list', 'List approved'], ['cost', 'Cost approved'], ['phones', 'Phone numbers approved'], ['review', 'Checked by DRT'], ['final', 'Final approval']] as const).filter(([k]) => at[k])
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title={`${r.number}. ${r.name}`} description={d.event === 'General' ? 'No event' : d.event} actions={<StageBadge stage={r.stage} side={r.side} />} />
      <div style={{ padding: 24, display: 'grid', gap: 14, maxWidth: 1180 }}>
        <Err>{err}</Err>{msg && <Card padded color="teal">{msg}</Card>}
        {lostFiles && <Card padded color="amber">These files were not uploaded: {lostFiles}. Add them again under Files.</Card>}
        <Card padded><div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{STAGES.map((s, i) => { const now = STAGES.indexOf(r.stage); return <span key={s} aria-current={i === now ? 'step' : undefined} style={{ fontSize: 12, padding: '3px 9px', borderRadius: 999, border: '1px solid var(--border-light)', fontWeight: i === now ? 700 : 400, opacity: i > now ? 0.5 : 1, background: i === now ? 'var(--purple-light)' : 'none' }}>{i < now ? '✓ ' : ''}{STAGE_LABEL[s]}</span> })}</div>
          {r.side_note && <div style={{ fontSize: 13 }}><b>Note:</b> {r.side_note}</div>}
          {paused && r.side !== 'on_hold' && <div style={{ fontSize: 13, color: 'var(--red)' }}>Paused: {paused.paused_why}. Nothing done so far is lost.</div>}
          {d.lead && d.requesterLeft && r.side !== 'cancelled' && <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><span>The requester has left. Choose who approves this request now:</span><select aria-label="New requester" style={field} disabled={busy} value="" onChange={e => { if (e.target.value) void send({ action: 'new_requester', staffId: e.target.value }) }}><option value="">Choose…</option>{owners.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>}
          {live && <div style={small}>Working in the background. You can close this page.</div>}
          {d.blockers.includes('cost') && <div style={{ fontSize: 13 }}>The estimate is over {d.creditLimit.toLocaleString('en-GB')} credits, so the DRT lead must approve the cost.</div>}
          {d.blockers.includes('phones') && <div style={{ fontSize: 13 }}>Apollo credits are nearly used up, so a module admin must approve phone numbers.</div>}
          {d.targetWaits && !['delivered'].includes(r.stage) && r.side !== 'cancelled' && <div style={{ fontSize: 13 }}>{d.targetWaits} Work can go on; nothing is sent to HubSpot before that.{d.drt && d.target.state === 'none' && <> <Link href="/smart-data/event-targets">Open Events and targets</Link></>}</div>}
          {d.target.choose && d.target.options.length > 1 && <div role="group" aria-label="HubSpot target" style={{ display: 'flex', gap: '6px 14px', flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}><b>{TARGET_LABEL[d.target.field!]}</b>{d.target.options.map(o => { const now = d.target.options.filter(x => r.target_values.includes(x.id)).map(x => x.id), on = now.includes(o.id); return <label key={o.id}><input type="checkbox" disabled={busy || (on && now.length === 1)} checked={on} onChange={() => void send({ action: 'set_target', values: on ? now.filter(x => x !== o.id) : [...now, o.id] })} /> {o.label}</label> })}</div>}
          {r.stage === 'final_approval' && !d.mappingApproved && <div style={{ fontSize: 13 }}>The HubSpot field list has to be approved in Settings before anything can be sent.</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {d.actions.filter(a => main.includes(a)).map(a => <Button key={a} disabled={busy} onClick={() => press(a)}>{a === 'submit_list' || a === 'approve_list' ? `${LABEL[a]} (about ${r.estimate.toLocaleString('en-GB')} credits)` : LABEL[a]}</Button>)}
            {d.actions.filter(a => !main.includes(a) && a !== 'assign').map(a => <Button key={a} variant="ghost" disabled={busy} onClick={() => press(a)}>{LABEL[a]}</Button>)}
            {d.actions.includes('assign') && <select aria-label="Assign to" style={field} disabled={busy} value={r.assignee_id ?? ''} onChange={e => { if (e.target.value) void send({ action: 'assign', assigneeId: e.target.value }) }}><option value="">Assign to…</option>{team.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
          </div>
          {ask && <div style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--border-light)', paddingTop: 12 }}>
            <b style={{ fontSize: 13 }}>{ASKS[ask] ?? SURE[ask]}</b>{ASKS[ask] && <textarea autoFocus aria-label={ASKS[ask]} style={{ ...field, minHeight: 60 }} value={note} onChange={e => setNote(e.target.value)} />}
            <div style={{ display: 'flex', gap: 8 }}><Button disabled={busy || (!!ASKS[ask] && !note.trim())} onClick={() => void send({ action: ask, note, version: r.updated_at })}>{LABEL[ask]}</Button><Button variant="ghost" onClick={() => setAsk(null)}>Go back</Button></div>
          </div>}
        </div></Card>

        <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
          <Card padded><div style={{ display: 'grid', gap: 6, fontSize: 13 }}><b>What was asked</b>{lines.map(l => <div key={l}>{l}</div>)}{r.notes && <div>Notes: {r.notes}</div>}<div style={small}>Raised by {name(r.requester_id)} on {when(r.created_at)}. Working on it: {name(r.assignee_id)}.</div>
            {r.task_id ? <span style={small}>It has a task in Task Manager.</span> : <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span style={small}>The Task Manager task is gone.</span><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'recreate_task' })}>Make it again</Button></div>}
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 6, fontSize: 13 }}><b>Numbers and cost</b>
            <div>{(c.total ?? 0).toLocaleString('en-GB')} people{Object.entries(STATUS).filter(([k]) => c[k]).map(([k, [l]]) => `, ${c[k].toLocaleString('en-GB')} ${l.toLowerCase()}`).join('')}</div>
            <div>Estimate: about {r.estimate.toLocaleString('en-GB')} credits</div><div>Used so far: {used.toLocaleString('en-GB')}{used ? ` (${paid.map(x => `${x.provider === 'apollo' ? 'Apollo' : 'Lusha'} ${Number(x.credits).toLocaleString('en-GB')}`).join(', ')})` : ''}{checks ? `, plus ${checks.toLocaleString('en-GB')} email checks` : ''}</div>
            {(d.plan.create + d.plan.update + d.plan.same > 0) && !c.sent && <div>In HubSpot, sending would create {d.plan.create.toLocaleString('en-GB')}, update {d.plan.update.toLocaleString('en-GB')}, and leave {d.plan.same.toLocaleString('en-GB')} as they are.</div>}
            {c.sent > 0 && <div>{c.sent.toLocaleString('en-GB')} sent to HubSpot.</div>}
            {d.links.ready && <a href={d.links.ready} target="_blank" rel="noreferrer">Open the Ready list in HubSpot</a>}{d.links.risky && <a href={d.links.risky} target="_blank" rel="noreferrer">Open the Risky list in HubSpot (do not bulk send)</a>}
            {signed.map(([k, l]) => <div key={k} style={small}>{l}: {name(at[k]!.by)}{at[k]!.for ? `, for ${name(at[k]!.for)}` : ''}, {when(at[k]!.at)}</div>)}
          </div></Card>
        </div>

        {(d.companies.length > 0 || listOpen) && <Card padded><div style={{ display: 'grid', gap: 10 }}><b style={{ fontSize: 13 }}>Companies</b>
          {(['at', 'similar', 'exclude'] as const).filter(u => d.companyCounts[u]).map(u => <details key={u}><summary style={{ fontSize: 13, cursor: 'pointer' }}>{USE_LABEL[u]}: {d.companyCounts[u].toLocaleString('en-GB')}</summary><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 8 }}>{d.companies.filter(x => x.use === u).map(x => <span key={x.id} style={{ ...field, padding: '3px 8px' }}>{x.name}{x.domain && x.domain !== x.name ? ` (${x.domain})` : ''}{listOpen && <button type="button" aria-label={`Remove ${x.name}`} style={{ border: 'none', background: 'none', color: 'var(--ink3)', cursor: 'pointer' }} onClick={() => void send({ action: 'remove_company', companyId: x.id })}>✕</button>}</span>)}</div></details>)}
          {listOpen && <Link href={`/smart-data/requests/${id}/find`} style={{ fontSize: 13, fontWeight: 600 }}>Find companies and people: directory, file, HubSpot, Apollo</Link>}
          {listOpen && <AddList busy={busy} onAdd={async (body, what) => { const x = await send(body); if (x) setMsg(`${x.added} ${what} added.${x.repeated ? ` ${x.repeated} were already there.` : ''}${x.excluded ? ` ${x.excluded} are excluded.` : ''}${x.unusable ? ` ${x.unusable} had too little to look for: a link, an email, or a full name with a company is needed.` : ''}`) }} />}
        </div></Card>}

        <People url={url} d={d} cats={cats} version={version} busy={busy} send={send} canList={listOpen} />

        <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
          <Card padded><div style={{ display: 'grid', gap: 8, fontSize: 13 }}><b>Files</b>{!d.files.length && <span style={small}>None.</span>}{d.files.map(f => <a key={f.id} href={`${url}/files?file=${f.id}`}>{f.name}</a>)}
            <input aria-label="Add a file" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.png,.jpg,.jpeg" disabled={busy} onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setBusy(true); setErr(''); const form = new FormData(); form.set('file', f); const x = await fetch(`${url}/files`, { method: 'POST', body: form }).then(y => y.json()).catch(() => ({ error: 'No connection. Try again.' })); setBusy(false); if (x.error) setErr(x.error); await load() }} />
          </div></Card>
          <Card padded><div style={{ display: 'grid', gap: 6, fontSize: 13 }}><b>History</b>{d.history.map((h, i) => <div key={i}>{HISTORY[h.action] ?? LABEL[h.action as Action] ?? h.action}{typeof h.detail.to === 'string' ? ` to ${name(h.detail.to)}` : ''}{typeof h.detail.for === 'string' ? `, for ${name(h.detail.for)}` : ''}{typeof h.detail.people === 'number' ? ` (${h.detail.people})` : ''}{typeof h.detail.chosen === 'string' ? `: ${h.detail.chosen}` : ''}{typeof h.detail.note === 'string' ? `: "${h.detail.note}"` : ''} <span style={small}>{h.staff_id ? name(h.staff_id) : 'Automatic'}, {when(h.created_at)}</span></div>)}</div></Card>
        </div>
      </div>
    </div>
  )
}

function AddList({ onAdd, busy }: { onAdd: (body: Record<string, unknown>, what: string) => Promise<void>; busy: boolean }) {
  const [what, setWhat] = useState('')
  if (busy) return <span style={small}>Working…</span>
  return <><select aria-label="Add to the list" style={field} value={what} onChange={e => setWhat(e.target.value)}><option value="">Add to the list…</option><option value="people">People</option>{Object.entries(USE_LABEL).map(([k, v]) => <option key={k} value={k}>Companies: {v.toLowerCase()}</option>)}</select>
    {what && <ListInput key={what} kind={what === 'people' ? 'people' : 'companies'} useLabel={what === 'people' ? 'Add people' : 'Add companies'} onUse={async rows => { await onAdd(what === 'people' ? { action: 'add_people', rows } : { action: 'add_companies', use: what, rows }, what === 'people' ? 'people' : 'companies'); setWhat('') }} />}</>
}

function People({ url, d, cats, version, busy, send, canList }: { url: string; d: Data; cats: string[]; version: number; busy: boolean; send: (b: Record<string, unknown>, path?: string) => Promise<Record<string, unknown> | null>; canList: boolean }) {
  const [status, setStatus] = useState(''), [page, setPage] = useState(0), [rows, setRows] = useState<{ people: Person[]; more: boolean } | null>(null), [picked, setPicked] = useState<string[]>([]), [open, setOpen] = useState<string | null>(null), [choose, setChoose] = useState<string | null>(null), [err, setErr] = useState('')
  useEffect(() => { let on = true; void api<{ people: Person[]; more: boolean }>(`${url}/people?page=${page}&status=${status}`).then(r => { if (!on) return; if (r.error) setErr(r.error); else { setErr(''); setRows(r) } }); return () => { on = false } }, [url, page, status, version])
  const c = d.counts, review = d.mayWork && ['drt_review', 'delivered'].includes(d.request.stage) && !d.request.side?.match(/hold|cancel/) && !(d.request.stage === 'drt_review' && d.request.approvals.review)
  const op = async (body: Record<string, unknown>) => { if (await send(body, '/people')) { setPicked([]); setOpen(null); setChoose(null) } }
  if (!c.total) return <Card padded><b style={{ fontSize: 13 }}>People</b><div style={small}>Nobody on the list yet.</div></Card>
  return (
    <Card padded><div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><b style={{ fontSize: 13 }}>{d.drt ? 'People' : 'People (a sample of 10)'}</b>
        <select aria-label="Show" style={field} value={status} onChange={e => { setStatus(e.target.value); setPage(0); setPicked([]) }}><option value="">Everyone ({c.total.toLocaleString('en-GB')})</option>{Object.entries(STATUS).filter(([k]) => c[k]).map(([k, [l]]) => <option key={k} value={k}>{l} ({c[k].toLocaleString('en-GB')})</option>)}{c.failed > 0 && <option value="failed">Not sent, with a reason ({c.failed})</option>}</select>
        {review && c.needs_completion > 0 && <Button variant="ghost" disabled={busy} onClick={() => void op({ op: 'retry', all: true })}>Try everyone who needs a look again</Button>}
        {picked.length > 0 && (review || canList) && <><span style={small}>{picked.length} chosen</span>{review && <Button variant="ghost" disabled={busy} onClick={() => void op({ op: 'retry', ids: picked })}>Try again</Button>}<Button variant="ghost" disabled={busy} onClick={() => void op({ op: 'drop', ids: picked })}>Remove</Button><Button variant="ghost" disabled={busy} onClick={() => void op({ op: 'restore', ids: picked })}>Put back</Button></>}
        {d.drt && <a style={{ fontSize: 13, marginLeft: 'auto' }} href={`${url}/export`}>Download as CSV</a>}
      </div>
      {err && <span style={{ color: 'var(--red)', fontSize: 13 }}>{err}</span>}
      <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>{(review || canList) && <th style={th}><input type="checkbox" aria-label="Choose all on this page" checked={!!rows?.people.length && rows.people.every(p => picked.includes(p.id))} onChange={e => setPicked(e.target.checked ? (rows?.people ?? []).map(p => p.id) : [])} /></th>}{['Person', 'Company', 'Email', ...(d.request.wants_phone ? ['Phone'] : []), 'Category', 'Status'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{rows?.people.map(p => {
          const i = p.input ?? {}, name = p.name || [i.firstName, i.lastName].filter(Boolean).join(' ') || i.email || i.linkedinUrl || 'Unknown', link = p.linkedinUrl || i.linkedinUrl, canFix = review && !p.sent_at && ['ready', 'needs_completion'].includes(p.status), cols = (review || canList ? 1 : 0) + (d.request.wants_phone ? 6 : 5)
          return [<tr key={p.id}>
            {(review || canList) && <td style={td}><input type="checkbox" aria-label={`Choose ${name}`} checked={picked.includes(p.id)} onChange={e => setPicked(e.target.checked ? [...picked, p.id] : picked.filter(x => x !== p.id))} /></td>}
            <td style={td}>{link && /^https?:/i.test(link) ? <a href={link} target="_blank" rel="noreferrer">{name}</a> : name}<div style={small}>{p.jobTitle ?? i.jobTitle}{p.country ?? i.country ? `, ${p.country ?? i.country}` : ''}</div></td>
            <td style={td}>{p.company?.name ?? i.company}<div style={small}>{p.company?.domain ?? i.domain}</div></td>
            <td style={td}>{p.email ? <>{p.email.address} <Badge color={p.email.status === 'good' ? 'teal' : p.email.status === 'risky' ? 'amber' : 'grey'}>{p.email.status}</Badge></> : '—'}</td>
            {d.request.wants_phone && <td style={td}>{p.phones ? p.phones.map(x => <div key={x.phone}>{x.phone}{x.do_not_call && <Badge color="red">do not call</Badge>}</div>) : p.hasPhone ? 'Found' : '—'}</td>}
            <td style={td}>{(p.l2.length ? p.l2 : p.company?.l2 ?? []).join('; ') || (p.company?.guess ? <span style={small}>Maybe {p.company.guess.join('; ')}</span> : '—')}</td>
            <td style={td}><Badge color={p.send_error ? 'red' : STATUS[p.status]?.[1] ?? 'grey'}>{p.sent_at ? 'In HubSpot' : p.send_error ? 'Not sent' : STATUS[p.status]?.[0] ?? p.status}</Badge>{[...p.why, ...p.notes, ...(p.send_error ? [p.send_error] : [])].map(x => <div key={x} style={small}>{x}</div>)}
              {canFix && <div style={{ display: 'flex', gap: 6, paddingTop: 4 }}><Button variant="ghost" onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Close' : 'Correct'}</Button>{p.reasons.includes('job_change') && <Button variant="ghost" disabled={busy} onClick={() => void op({ op: 'keep_email', ids: [p.id] })}>Keep the email in HubSpot</Button>}{p.reasons.includes('company_match') && <Button variant="ghost" onClick={() => setChoose(choose === p.id ? null : p.id)}>{choose === p.id ? 'Close' : 'Choose the company'}</Button>}</div>}</td>
          </tr>, choose === p.id && <tr key={`${p.id}-company`}><td colSpan={cols} style={td}><ChooseCompany url={url} personId={p.id} name={p.company?.name ?? ''} busy={busy} onPick={hubspotId => void op({ op: 'company', ids: [p.id], hubspotId })} /></td></tr>, open === p.id && <tr key={`${p.id}-fix`}><td colSpan={cols} style={td}><Fix p={p} cats={cats} busy={busy} onSave={(fix, l2) => void op({ op: 'fix', ids: [p.id], fix, ...(l2.length ? { l2 } : {}) })} /></td></tr>]
        })}</tbody>
      </table></div>
      {rows && !rows.people.length && <div style={small}>Nobody here.</div>}
      {d.drt && (page > 0 || rows?.more) && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Button variant="ghost" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button><span style={{ fontSize: 13 }}>Page {page + 1}</span><Button variant="ghost" disabled={!rows?.more} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </div></Card>
  )
}

type Choice = { id: string; name: string; domain: string | null; country: string | null; contacts: number; sameWebsite: boolean; url: string }
function ChooseCompany({ url, personId, name, busy, onPick }: { url: string; personId: string; name: string; busy: boolean; onPick: (id: string) => void }) {
  const [q, setQ] = useState(''), [asked, setAsked] = useState(''), [list, setList] = useState<Choice[] | null>(null), [err, setErr] = useState('')
  useEffect(() => { let on = true; void api<{ choices: Choice[] }>(`${url}/people?companyOf=${personId}&q=${encodeURIComponent(asked)}`).then(r => { if (!on) return; if (r.error) setErr(r.error); else { setErr(''); setList(r.choices) } }); return () => { on = false } }, [url, personId, asked])
  return <div style={{ display: 'grid', gap: 10 }}>
    <span style={{ fontSize: 13 }}>Which HubSpot company is <b>{name}</b>? The answer is kept for everyone at this company.</span>
    <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); setAsked(q) }}><input aria-label="Search HubSpot companies" style={field} placeholder={name} value={q} onChange={e => setQ(e.target.value)} /><Button variant="ghost" type="submit">Search HubSpot</Button></form>
    {err && <span role="alert" style={{ color: 'var(--red)', fontSize: 13 }}>{err}</span>}{!list && !err && <span style={small}>Searching…</span>}
    {list?.map(c => <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}><div style={{ flex: 1, minWidth: 220 }}><a href={c.url} target="_blank" rel="noreferrer">{c.name}</a> <span style={small}>{[c.domain, c.country, `${c.contacts.toLocaleString('en-GB')} contacts`].filter(Boolean).join(', ')}</span>{c.sameWebsite && <> <Badge color="amber">same website</Badge></>}</div><Button variant="ghost" disabled={busy} onClick={() => onPick(c.id)}>Use this one</Button></div>)}
    {list && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><Button variant="ghost" disabled={busy} onClick={() => onPick('new')}>None of these: make a new company</Button></div>}
  </div>
}

function Fix({ p, cats, busy, onSave }: { p: Person; cats: string[]; busy: boolean; onSave: (fix: Record<string, string>, l2: string[]) => void }) {
  const was: Record<string, string> = { firstName: p.name.split(' ')[0] ?? '', lastName: p.name.split(' ').slice(1).join(' '), jobTitle: p.jobTitle ?? '', company: p.company?.name ?? '', website: p.company?.domain ?? '', country: p.country ?? '', linkedinUrl: p.linkedinUrl ?? '', email: p.email?.address ?? '' }
  const [f, setF] = useState(was), [l2, setL2] = useState<string[]>(p.company?.l2.length ? p.company.l2 : p.company?.guess ?? []), names: Record<string, string> = { firstName: 'First name', lastName: 'Last name', jobTitle: 'Job title', company: 'Company', website: 'Website', country: 'Country', linkedinUrl: 'LinkedIn link', email: 'Email (it will be checked)' }
  const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => v.trim() && v.trim() !== was[k])), catsChanged = l2.join() !== (p.company?.l2 ?? []).join() && l2.length > 0
  return <div style={{ display: 'grid', gap: 10 }}>
    <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>{Object.entries(names).map(([k, l]) => <label key={k} style={{ ...small, display: 'grid', gap: 3 }}>{l}<input style={field} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>)}</div>
    {p.company && <Label text="Category (L2) of the company" hint={p.company.guessWhy ?? 'It applies to everyone at this company.'}><Many value={l2} onChange={setL2} options={cats} placeholder="Add a category…" /></Label>}
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Button disabled={busy || (!Object.keys(changed).length && !catsChanged)} onClick={() => onSave(changed, catsChanged ? l2 : [])}>Save and check again</Button><span style={small}>Only a changed name, company, link or email can use credits.</span></div>
  </div>
}
