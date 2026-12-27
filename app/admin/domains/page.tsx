'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Badge, StatCard } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { costLabel } from '@/app/lib/email-senders/types'

/* Domains overview: the landing page. It leads with what needs a person (open tasks, onboardings in progress, a renewal review waiting for my answer, domains about to expire),
   then the portfolio numbers and the next expiries. The full table lives in All domains. Each source loads on its own, so one slow call never blanks the page. */
type Dom = { id: string; domain: string; kind: string; tracking: 'sending' | 'portfolio'; expiry_date: string | null; auto_renew: boolean | null; renewal_cost: number | string | null; renewal_currency: string | null; lifecycle: string }
type Cycle = { id: string; cycle_month: string; reviewer_ids: string[]; final_sent_at: string | null; due_at: string; submissions: { staff_id: string }[] }
type Item = { key: string; tone: 'red' | 'amber' | 'teal'; title: string; detail: string; href: string; cta: string }
const DAY = 86_400_000
export default function DomainsOverview() {
  const [now] = useState(() => Date.now())
  const [doms, setDoms] = useState<Dom[] | null>(null); const [err, setErr] = useState('')
  const [tasks, setTasks] = useState<number | null>(null); const [onb, setOnb] = useState<number | null>(null)
  const [review, setReview] = useState<{ waiting: Cycle[] } | null>(null)
  useEffect(() => {
    fetch('/api/marketing/email-senders/domains-all').then(r => r.json()).then(d => d.error ? setErr(d.error) : setDoms(d.domains)).catch(() => setErr('Could not load.'))
    fetch('/api/marketing/email-senders/tasks?scope=domains').then(r => r.json()).then(d => setTasks(d.error ? null : (d.open ?? []).length)).catch(() => {})
    fetch('/api/marketing/email-senders/onboarding').then(r => r.json()).then(d => setOnb(d.error ? null : (d.open ?? []).length)).catch(() => {})
    fetch('/api/marketing/email-senders/renewal-review').then(r => r.json()).then(d => { if (d.error) return; const me = d.me?.id; setReview({ waiting: (d.cycles as Cycle[]).filter(c => !c.final_sent_at && c.reviewer_ids.includes(me) && !c.submissions.some(s => s.staff_id === me)) }) }).catch(() => {})
  }, [])
  const head = <PageHeader eyebrow="Marketing · Domains" title="Domains" description="Every domain we own or manage: what needs a person today, what expires soon, and where to go next. Nothing here changes anything at GoDaddy." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!doms) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const live = doms.filter(d => d.lifecycle !== 'retired')
  const withDays = live.map(d => ({ d, days: d.expiry_date ? Math.floor((new Date(d.expiry_date + 'T00:00:00Z').getTime() - now) / DAY) : null }))
  const expired = withDays.filter(x => x.days !== null && x.days < 0)
  const soon = withDays.filter(x => x.days !== null && x.days >= 0 && x.days <= 30)
  const manual = withDays.filter(x => x.days !== null && x.days > 30 && x.days <= 60 && x.d.auto_renew === false)
  const noDate = withDays.filter(x => x.days === null)
  const items: Item[] = []
  if (expired.length) items.push({ key: 'exp', tone: 'red', title: `${expired.length} domain${expired.length > 1 ? 's have' : ' has'} expired`, detail: expired.slice(0, 4).map(x => x.d.domain).join(', '), href: '/admin/domains/all', cta: 'Open list' })
  if (soon.length) items.push({ key: 'soon', tone: 'amber', title: `${soon.length} expire${soon.length > 1 ? '' : 's'} within 30 days`, detail: soon.slice(0, 4).map(x => `${x.d.domain} (${x.days}d)`).join(', '), href: '/admin/domains/all', cta: 'See them' })
  if (manual.length) items.push({ key: 'man', tone: 'amber', title: `${manual.length} with auto-renew off expire in 31 to 60 days`, detail: manual.slice(0, 4).map(x => `${x.d.domain} (${x.days}d)`).join(', '), href: '/admin/domains/review', cta: 'Renewal review' })
  for (const c of review?.waiting ?? []) items.push({ key: 'rv' + c.id, tone: 'amber', title: 'A renewal review is waiting for your answers', detail: `Due ${c.due_at.slice(0, 10)}. Mark each domain keep or discard.`, href: '/admin/domains/review', cta: 'Answer now' })
  if (tasks) items.push({ key: 'tk', tone: 'amber', title: `${tasks} task${tasks > 1 ? 's need' : ' needs'} a person`, detail: 'Step-by-step; EventPilot closes each one itself when it can verify the result.', href: '/admin/domains/tasks', cta: 'Open tasks' })
  if (onb) items.push({ key: 'ob', tone: 'teal', title: `${onb} domain${onb > 1 ? 's are' : ' is'} being onboarded`, detail: 'Pick up where the checklist stopped.', href: '/admin/domains/onboarding', cta: 'Continue' })
  if (noDate.length) items.push({ key: 'nd', tone: 'teal', title: `${noDate.length} with no expiry date yet`, detail: 'A GoDaddy sync fills these in; domains held elsewhere need the date entered by hand.', href: '/admin/domains/all', cta: 'Open list' })
  const sums = new Map<string, number>(); for (const x of live) if (x.renewal_cost != null) sums.set(x.renewal_currency ?? '?', (sums.get(x.renewal_currency ?? '?') ?? 0) + Number(x.renewal_cost))
  const next = withDays.filter(x => x.days !== null && x.days >= 0).sort((a, b) => a.days! - b.days!).slice(0, 8)
  const tone = { red: 'red', amber: 'amber', teal: 'teal' } as const
  return (
    <div style={{ padding: '24px', maxWidth: 1100 }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded color={items.some(i => i.tone === 'red') ? 'red' : undefined}>
          <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 8 }}>Needs attention</div>
          {items.length === 0 ? <div style={{ fontSize: 14 }}>All clear. Nothing needs a person right now; EventPilot is handling the rest.</div> : items.map((i, n) => (
            <div key={i.key} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '9px 0', borderTop: n ? '1px solid var(--border-light, #eee)' : 'none' }}>
              <Badge color={tone[i.tone]}>{i.tone === 'red' ? 'Urgent' : i.tone === 'amber' ? 'To do' : 'FYI'}</Badge>
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{i.title}</div><div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{i.detail}</div></div>
              <Link href={i.href} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>{i.cta} →</Link>
            </div>))}
        </Card>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          <StatCard color="teal"><div style={{ fontSize: 26, fontWeight: 800 }}>{live.length}</div><div>Domains</div></StatCard>
          <StatCard color="indigo"><div style={{ fontSize: 26, fontWeight: 800 }}>{live.filter(d => d.tracking === 'sending').length}</div><div>Used for sending email</div></StatCard>
          <StatCard color="amber"><div style={{ fontSize: 26, fontWeight: 800 }}>{withDays.filter(x => x.days !== null && x.days >= 0 && x.days <= 60).length}</div><div>Expire within 60 days</div></StatCard>
          <StatCard color="purple"><div style={{ fontSize: 26, fontWeight: 800 }}>{live.filter(d => d.auto_renew === false).length}</div><div>Auto-renew off</div></StatCard>
          <StatCard color="lime"><div style={{ fontSize: 18, fontWeight: 800, lineHeight: '34px' }}>{sums.size ? [...sums].map(([c, v]) => `${c} ${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`).join(' + ') : 'not entered'}</div><div>Renewals a year</div></StatCard>
        </div>
        <Card padded>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}><div style={{ fontWeight: 800, fontSize: 15, flex: 1 }}>Next expiries</div><Link href="/admin/domains/all" style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13 }}>All domains →</Link></div>
          {next.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No upcoming expiry dates recorded.</div> : next.map(({ d, days }) => (
            <div key={d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '7px 0', borderTop: '1px solid var(--border-light, #eee)', fontSize: 13.5 }}>
              <b style={{ flex: 1 }}>{d.domain}</b><span style={{ color: 'var(--ink3)' }}>{d.expiry_date}</span>
              <Badge color={days! <= 7 ? 'red' : days! <= 30 ? 'amber' : 'grey'}>{days} days</Badge>
              <Badge color={d.auto_renew === false ? 'amber' : d.auto_renew ? 'teal' : 'grey'}>{d.auto_renew === null ? 'auto-renew ?' : d.auto_renew ? 'auto-renew on' : 'renew by hand'}</Badge>
              <span style={{ width: 110, textAlign: 'right', color: 'var(--ink3)' }}>{costLabel(d) ?? ''}</span>
            </div>))}
        </Card>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
          {[{ t: 'Onboard a new domain', d: 'Guided setup: DNS, DKIM, tenant, event, mailboxes.', h: '/admin/domains/onboarding' }, { t: 'Monthly renewal review', d: 'Keep or discard the domains expiring next month.', h: '/admin/domains/review' }, { t: 'Email Senders', d: 'Mailboxes, warmup, health scores and alerts for the domains we send from.', h: '/admin/marketing/email-senders' }].map(c => (
            <Link key={c.h} href={c.h} style={{ textDecoration: 'none' }}><Card padded><div style={{ fontWeight: 800, color: 'var(--ink)' }}>{c.t} →</div><div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 3 }}>{c.d}</div></Card></Link>))}
        </div>
      </div>
    </div>
  )
}
