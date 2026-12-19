'use client'
import Link from 'next/link'
import { Card, Badge, StatCard } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import MailiveryPanel from './MailiveryPanel'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { overallScore, scoreColor } from '@/app/lib/email-senders/score'
import { warmupInfo, mailboxStatus, AUDIENCE_LABEL } from '@/app/lib/email-senders/types'

/* Email Senders overview: what we send from, how many mailboxes are warming or ready, licences and daily capacity. Read-only in Phase 1; health scores and alerts arrive with the DNS checker. */
export default function EmailSendersOverview() {
  const { data, err } = useRegistry()
  const level = useLevel()
  if (err) return <div style={{ padding: 24 }}><PageHeader eyebrow="Marketing" title="Email Senders" description="" /><Card padded>{err}</Card></div>
  if (!data) return <div style={{ padding: 24 }}><PageHeader eyebrow="Marketing" title="Email Senders" description="" /><Card padded>Loading…</Card></div>
  const boxes = data.mailboxes.map(m => { const w = warmupInfo(m); return { m, w: { ...w, status: mailboxStatus(w.status, data.checks[m.domain_id]?.score, data.blocklists[m.domain_id]?.ok === false) } } })
  const atRisk = boxes.filter(b => b.w.status === 'At risk' || b.w.status === 'Blocked').length
  const warming = boxes.filter(b => b.w.status === 'Warming').length
  const ready = boxes.filter(b => b.w.status === 'Ready').length
  const outreach = data.tenants.find(t => t.name === 'tresconoutreach')
  const earliest = boxes.map(b => b.w.sendReady).filter(Boolean).sort()[0]
  const scores = Object.values(data.checks).map(c => c.score)
  const weak = data.domains.filter(d => data.checks[d.id] && data.checks[d.id].score < 36)
  const scored = data.domains.map(d => ({ d, o: overallScore(d, data.checks[d.id], data.blocklists[d.id], data.readings[d.id] ?? []) })).filter(x => x.o.basis !== 'no checks yet' && x.d.lifecycle !== 'retired')
  const lowest = [...scored].sort((a, b) => a.o.score - b.o.score).slice(0, 3)
  const listedDoms = data.domains.filter(d => data.blocklists[d.id]?.ok === false)
  const cap = (aud: string) => boxes.filter(b => b.m.audience === aud).reduce((s, b) => s + (b.m.daily_limit ?? 0), 0)
  return (
    <div style={{ padding: '24px', maxWidth: '1100px' }}>
      <PageHeader eyebrow="Marketing" title="Email Senders" description="Every domain and mailbox we send from: where it lives, what it is for, and whether it is ready. Nothing here blocks sending; it tells you what is safe." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px', marginTop: '16px' }}>
        <StatCard color="teal"><div style={{ fontSize: 26, fontWeight: 800 }}>{data.domains.length}</div><div>Domains tracked</div></StatCard>
        <StatCard color="indigo"><div style={{ fontSize: 26, fontWeight: 800 }}>{data.mailboxes.length}</div><div>Mailboxes</div></StatCard>
        <StatCard color="amber"><div style={{ fontSize: 26, fontWeight: 800 }}>{warming}</div><div>Warming up</div></StatCard>
        <StatCard color="lime"><div style={{ fontSize: 26, fontWeight: 800 }}>{ready}</div><div>Ready to send</div></StatCard>
        {atRisk > 0 && <StatCard color="red"><div style={{ fontSize: 26, fontWeight: 800 }}>{atRisk}</div><div>At risk or blocked</div></StatCard>}
        <StatCard color="purple"><div style={{ fontSize: 26, fontWeight: 800 }}>{outreach ? `${outreach.licences_used}/${outreach.licences_total}` : '—'}</div><div>Outreach licences used</div></StatCard>
      </div>
      <div style={{ display: 'grid', gap: '12px', marginTop: '16px' }}>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Domain health scores</div>
          {scored.length === 0 ? <div>No scores yet. They appear after the first daily check.</div> : <div>Lowest: {lowest.map(x => <Link key={x.d.id} href={`/admin/marketing/email-senders/domains/${x.d.id}`} style={{ marginRight: 12, color: 'var(--teal)' }}>{x.d.domain} <Badge color={scoreColor(x.o.score)}>{x.o.score}</Badge></Link>)}</div>}
        </Card>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>DNS health</div>
          {scores.length === 0 ? <div>No checks yet. The first daily check runs overnight, or press Check now on a domain.</div> : weak.length === 0 ? <div>All {scores.length} checked domains score 36/40 or better.</div> : <div>{weak.length} domain(s) below 36/40: {weak.map(d => <Link key={d.id} href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ color: 'var(--teal)', marginRight: 8 }}>{d.domain} ({data.checks[d.id].score})</Link>)}</div>}
        </Card>
        <Card padded color={data.openAlerts.critical ? 'red' : undefined}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Alerts</div>
          {data.openAlerts.total === 0 ? <div>No open problems.</div> : <div><b>{data.openAlerts.total}</b> open{data.openAlerts.critical ? `, ${data.openAlerts.critical} urgent` : ''}. <Link href="/admin/marketing/email-senders/alerts" style={{ color: 'var(--teal)' }}>See what to do →</Link></div>}
        </Card>
        <Card padded color={listedDoms.length ? 'red' : undefined}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Blocklists</div>
          {Object.keys(data.blocklists).length === 0 ? <div>No checks yet.</div> : listedDoms.length === 0 ? <div>No checked domain is on a blocklist.</div> : <div>Listed: {listedDoms.map(d => <Link key={d.id} href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ color: 'crimson', marginRight: 8, fontWeight: 700 }}>{d.domain}</Link>)}. Stop sending from these until delisted.</div>}
        </Card>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Next milestone</div>
          {earliest ? <div>First mailboxes are send-ready on <b>{earliest}</b> (28-day warmup). Do not send real campaigns before then.</div> : <div>No warmup has started yet.</div>}
        </Card>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Daily sending capacity (per Defender cap)</div>
          <div>{AUDIENCE_LABEL.commercial}: <b>{cap('commercial')}</b> a day across the mailboxes · {AUDIENCE_LABEL.delegates}: <b>{cap('delegates')}</b> a day</div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>This is the ceiling, not the warmed volume. Warmed capacity ramps up over the warmup period.</div>
        </Card>
        {level === 'admin' && <MailiveryPanel />}
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Coming next</div>
          <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Reputation readings, alerts with plain-language fix steps, event mapping, and the password vault.</div>
          <div style={{ marginTop: 8 }}><Link href="/admin/marketing/email-senders/domains"><Badge color="teal">Browse domains →</Badge></Link></div>
        </Card>
      </div>
    </div>
  )
}
