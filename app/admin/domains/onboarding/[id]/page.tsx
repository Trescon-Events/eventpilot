'use client'
import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { useLinks } from '@/app/lib/email-senders/useLinks'
import { AssignCard } from '@/app/admin/marketing/email-senders/LinkParts'
import DomainEventLinks from '../../DomainEventLinks'
import { PURPOSES, type Item, type ItemState, type Purpose } from '@/app/lib/email-senders/onboarding-rules'

/* The onboarding wizard for one domain: pick the purpose, then the live checklist. EventPilot ticks items itself as records appear; "Set everything up" applies the low-risk DNS fixes in one go.
   Come back any time: nothing here is one-shot. */
type Data = { domain: { id: string; domain: string; kind: string }; items: Item[]; progress: { done: number; total: number; complete: boolean }; status: string }
const MARK: Record<ItemState, { t: string; c: 'teal' | 'amber' | 'grey' | 'red' }> = { done: { t: 'Done', c: 'teal' }, fixable: { t: 'EventPilot can fix', c: 'amber' }, todo: { t: 'Needs you', c: 'red' }, waiting: { t: 'Waiting', c: 'grey' }, skipped: { t: 'Skipped', c: 'grey' }, later: { t: 'Later', c: 'grey' } }
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' } as const
const api = (body: object) => fetch('/api/marketing/email-senders/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ error: 'Network error.' }))

export default function OnboardingWizard({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const level = useLevel('domains'); const reg = useRegistry(); const L = useLinks()
  const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState('')
  const [cost, setCost] = useState(''); const [cur, setCur] = useState('INR')
  const load = useCallback(() => fetch(`/api/marketing/email-senders/onboarding?domain_id=${id}`).then(r => r.json()).then(j => j.error ? setErr(j.error) : setD(j)).catch(() => setErr('Could not load.')), [id])
  useEffect(() => { load() }, [load])
  async function act(label: string, body: object) { setBusy(label); const r = await api({ domain_id: id, ...body }); setBusy(''); if (r.error) setMsg(r.error); await load(); return r }
  async function setup() { const r = await act('setup', { action: 'run' }); if (r.results) setMsg(r.results.length ? r.results.map((x: { fix: string; ok: boolean; message: string }) => `${x.ok ? 'Done' : 'Failed'}: ${x.message}`).join(' ') : 'Nothing EventPilot can set up right now.') }
  async function applyFix(fix: string) { setBusy(fix); const connected = fix === 'ms_add_domain' || fix === 'pm_enroll'; const r = await fetch(connected ? '/api/marketing/email-senders/onboarding' : '/api/marketing/email-senders/dns-fixes/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(connected ? { action: 'connect', domain_id: id, step: fix } : { domain_id: id, fix }) }).then(x => x.json()).catch(() => ({ message: 'Failed.' })); setBusy(''); setMsg(r.message ?? r.error); load() }
  async function saveCost() { setBusy('cost'); const r = await fetch(`/api/marketing/email-senders/domains/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ renewal_cost: cost, renewal_currency: cur, reason: 'Entered during onboarding' }) }).then(x => x.json()).catch(() => ({ error: 'Failed.' })); setBusy(''); if (r.error) setMsg(r.error); else setCost(''); load() }
  const head = <PageHeader eyebrow="Domains · Onboarding" title={d?.domain.domain ?? 'Domain onboarding'} description="A step-by-step setup. EventPilot does what it can; what is left is marked Needs you, with the exact steps." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!d) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const hasFixable = d.items.some(i => i.state === 'fixable')
  const purpose = Object.entries(PURPOSES).find(([, p]) => d.items[0]?.state === 'done' && p.label === d.items[0].detail)?.[0] as Purpose | undefined
  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge color={d.progress.complete ? 'teal' : 'amber'}>{d.progress.done}/{d.progress.total} done</Badge>
            {d.progress.complete && <span style={{ fontWeight: 700 }}>Onboarding complete. EventPilot keeps checking it daily.</span>}
            <div style={{ flex: 1 }} />
            <Link href="/admin/domains/onboarding" style={{ fontSize: 13, color: 'var(--ink3)' }}>All onboardings</Link>
            {level === 'admin' && hasFixable && <Button variant="teal" disabled={busy === 'setup'} onClick={setup}>{busy === 'setup' ? 'Setting up…' : 'Set everything up'}</Button>}
          </div>
          <div style={{ height: 6, borderRadius: 3, background: 'var(--border, #e5e7eb)', marginTop: 10 }}><div style={{ height: 6, borderRadius: 3, width: `${d.progress.total ? (100 * d.progress.done) / d.progress.total : 0}%`, background: 'var(--teal)' }} /></div>
          {hasFixable && level !== 'admin' && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>An admin applies the DNS fixes (Set everything up).</div>}
          {msg && <div style={{ fontSize: 13, marginTop: 8 }}>{msg}</div>}
        </Card>
        {d.items.map((it, n) => (
          <Card key={it.key} padded>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700 }}>{n + 1}. {it.label}</div><Badge color={MARK[it.state].c}>{MARK[it.state].t}</Badge>
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink3)', margin: '4px 0' }}>{it.detail}</div>
            {it.key === 'purpose' && <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
              {(Object.entries(PURPOSES) as [Purpose, (typeof PURPOSES)[Purpose]][]).map(([k, p]) => (
                <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                  <input type="radio" name="purpose" checked={purpose === k} disabled={busy === 'purpose'} onChange={() => act('purpose', { action: 'purpose', purpose: k })} style={{ marginTop: 4 }} />
                  <span><b>{p.label}</b><br /><span style={{ fontSize: 12, color: 'var(--ink3)' }}>{p.description}</span></span>
                </label>))}
            </div>}
            {it.action === 'cost' && it.state !== 'done' && <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <input style={{ ...inp, width: 120 }} placeholder="1699" value={cost} onChange={e => setCost(e.target.value)} /><input style={{ ...inp, width: 80 }} value={cur} onChange={e => setCur(e.target.value.toUpperCase())} /><Button variant="teal" disabled={!cost || busy === 'cost'} onClick={saveCost}>Save</Button>
            </div>}
            {(it.action === 'fix' || it.action === 'manual') && it.state === 'fixable' && level === 'admin' && <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>{(it.fixKeys ?? []).map(k => <Button key={k} variant="ghost" disabled={busy === k} onClick={() => applyFix(k)}>{busy === k ? 'Working…' : k === 'ms_add_domain' ? 'Add to Microsoft tenant' : k === 'pm_enroll' ? 'Add to Google Postmaster' : `Apply ${k.replace(/_/g, ' ')}`}</Button>)}</div>}
            {it.steps && it.state !== 'done' && <ol style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13, display: 'grid', gap: 4 }}>{it.steps.map((s, i) => <li key={i}><b>{s.title}.</b> {s.detail}{s.link && <> <a href={s.link} target="_blank" rel="noreferrer" style={{ color: 'var(--teal)' }}>Open</a></>}</li>)}</ol>}
            {it.action === 'manual' && it.key !== 'tenant' && <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8, fontSize: 13 }}><input type="checkbox" checked={it.state === 'done'} disabled={busy === it.key} onChange={e => act(it.key, { action: 'manual', item: it.key, done: e.target.checked })} />I have done this</label>}
            {it.action === 'event' && <div style={{ marginTop: 8 }}>
              {L.data && <DomainEventLinks domainId={id} links={L.data.links} events={L.data.events} onAdd={async b => { const e = await L.add(b); await load(); return e }} onEnd={async (lid, r) => { const e = await L.end(lid, r); await load(); return e }} />}
              {reg.data && L.data && it.state !== 'skipped' && <div style={{ marginTop: 8 }}><AssignCard reg={reg.data} events={L.data.events} sender={{ domainId: id }} onAdd={async b => { const e = await L.add(b); await load(); return e }} /></div>}
              {it.state !== 'done' && <Button variant="ghost" disabled={busy === 'skip-event'} onClick={() => act('skip-event', { action: 'skip', item: 'event', skip: it.state !== 'skipped' })}>{it.state === 'skipped' ? 'Un-skip: I want to link an event now' : 'Skip: the event is not in EventPilot yet'}</Button>}
            </div>}
            {it.action === 'mailboxes' && it.state !== 'done' && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><Link href="/admin/marketing/email-senders/mailboxes" style={{ color: 'var(--teal)', fontSize: 13 }}>Open Mailboxes</Link><Button variant="ghost" onClick={() => act('skip-mb', { action: 'skip', item: 'mailboxes', skip: it.state !== 'skipped' })}>{it.state === 'skipped' ? 'Un-skip' : 'Skip for now'}</Button></div>}
          </Card>))}
      </div>
    </div>)
}
