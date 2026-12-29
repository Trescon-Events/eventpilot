'use client'
import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useBreadcrumbLabel } from '@/app/lib/nav/breadcrumb-labels'
import { api, Err, field, Label, Many, small, td, th } from '@/app/components/smart-data/kit'
import type { Filters, FilterKey, Place } from '@/app/lib/smart-data/filters'
import type { Preview } from '@/app/lib/smart-data/find'
import type { Source, SourceCompany } from '@/app/lib/smart-data/sources'
import { SENIORITIES, SIZES, USE_LABEL } from '@/app/lib/smart-data/summary'

type SourceRow = Source & { companies: SourceCompany[]; total: number }
type Data = {
  request: { name: string; number: number; wanted: number | null; estimate: number; brief: { directory?: string; description?: string } }; mayWork: boolean; filters: Filters; fresh: boolean; industries: string[]; categories: string[]; sources: SourceRow[]; files: { id: string; name: string }[]
  jobs: { id: string; kind: string; status: string; paused_why: string | null }[]; people: number; companies: { at: number; atBare: number; similar: number; similarBare: number; excluded: number; excludedPeople: number; elsewhere: number }; most: number; named: string[]; sisters: number
}
type Shown = Preview & { filters_used: Filters }
type Send = (body: Record<string, unknown>, busy: string) => Promise<Record<string, unknown> | null>
const n = (x: number) => x.toLocaleString('en-GB')
const same = (a: Filters, b: Filters) => JSON.stringify(a) === JSON.stringify(b)
const drop = (f: Filters, keys: FilterKey[]): Filters => { const o = { ...f }; for (const k of keys) { if (k === 'sector') { o.industries = []; o.keywords = []; o.l2 = [] } else if (k === 'companies') o.listOnly = false; else o[k] = [] } return o }

export default function FindPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params), url = `/api/smart-data/requests/${id}/find`
  const [d, setD] = useState<Data | null>(null), [f, setF] = useState<Filters | null>(null), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState('')
  useBreadcrumbLabel(id, d ? `${d.request.number}. ${d.request.name}` : undefined)
  const load = useCallback(() => api<Data>(url).then(r => { if (r.error) setErr(r.error); else { setD(r); setF(had => had ?? r.filters) } }), [url])
  useEffect(() => { void load() }, [load])
  const working = !!d?.jobs.some(j => j.status !== 'paused')
  useEffect(() => { if (!working) return; const t = setInterval(() => void load(), 4000); return () => clearInterval(t) }, [working, load])
  const send: Send = async (body, what) => {
    setBusy(what); setErr(''); setMsg('')
    const r = await api<Record<string, unknown>>(url, body)
    setBusy('')
    if (r.error) { setErr(r.error); return null }
    return r
  }
  if (!d || !f) return <div><PageHeader eyebrow="Smart Data" title="Find companies and people" /><div style={{ padding: 24 }}><Err>{err}</Err>{!err && <Card padded>Loading…</Card>}</div></div>
  const paused = d.jobs.find(j => j.status === 'paused'), can = d.mayWork && !busy
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Find companies and people" description={`For ${d.request.number}. ${d.request.name}`} actions={<Link href={`/smart-data/requests/${id}`} style={{ fontSize: 13 }}>Back to the request</Link>} />
      <div style={{ padding: 24, display: 'grid', gap: 14, maxWidth: 1180 }}>
        <Err>{err}</Err>{msg && <Card padded color="teal"><span role="status">{msg}</span></Card>}
        {!d.mayWork && <Card padded color="amber">You can look, but only the DRT member on this request, or the DRT lead, can change the list, and only while it is being built.</Card>}
        {paused && <Card padded color="amber">Paused: {paused.paused_why}. Press Resume on the request once this is sorted out.</Card>}
        <Card padded><div style={{ fontSize: 13, display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          <span><b>{n(d.people)}</b> people on the list</span><span><b>{n(d.companies.at)}</b> companies to look in</span><span><b>{n(d.companies.similar)}</b> example companies</span>
          <span><b>{n(d.companies.excluded)}</b> companies and <b>{n(d.companies.excludedPeople)}</b> people left out{d.companies.elsewhere ? `, ${n(d.companies.elsewhere)} of them from other requests for this event` : ''}</span><span>Estimate: about {n(d.request.estimate)} credits</span>
        </div></Card>

        <Lists d={d} can={can} busy={busy} send={send} load={load} setMsg={setMsg} />
        <People d={d} f={f} setF={setF} can={can} busy={busy} send={send} load={load} setMsg={setMsg} />
        <MoreCompanies d={d} f={f} can={can} busy={busy} send={send} load={load} setMsg={setMsg} />
        <LeaveOut can={can} busy={busy} send={send} load={load} setMsg={setMsg} />
      </div>
    </div>
  )
}
type Part = { can: boolean; busy: string; send: Send; load: () => Promise<void>; setMsg: (s: string) => void }

function Lists({ d, can, busy, send, load, setMsg }: Part & { d: Data }) {
  const [link, setLink] = useState(d.request.brief.directory ?? ''), files = d.files.filter(x => /\.(pdf|docx|png|jpe?g)$/i.test(x.name)), bare = d.companies.atBare + d.companies.similarBare, looking = d.jobs.some(j => j.kind === 'websites')
  const read = async (what: object) => { if (await send({ op: 'read', ...what }, 'read')) { setMsg('Reading has started. A long directory can take a few minutes. You can close this page.'); await load() } }
  return (
    <Card padded><div style={{ display: 'grid', gap: 12 }}><b style={{ fontSize: 14 }}>Companies from a directory or file</b>
      <Label text="Exhibitor, sponsor or member page" hint="Every page of the list is read, and each company's own page is opened for its website and country."><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input aria-label="Directory link" type="url" style={{ ...field, minWidth: 'min(100%, 420px)' }} placeholder="https://…" value={link} onChange={e => setLink(e.target.value)} /><Button disabled={!can || !link.trim()} onClick={() => void read({ url: link })}>{busy === 'read' ? 'Starting…' : 'Read this page'}</Button>
      </div></Label>
      <Label text="PDF, Word or picture" hint={files.length ? 'From the files on this request.' : 'Add the file on the request page, under Files. It then appears here. Excel and CSV lists are added there under Companies.'}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{files.map(x => <Button key={x.id} variant="ghost" disabled={!can} onClick={() => void read({ fileId: x.id })}>Read {x.name}</Button>)}</div></Label>
      {bare > 0 && <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}><span>{n(bare)} of the companies on this request {bare === 1 ? 'has' : 'have'} no website, so Apollo and HubSpot cannot be searched for them.</span>
        <Button variant="ghost" disabled={!can || looking} onClick={async () => { const r = await send({ op: 'websites' }, 'websites'); if (r) { setMsg('Looking for the websites. This goes on in the background.'); await load() } }}>{looking ? 'Looking for websites…' : `Find the websites (up to ${n(bare)} credits)`}</Button>{looking && <Button variant="ghost" disabled={!can} onClick={async () => { if (await send({ op: 'stop_websites' }, 'stop')) await load() }}>Stop looking</Button>}</div>}
      {d.sources.map(s => <SourceCard key={s.id} s={s} can={can} busy={busy} send={send} load={load} setMsg={setMsg} />)}
    </div></Card>
  )
}

function SourceCard({ s, can, busy, send, load, setMsg }: Part & { s: SourceRow }) {
  const [as, setAs] = useState(s.kind === 'similar' || s.kind === 'search' ? 'at' : ''), [off, setOff] = useState<Record<string, boolean>>({}), [find, setFind] = useState('')
  const on = (c: SourceCompany) => off[c.id] ?? c.keep, kept = s.companies.filter(on).length, shown = s.companies.filter(c => !find || `${c.name} ${c.domain ?? ''} ${c.country ?? ''}`.toLowerCase().includes(find.toLowerCase()))
  const tick = async (list: SourceCompany[], to: boolean) => { setOff(o => ({ ...o, ...Object.fromEntries(list.map(c => [c.id, to])) })); if (!await send({ op: 'tick', sourceId: s.id, on: to, ids: list.map(c => c.id) }, 'tick')) { setOff({}); await load() } }
  const reading = s.status === 'reading'
  return (
    <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: 12, display: 'grid', gap: 8, fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}><b style={{ overflowWrap: 'anywhere' }}>{s.label}</b><span style={small}>{reading ? `Reading… ${n(s.total)} companies so far` : s.status === 'failed' ? 'Could not be read' : `${n(s.total)} companies, ${n(s.companies.filter(c => c.domain).length)} with a website`}{s.added_as ? `. Added: ${USE_LABEL[s.added_as].toLowerCase()}` : ''}</span></div>
      {s.notes.map(x => <div key={x} style={{ color: s.status === 'failed' ? 'var(--red)' : 'var(--ink3)' }}>{x}</div>)}
      {s.total > 0 && <details open={!reading && !s.added_as}><summary style={{ cursor: 'pointer' }}>Look through the companies</summary>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '8px 0' }}><input aria-label="Search this list" style={field} placeholder="Search this list" value={find} onChange={e => setFind(e.target.value)} /><Button variant="ghost" disabled={!can || reading} onClick={() => void tick(shown, true)}>Tick {find ? 'these' : 'all'}</Button><Button variant="ghost" disabled={!can || reading} onClick={() => void tick(shown, false)}>Untick {find ? 'these' : 'all'}</Button></div>
        <div style={{ maxHeight: 340, overflow: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={th} /><th style={th}>Company</th><th style={th}>Website</th><th style={th}>Country</th><th style={th} /></tr></thead>
          <tbody>{shown.slice(0, 1000).map(c => <tr key={c.id} style={{ opacity: on(c) ? 1 : 0.55 }}><td style={td}><input type="checkbox" aria-label={`Use ${c.name}`} disabled={!can || reading} checked={on(c)} onChange={e => void tick([c], e.target.checked)} /></td><td style={td}>{c.name}</td><td style={td}>{c.domain ?? <span style={small}>Not shown there</span>}</td><td style={td}>{c.country}</td><td style={{ ...td, ...small }}>{c.info}</td></tr>)}</tbody></table>
          {shown.length > 1000 && <div style={small}>The first 1,000 are shown. All {n(kept)} ticked ones are used.</div>}</div>
      </details>}
      {<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {!reading && s.total > 0 && <><select aria-label="What these companies are for" style={field} value={as} disabled={!can} onChange={e => setAs(e.target.value)}><option value="">What are these companies for?</option>{Object.entries(USE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <Button disabled={!can || !as || !kept} onClick={async () => { const r = await send({ op: 'use_source', sourceId: s.id, use: as }, 'use'); if (r) { setMsg(`${n(Number(r.added))} companies added${r.repeated ? `, ${n(Number(r.repeated))} were already there` : ''}: ${USE_LABEL[as].toLowerCase()}.`); await load() } }}>{busy === 'use' ? 'Adding…' : `Add all ${n(kept)} companies to this request`}</Button></>}
        <Button variant="ghost" disabled={!can} onClick={async () => { if (await send({ op: 'remove_source', sourceId: s.id }, 'remove')) await load() }}>{reading ? 'Stop reading and remove' : 'Remove this list'}</Button>
      </div>}
    </div>
  )
}

function People({ d, f, setF, can, busy, send, load, setMsg }: Part & { d: Data; f: Filters; setF: (f: Filters) => void }) {
  const [text, setText] = useState(''), [read, setRead] = useState<string[]>([]), [res, setRes] = useState<Partial<Record<Place, Shown>>>({})
  const set = (p: Partial<Filters>) => setF({ ...f, ...p })
  const look = async (at: Place, using = f) => { setF(using); const r = await send({ op: 'preview', at, filters: using }, `look-${at}`) as unknown as Shown | null; if (r) { setRes(x => ({ ...x, [at]: r })); setF(r.filters_used) } }
  const add = async (at: Place, limit: number) => {
    const r = await send({ op: 'add', at, filters: res[at]!.filters_used, limit }, `add-${at}`)
    if (!r) return
    setMsg(`${n(Number(r.added))} people added.${r.repeated ? ` ${n(Number(r.repeated))} were already on the list.` : ''}${r.excluded ? ` ${n(Number(r.excluded))} are excluded for this event.` : ''}${r.unusable ? ` ${n(Number(r.unusable))} had too little to look them up.` : ''}${r.cut ? ` ${r.cut}` : ''}`); await load()
  }
  const askedHubspot = !!res.hubspot && same(res.hubspot.filters_used, f)
  return (
    <Card padded><div style={{ display: 'grid', gap: 14 }}><b style={{ fontSize: 14 }}>Find people</b>
      <Label text="Describe who you need" hint="This fills in the filters below. The search uses only the filters, so check them.">
        {d.request.brief.description && <span style={small}>Asked for: &ldquo;{d.request.brief.description}&rdquo;</span>}
        <textarea aria-label="Describe who you need" style={{ ...field, minHeight: 56, width: '100%' }} value={text} onChange={e => setText(e.target.value)} placeholder="For example: heads of digital at mid-sized banks and insurers in the GCC" />
        <div><Button variant="ghost" disabled={!can || !(text.trim() || d.request.brief.description)} onClick={async () => { const r = await send({ op: 'draft', text }, 'draft') as unknown as { filters: Filters; notes: string[] } | null; if (r) { setF({ ...r.filters, listOnly: f.listOnly }); setRead(r.notes) } }}>{busy === 'draft' ? 'Reading…' : 'Turn this into filters'}</Button></div>
        {read.map(x => <span key={x} style={small}>{x}</span>)}</Label>
      <div style={{ display: 'grid', gap: 14, alignItems: 'start', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))' }}>
        <Label text="Job titles"><Many value={f.titles} onChange={titles => set({ titles })} placeholder="Type a title and press Enter" /></Label>
        <Label text="Level"><Many value={f.seniorities} onChange={seniorities => set({ seniorities })} options={SENIORITIES} placeholder="Add a level" /></Label>
        <Label text="Country they work in"><Many value={f.countries} onChange={countries => set({ countries })} placeholder="Type a country and press Enter" /></Label>
        <Label text="Company size" hint="Apollo only."><Many value={f.sizes} onChange={sizes => set({ sizes })} options={SIZES} placeholder="Add a size" /></Label>
        <Label text="Industry" hint="Apollo's own industries."><Many value={f.industries} onChange={industries => set({ industries })} options={d.industries} placeholder="Add an industry" /></Label>
        <Label text="Keywords" hint="Apollo only, for a sector that has no industry of its own."><Many value={f.keywords} onChange={keywords => set({ keywords })} placeholder="Type a keyword and press Enter" /></Label>
        <Label text="Trescon categories" hint="HubSpot only."><Many value={f.l2} onChange={l2 => set({ l2 })} options={d.categories} placeholder="Add a category" /></Label>
        <Label text="Companies"><label style={{ display: 'flex', gap: 7, fontSize: 13, alignItems: 'center' }}><input type="checkbox" checked={f.listOnly} disabled={!d.companies.at && !f.listOnly} onChange={e => set({ listOnly: e.target.checked })} />Only at the {n(d.companies.at)} companies listed on this request</label></Label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><Button disabled={!can} onClick={() => void look('hubspot')}>{busy === 'look-hubspot' ? 'Searching HubSpot…' : 'Search HubSpot first'}</Button>
        <Button variant={askedHubspot ? 'teal' : 'ghost'} disabled={!can || !askedHubspot} onClick={() => void look('apollo')}>{busy === 'look-apollo' ? 'Searching Apollo…' : 'Search Apollo'}</Button><span style={small}>{askedHubspot ? 'Both searches are free.' : 'Apollo opens once these filters have been tried in HubSpot, where people cost nothing to find.'}</span></div>
      {(['hubspot', 'apollo'] as const).map(at => res[at] && <Result key={at} at={at} r={res[at]} changed={!same(res[at].filters_used, f)} wanted={d.request.wanted} most={d.most} can={can} busy={busy} onAdd={x => add(at, x)} onDrop={keys => look(at, drop(f, keys))} />)}
    </div></Card>
  )
}

function Result({ at, r, changed, wanted, most, can, busy, onAdd, onDrop }: { at: Place; r: Shown; changed: boolean; wanted: number | null; most: number; can: boolean; busy: string; onAdd: (n: number) => Promise<void>; onDrop: (k: FilterKey[]) => Promise<void> }) {
  const all = Math.min(r.total, most), [some, setSome] = useState(String(wanted && wanted < r.total ? wanted : Math.min(100, r.total))), few = Math.floor(Number(some)), adding = busy === `add-${at}`
  return (
    <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: 12, display: 'grid', gap: 10, fontSize: 13, opacity: changed ? 0.6 : 1 }}>
      <div><b>{r.sentence}</b> {r.total ? `${r.about ? 'About ' : ''}${n(r.total)} ${r.total === 1 ? 'person' : 'people'}.` : 'Nobody was found.'}</div>
      {changed && <div>The filters have changed since. Search again to see the new result.</div>}
      {r.notes.map(x => <div key={x} style={small}>{x}</div>)}
      {!r.total && <div style={{ display: 'grid', gap: 8 }}>
        <div>{r.blame ? r.fixes.length ? <>The filter that leaves nobody is <b>{r.blame}</b>.</> : <>Nobody matches <b>{r.blame}</b> at all. Check how it is written.</> : r.filters.length ? 'No single filter is responsible, and neither is any pair. Remove several, or check how they are written.' : 'Check how the filters are written.'}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{r.fixes.map(x => <Button key={x.label} variant="ghost" disabled={!can || changed} onClick={() => void onDrop(x.keys)}>Remove {x.label} (finds {n(x.total)})</Button>)}</div></div>}
      {r.total > 0 && r.filters.length > 0 && <details><summary style={{ cursor: 'pointer' }}>What each filter does</summary><table style={{ borderCollapse: 'collapse' }}><thead><tr><th style={th}>Filter</th><th style={th}>People without it</th><th style={th}>People it leaves out</th></tr></thead><tbody>{r.filters.map(x => <tr key={x.label}><td style={td}>{x.label}</td><td style={td}>{n(x.total)}</td><td style={td}>{n(Math.max(0, x.total - r.total))}</td></tr>)}</tbody></table></details>}
      {r.sample.length > 0 && <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={th}>Examples</th><th style={th}>Job title</th><th style={th}>Company</th><th style={th}>Why they match</th></tr></thead>
        <tbody>{r.sample.map((p, i) => <tr key={i}><td style={td}>{p.name || 'Name not shown'}</td><td style={td}>{p.title}</td><td style={td}>{p.company}</td><td style={{ ...td, ...small }}>{p.why.join('. ')}</td></tr>)}</tbody></table>{at === 'apollo' && <div style={small}>Apollo shows first names only until someone is looked up.</div>}</div>}
      {r.total > 0 && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button disabled={!can || changed} onClick={() => void onAdd(all < r.total ? all : most)}>{adding ? 'Adding…' : all < r.total ? `Add the first ${n(all)} people to this request` : `Add all ${n(all)} people to this request`}</Button>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Button variant="ghost" disabled={!can || changed || !(few > 0)} onClick={() => void onAdd(few)}>Add only</Button><input aria-label="How many to add" type="number" min={1} max={all} style={{ ...field, width: 90 }} value={some} onChange={e => setSome(e.target.value)} /></span>
        <span style={small}>{at === 'apollo' ? `Adding is free. Their details cost about ${n(all)} credits, after the list is approved.` : 'Adding is free. Details that are missing or old may cost credits, after the list is approved.'}</span></div>}
    </div>
  )
}

function MoreCompanies({ d, f, can, busy, send, load, setMsg }: Part & { d: Data; f: Filters }) {
  const [pages, setPages] = useState('1'), [group, setGroup] = useState<string[]>([]), seeds = d.companies.similar - d.companies.similarBare
  const go = async (how: 'search' | 'similar') => { const r = await send({ op: 'companies', how, filters: f, pages: Number(pages) }, how); if (r) { setMsg(`${n(Number(r.found))} new companies found, using ${n(Number(r.credits))} credits. Look through them at the top of this page.`); await load() } }
  return (
    <Card padded><div style={{ display: 'grid', gap: 10, fontSize: 13 }}><b style={{ fontSize: 14 }}>Find more companies in Apollo</b>
      <span style={small}>Uses the industry, keywords, country and size chosen above. You look through the result before any of it is used.</span>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>How many to look at<select style={field} value={pages} onChange={e => setPages(e.target.value)}>{[1, 2, 3, 5].map(x => <option key={x} value={x}>{x * 100} ({x} {x === 1 ? 'credit' : 'credits'})</option>)}</select></label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="ghost" disabled={!can || !(f.industries.length || f.keywords.length)} onClick={() => void go('search')}>{busy === 'search' ? 'Searching…' : 'Find companies with these filters'}</Button>
        <Button variant="ghost" disabled={!can || !seeds} onClick={() => void go('similar')}>{busy === 'similar' ? 'Searching…' : `Find companies similar to your ${n(seeds)} examples (up to 2 credits more)`}</Button></div>
      {!seeds && <span style={small}>For similar companies, first add examples with a website, as &ldquo;{USE_LABEL.similar}&rdquo;.</span>}
      <Label text="Sister companies" hint={`Other companies of the same group, found by name. A search at one company does not show people at its sisters. Up to ${d.sisters} at a time.`}>
        {d.named.length ? <Many value={group} onChange={setGroup} options={d.named} placeholder="Choose a company on this request" /> : <span style={small}>Add companies to this request first.</span>}
        <div><Button variant="ghost" disabled={!can || !group.length || group.length > d.sisters} onClick={async () => { const r = await send({ op: 'sisters', names: group }, 'sisters'); if (r) { setGroup([]); setMsg(`${Number(r.found) === 1 ? '1 sister company' : `${n(Number(r.found))} sister companies`} found, using ${n(Number(r.credits))} ${Number(r.credits) === 1 ? 'credit' : 'credits'}. ${Number(r.found) ? 'Look through the list' : 'See the notes'} at the top of this page.`); await load() } }}>{busy === 'sisters' ? 'Searching…' : `Find sister companies${group.length ? ` (up to ${group.length} ${group.length === 1 ? 'credit' : 'credits'})` : ''}`}</Button></div></Label>
    </div></Card>
  )
}

function LeaveOut({ can, busy, send, load, setMsg }: Part) {
  const [t, setT] = useState('')
  return (
    <Card padded><div style={{ display: 'grid', gap: 10, fontSize: 13 }}><b style={{ fontSize: 14 }}>Leave people out</b>
      <span style={small}>They are left out of every request for this event. To leave out companies, add them as &ldquo;{USE_LABEL.exclude}&rdquo;.</span>
      <textarea aria-label="LinkedIn links to leave out" style={{ ...field, minHeight: 56, width: '100%' }} value={t} onChange={e => setT(e.target.value)} placeholder="Paste LinkedIn links, one per line" />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Button variant="ghost" disabled={!can || !t.trim()} onClick={async () => { const r = await send({ op: 'exclude_people', links: t.split(/\s+/).filter(Boolean) }, 'leave'); if (r) { setT(''); setMsg(`${n(Number(r.added))} people will be left out.${r.repeated ? ` ${n(Number(r.repeated))} were already on the list.` : ''}${r.unusable ? ` ${n(Number(r.unusable))} are not normal profile links, so they were not used.` : ''}`); await load() } }}>{busy === 'leave' ? 'Saving…' : 'Leave them out'}</Button><Button variant="ghost" disabled={!can || !t.trim()} onClick={async () => { const r = await send({ op: 'let_back', links: t.split(/\s+/).filter(Boolean) }, 'back'); if (r) { setT(''); setMsg(r.back || r.relisted ? `${n(Number(r.back))} people are no longer left out for this event. ${n(Number(r.relisted))} are back on lists that are still being built.` : 'None of these people were left out.'); await load() } }}>Put them back</Button></div>
    </div></Card>
  )
}
