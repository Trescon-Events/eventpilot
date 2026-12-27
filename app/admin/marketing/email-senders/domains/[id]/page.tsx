'use client'
import { use, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useLinks } from '@/app/lib/email-senders/useLinks'
import { AssignCard, LinkRow } from '../../LinkParts'
import EditForm, { DOMAIN_FIELDS } from '../../EditForm'
import HistoryCard from '../../HistoryCard'
import ReadingsCard from '../../ReadingsCard'
import { overallScore, scoreColor } from '@/app/lib/email-senders/score'
import { setupChecklist } from '@/app/lib/email-senders/planning'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { KIND_LABEL, AUDIENCE_LABEL, LIFECYCLE_LABEL, warmupInfo, dnsColor, type Finding } from '@/app/lib/email-senders/types'

/* One domain: where it lives, what it is for, its mailboxes. DNS records, health, events and history tabs arrive with the next slices. */
export default function DomainDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { data, err } = useRegistry()
  const L = useLinks()
  const d = data?.domains.find(x => x.id === id)
  const tenant = data?.tenants.find(t => t.id === d?.tenant_id)
  const bump = 0
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'overview' | 'health' | 'setup' | 'history'>('overview')
  const [msg, setMsg] = useState('')
  const chk = data?.checks[id]
  async function checkNow() {
    setBusy(true); setMsg('')
    const r = await fetch('/api/marketing/email-senders/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domainId: id }) }).then(x => x.json()).catch(() => ({ error: 'Check failed.' }))
    if (r.error) { setMsg(r.error); setBusy(false) } else window.location.reload()
  }
  const overall = d && data ? overallScore(d, chk, data.blocklists[id], data.readings[id] ?? []) : null
  async function api(method: string, url: string, body: object): Promise<string | null> {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => ({ error: 'Failed.' }))
    if (r.error) return r.error
    window.location.reload(); return null
  }
  const dot = (l: Finding['level']) => (l === 'ok' ? '✅' : l === 'warn' ? '⚠️' : '❌')
  const bl = data?.blocklists[id]
  const mxR = chk?.raw?.mx_result
  const parts = chk ? [
    { name: 'Mail server (MX)', pts: mxR?.points ?? 0, max: 5, f: mxR?.findings ?? [], found: chk.raw.mx.join(', ') },
    { name: 'SPF (who may send)', pts: chk.spf.points, max: 10, f: chk.spf.findings, found: chk.spf.record },
    { name: 'DKIM (signing keys)', pts: chk.dkim.points, max: 15, f: chk.dkim.findings, found: chk.dkim.selectors.join(', ') },
    { name: 'DMARC (policy)', pts: chk.dmarc.points, max: 10, f: chk.dmarc.findings, found: chk.dmarc.record },
  ] : []
  const boxes = (data?.mailboxes ?? []).filter(m => m.domain_id === id)
  const row = (k: string, v: React.ReactNode) => <div style={{ display: 'flex', gap: 12, padding: '6px 0', borderTop: '1px solid var(--border, #eee)' }}><div style={{ width: 160, color: 'var(--ink3)' }}>{k}</div><div>{v ?? '—'}</div></div>
  return (
    <div style={{ padding: '24px', maxWidth: '900px' }}>
      <PageHeader eyebrow="Marketing · Email Senders" title={d?.domain ?? 'Domain'} description={d?.purpose ?? ''} backHref="/admin/marketing/email-senders/domains" backLabel="All domains" />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {err && <Card padded>{err}</Card>}
        {!data && !err && <Card padded>Loading…</Card>}
        {data && !d && <Card padded>Domain not found.</Card>}
        {d && (<>
          <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--border-light, #e5e7eb)', flexWrap: 'wrap' }}>
            {([['overview', 'Overview'], ['health', 'Health'], ['setup', 'Setup & edit'], ['history', 'History']] as const).map(([k, label]) => <button key={k} onClick={() => setTab(k)} style={{ padding: '8px 16px', border: 0, background: 'none', cursor: 'pointer', fontSize: 13.5, fontWeight: tab === k ? 800 : 600, color: tab === k ? 'var(--teal)' : 'var(--ink3)', borderBottom: tab === k ? '2px solid var(--teal)' : '2px solid transparent' }}>{label}</button>)}
          </div>
          {tab === 'overview' && <>
          <Card padded>
            {row('Kind', KIND_LABEL[d.kind])}{row('Audience', AUDIENCE_LABEL[d.audience])}{row('Status', <Badge color="teal">{LIFECYCLE_LABEL[d.lifecycle]}</Badge>)}
            {row('Tenant', tenant?.name)}{row('Registrar', d.registrar)}{row('DNS host', d.dns_host)}{row('DNS edited by', d.dns_editor === 'difc' ? 'DIFC' : d.dns_editor === 'us' ? 'Us' : d.dns_editor)}
            {row('Expiry', d.expiry_date)}{row('Notes', d.notes)}
          </Card>
          <Card padded>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Mailboxes ({boxes.length})</div>
            {boxes.length === 0 && <div style={{ color: 'var(--ink3)' }}>No mailboxes on this domain.</div>}
            {boxes.map(m => { const w = warmupInfo(m); return (
              <div key={m.id} style={{ display: 'flex', gap: 12, padding: '6px 0', borderTop: '1px solid var(--border, #eee)', alignItems: 'center' }}>
                <div style={{ flex: 1, fontWeight: 600 }}>{m.address}</div><div style={{ color: 'var(--ink3)' }}>{m.person}</div>
                <Badge color={w.status === 'Ready' ? 'teal' : 'amber'}>{w.status}{w.day ? ` · day ${w.day}/${m.warmup_days}` : ''}</Badge>
              </div>) })}
          </Card>
          <Card padded>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Events served</div>
            {!L.data || !data ? 'Loading…' : (() => { const ls = L.data.links.filter(l => l.domain_id === id || boxes.some(m => m.id === l.mailbox_id)); return ls.length === 0 ? <div style={{ color: 'var(--ink3)' }}>Not assigned to any event yet.</div> : ls.map(l => <LinkRow key={l.id} l={l} reg={data} evName={L.data!.events.find(e => e.id === l.event_id)?.name ?? 'Event'} onEnd={L.end} />) })()}
          </Card>
          {L.data && data && <AssignCard reg={data} events={L.data.events} sender={{ domainId: id }} onAdd={L.add} />}
          </>}
          {tab === 'health' && <>
          {overall && <Card padded>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <div style={{ fontWeight: 700 }}>Health score</div>
              {overall.basis === 'no checks yet' ? <Badge color="grey">not scored yet</Badge> : <Badge color={scoreColor(overall.score)}>{overall.score}/100</Badge>}
              <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{overall.basis === 'no reputation data yet' ? 'Scored out of the 80 points we can measure; reputation data appears once the domain sends real volume.' : overall.basis === 'complete' ? '' : ''}</span>
            </div>
            {overall.reasons.length === 0 ? <div style={{ fontSize: 13, marginTop: 4 }}>Nothing is costing points.</div> : overall.reasons.map((r, i) => <div key={i} style={{ fontSize: 13, marginTop: 3 }}>• {r}</div>)}
          </Card>}
          <ReadingsCard domainId={id} readings={data?.readings[id] ?? []} send={b => api('POST', '/api/marketing/email-senders/readings', b)} />
          <Card padded>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 }}>
              <div style={{ fontWeight: 700 }}>Blocklists</div>
              {bl && <Badge color={bl.ok === false ? 'red' : bl.ok ? 'teal' : 'grey'}>{bl.ok === false ? 'Listed' : bl.ok ? `Clear · ${bl.listed.points}/25` : 'Unchecked'}</Badge>}
              {bl && <span style={{ fontSize: 12, color: 'var(--ink3)' }}>checked {new Date(bl.checked_at).toLocaleString()}</span>}
            </div>
            {!bl && <div style={{ color: 'var(--ink3)' }}>Not checked yet. Press Check now in the DNS health card; this runs together with the daily check.</div>}
            {bl?.listed.results.map(r => <div key={r.list} style={{ fontSize: 13, padding: '2px 0' }}>{r.status === 'clear' ? '✅' : r.status === 'listed' ? '❌' : '⚠️'} {r.name}: {r.status}{r.code ? ` (${r.code})` : ''}</div>)}
            {bl?.listed.findings.filter(f => f.level !== 'ok').map((f, i) => <div key={i} style={{ fontSize: 13, marginTop: 4 }}>{f.text}{f.fix && <div style={{ color: 'var(--ink3)' }}>Fix: {f.fix}</div>}</div>)}
          </Card>
          <Card padded>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <div style={{ fontWeight: 700 }}>DNS health</div>
              {chk && <Badge color={dnsColor(chk.score)}>{chk.score}/40</Badge>}
              {chk && <span style={{ fontSize: 12, color: 'var(--ink3)' }}>checked {new Date(chk.checked_at).toLocaleString()}</span>}
              <div style={{ flex: 1 }} />
              <Button variant="teal" onClick={checkNow} disabled={busy}>{busy ? 'Checking…' : 'Check now'}</Button>
            </div>
            {msg && <div style={{ color: 'crimson' }}>{msg}</div>}
            {!chk && <div style={{ color: 'var(--ink3)' }}>Not checked yet. Checks run daily; press Check now to run one.</div>}
            {parts.map(p => (
              <div key={p.name} style={{ borderTop: '1px solid var(--border, #eee)', padding: '8px 0' }}>
                <div style={{ display: 'flex', gap: 8 }}><b style={{ flex: 1 }}>{p.name}</b><span>{p.pts}/{p.max}</span></div>
                {p.f.map((x, i) => <div key={i} style={{ fontSize: 13, marginTop: 3 }}>{dot(x.level)} {x.text}{x.fix && <div style={{ marginLeft: 22, color: 'var(--ink3)' }}>Fix: {x.fix}</div>}</div>)}
                {p.found && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4, wordBreak: 'break-all' }}>Found: {p.found}</div>}
              </div>))}
            <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>The health score above combines these checks with reputation and record-keeping.</div>
          </Card>
          </>}
          {tab === 'setup' && <>
          <Card padded>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Edit details</div>
            <EditForm fields={DOMAIN_FIELDS(data?.tenants ?? [])} initial={d as unknown as Record<string, unknown>} submitLabel="Save changes" onSubmit={b => api('PATCH', `/api/marketing/email-senders/domains/${id}`, b)} />
          </Card>
          <Card padded>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Setup checklist</div>
            {setupChecklist(d, boxes, chk, bl).map(c => <div key={c.label} style={{ fontSize: 13, padding: '2px 0' }}>{c.done === null ? '⏳' : c.done ? '✅' : '⬜'} {c.label}{c.done === false && c.hint ? <span style={{ color: 'var(--ink3)' }}> — {c.hint}</span> : null}{c.done === null ? <span style={{ color: 'var(--ink3)' }}> — not checked yet</span> : null}</div>)}
          </Card>
          </>}
          {tab === 'history' && <>
          <HistoryCard ids={[id, ...boxes.map(m => m.id)]} bump={bump} />
          </>}
        </>)}
      </div>
    </div>
  )
}
