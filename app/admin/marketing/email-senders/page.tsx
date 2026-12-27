'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Badge, StatCard } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import MailiveryPanel from './MailiveryPanel'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { overallScore, scoreColor } from '@/app/lib/email-senders/score'
import { warmupInfo, mailboxStatus, AUDIENCE_LABEL } from '@/app/lib/email-senders/types'

/* Email Senders overview. Leads with what needs a person (alerts, blocklist listings, weak DNS, at-risk mailboxes, open tasks), then a compact status strip,
   the road to the send-ready date, the weakest domains and the daily ceiling. Nothing here blocks sending; it tells you what is safe. */
type Item = { key: string; tone: 'red' | 'amber'; title: string; detail: string; href: string; cta: string }
const ES = '/admin/marketing/email-senders'
export default function EmailSendersOverview() {
  const { data, err } = useRegistry()
  const level = useLevel()
  const [tasks, setTasks] = useState<number | null>(null); const [now] = useState(() => Date.now())
  useEffect(() => { fetch('/api/marketing/email-senders/tasks?scope=email').then(r => r.json()).then(d => setTasks(d.error ? null : (d.open ?? []).length)).catch(() => {}) }, [])
  const head = <PageHeader eyebrow="Marketing · Email Senders" title="Email Senders" description="Every domain and mailbox we send from, and whether it is safe to send. Nothing here blocks sending; it tells you what is safe." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!data) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const boxes = data.mailboxes.map(m => { const w = warmupInfo(m); return { m, w: { ...w, status: mailboxStatus(w.status, data.checks[m.domain_id]?.score, data.blocklists[m.domain_id]?.ok === false) } } })
  const atRisk = boxes.filter(b => b.w.status === 'At risk' || b.w.status === 'Blocked')
  const warming = boxes.filter(b => b.w.status === 'Warming').length, ready = boxes.filter(b => b.w.status === 'Ready').length
  const outreach = data.tenants.find(t => t.name === 'tresconoutreach')
  const earliest = boxes.map(b => b.w.sendReady).filter(Boolean).sort()[0] as string | undefined
  const daysTo = earliest ? Math.ceil((new Date(earliest + 'T00:00:00Z').getTime() - now) / 86_400_000) : null
  const live = data.domains.filter(d => d.lifecycle !== 'retired')
  const weak = live.filter(d => data.checks[d.id] && data.checks[d.id].score < 36)
  const listed = live.filter(d => data.blocklists[d.id]?.ok === false)
  const scored = live.map(d => ({ d, o: overallScore(d, data.checks[d.id], data.blocklists[d.id], data.readings[d.id] ?? []) })).filter(x => x.o.basis !== 'no checks yet')
  const lowest = [...scored].sort((a, b) => a.o.score - b.o.score).slice(0, 5)
  const cap = (aud: string) => boxes.filter(b => b.m.audience === aud).reduce((s, b) => s + (b.m.daily_limit ?? 0), 0)
  const dl = (d: { id: string }) => `${ES}/domains/${d.id}`
  const items: Item[] = []
  if (listed.length) items.push({ key: 'bl', tone: 'red', title: `${listed.length} domain${listed.length > 1 ? 's are' : ' is'} on a blocklist`, detail: `${listed.map(d => d.domain).join(', ')}. Stop sending from these until delisted.`, href: dl(listed[0]), cta: 'Open' })
  if (data.openAlerts.total) items.push({ key: 'al', tone: data.openAlerts.critical ? 'red' : 'amber', title: `${data.openAlerts.total} open alert${data.openAlerts.total > 1 ? 's' : ''}${data.openAlerts.critical ? `, ${data.openAlerts.critical} urgent` : ''}`, detail: 'Each one says what happened, why it matters and what to do.', href: `${ES}/alerts`, cta: 'See what to do' })
  if (weak.length) items.push({ key: 'dns', tone: 'amber', title: `${weak.length} domain${weak.length > 1 ? 's' : ''} with weak DNS (below 36/40)`, detail: weak.slice(0, 4).map(d => `${d.domain} ${data.checks[d.id].score}/40`).join(', '), href: dl(weak[0]), cta: 'Open' })
  if (atRisk.length) items.push({ key: 'rk', tone: 'amber', title: `${atRisk.length} mailbox${atRisk.length > 1 ? 'es' : ''} at risk or blocked`, detail: atRisk.slice(0, 4).map(b => b.m.address).join(', '), href: `${ES}/mailboxes`, cta: 'Open mailboxes' })
  if (tasks) items.push({ key: 'tk', tone: 'amber', title: `${tasks} task${tasks > 1 ? 's need' : ' needs'} a person`, detail: 'Step-by-step, recorded in the system.', href: `${ES}/tasks`, cta: 'Open tasks' })
  const pct = (n: number) => (boxes.length ? Math.round((n / boxes.length) * 100) : 0)
  return (
    <div style={{ padding: '24px', maxWidth: '1100px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded color={items.some(i => i.tone === 'red') ? 'red' : undefined}>
          <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 8 }}>Needs attention</div>
          {items.length === 0 ? <div style={{ fontSize: 14 }}>All clear. No open alerts, blocklist listings or weak records. Checks run daily at 03:00 UTC.</div> : items.map((i, n) => (
            <div key={i.key} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '9px 0', borderTop: n ? '1px solid var(--border-light, #eee)' : 'none' }}>
              <Badge color={i.tone}>{i.tone === 'red' ? 'Urgent' : 'To do'}</Badge>
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{i.title}</div><div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{i.detail}</div></div>
              <Link href={i.href} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>{i.cta} →</Link>
            </div>))}
        </Card>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          <StatCard color="teal"><div style={{ fontSize: 26, fontWeight: 800 }}>{live.length}</div><div>Sending domains</div></StatCard>
          <StatCard color="indigo"><div style={{ fontSize: 26, fontWeight: 800 }}>{data.mailboxes.length}</div><div>Mailboxes</div></StatCard>
          <StatCard color="amber"><div style={{ fontSize: 26, fontWeight: 800 }}>{warming}</div><div>Warming up</div></StatCard>
          <StatCard color="lime"><div style={{ fontSize: 26, fontWeight: 800 }}>{ready}</div><div>Ready to send</div></StatCard>
          <StatCard color="purple"><div style={{ fontSize: 26, fontWeight: 800 }}>{outreach ? `${outreach.licences_used}/${outreach.licences_total}` : '—'}</div><div>Outreach licences used</div></StatCard>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 12 }}>
          <Card padded>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}><div style={{ fontWeight: 800, fontSize: 15, flex: 1 }}>Road to send-ready</div><Link href={`${ES}/warmup`} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13 }}>Warmup calendar →</Link></div>
            {earliest ? <div style={{ fontSize: 14 }}>First mailboxes are send-ready on <b>{earliest}</b>{daysTo !== null && daysTo > 0 ? <> · <b>{daysTo}</b> day{daysTo > 1 ? 's' : ''} to go</> : ' · now'}. Do not send real campaigns before then.</div> : <div style={{ fontSize: 14 }}>No warmup has started yet.</div>}
            <div style={{ display: 'flex', height: 10, borderRadius: 6, overflow: 'hidden', background: 'var(--border-light, #eee)', margin: '12px 0 6px' }}>
              <div style={{ width: `${pct(ready)}%`, background: 'var(--teal)' }} /><div style={{ width: `${pct(warming)}%`, background: 'var(--amber, #f59e0b)' }} />
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{ready} ready · {warming} warming · {boxes.length - ready - warming} not started</div>
          </Card>
          <Card padded>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}><div style={{ fontWeight: 800, fontSize: 15, flex: 1 }}>Daily sending ceiling</div><Link href={`${ES}/capacity`} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13 }}>Capacity planner →</Link></div>
            <div style={{ fontSize: 14 }}>{AUDIENCE_LABEL.commercial}: <b>{cap('commercial')}</b> a day · {AUDIENCE_LABEL.delegates}: <b>{cap('delegates')}</b> a day</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>The ceiling set by Defender, not the warmed volume. Warmed capacity ramps up over the warmup period.</div>
          </Card>
        </div>
        <Card padded>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}><div style={{ fontWeight: 800, fontSize: 15, flex: 1 }}>Weakest domains</div><Link href={`${ES}/domains`} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13 }}>All sending domains →</Link></div>
          {scored.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No scores yet. They appear after the first daily check.</div> : lowest.map(x => (
            <div key={x.d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '7px 0', borderTop: '1px solid var(--border-light, #eee)', fontSize: 13.5 }}>
              <Link href={dl(x.d)} style={{ flex: 1, fontWeight: 700, color: 'var(--teal)' }}>{x.d.domain}</Link>
              <span style={{ color: 'var(--ink3)' }}>DNS {data.checks[x.d.id]?.score ?? '—'}/40</span>
              {data.blocklists[x.d.id]?.ok === false ? <Badge color="red">Listed</Badge> : data.blocklists[x.d.id]?.ok ? <Badge color="teal">Clear</Badge> : <Badge color="grey">not checked</Badge>}
              <Badge color={scoreColor(x.o.score)}>{x.o.score}/100</Badge>
            </div>))}
        </Card>
        {level === 'admin' && <MailiveryPanel />}
      </div>
    </div>
  )
}
