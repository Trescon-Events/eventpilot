'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { verdictFor, monthLabel, adminAction, type Decision } from '@/app/lib/email-senders/renewal-rules'
import { costLabel } from '@/app/lib/email-senders/types'

/* Monthly renewal review: each reviewer marks every expiring domain keep or discard (with a comment); everyone sees the others' answers; when all have submitted the admins act and record the outcome. */
type Dom = { id: string; domain: string; kind: string; tracking: string; expiry_date: string | null; auto_renew: boolean | null; renewal_cost: number | string | null; renewal_currency: string | null; used: boolean }
type Dec = Decision & { cycle_id: string; domain_id: string; decided_at: string }
type Cycle = { id: string; cycle_month: string; domain_ids: string[]; reviewer_ids: string[]; opened_at: string; due_at: string; final_sent_at: string | null; final_incomplete: boolean; decisions: Dec[]; submissions: { staff_id: string; submitted_at: string }[]; outcomes: { domain_id: string; outcome: 'renewed' | 'lapse'; note: string | null; done_by: string; done_at: string }[] }
type Data = { me: { id: string; level: 'user' | 'admin' }; names: Record<string, string>; domains: Record<string, Dom>; cycles: Cycle[] }
const inp = { padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' } as const
const post = (u: string, b: object) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json()).catch(() => ({ error: 'Network error.' }))

function DomainRow({ c, d, data, reload }: { c: Cycle; d: Dom; data: Data; reload: () => void }) {
  const mine = c.decisions.find(x => x.domain_id === d.id && x.staff_id === data.me.id)
  const [comment, setComment] = useState(mine?.comment ?? ''); const [err, setErr] = useState('')
  const isReviewer = c.reviewer_ids.includes(data.me.id), closed = !!c.final_sent_at
  const all = c.decisions.filter(x => x.domain_id === d.id), v = verdictFor(all, c.reviewer_ids), out = c.outcomes.find(o => o.domain_id === d.id)
  const [note, setNote] = useState('')
  async function decide(decision: 'keep' | 'discard') { const r = await post('/api/marketing/email-senders/renewal-review/decide', { cycle_id: c.id, domain_id: d.id, decision, comment }); if (r.error) setErr(r.error); else { setErr(''); reload() } }
  async function outcome(o: 'renewed' | 'lapse') { const r = await post('/api/marketing/email-senders/renewal-review/outcome', { cycle_id: c.id, domain_id: d.id, outcome: o, note }); if (r.error) setErr(r.error); else reload() }
  return (
    <div style={{ borderTop: '1px solid var(--border, #eee)', padding: '10px 0' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ fontSize: 15 }}>{d.domain}</b>
        <Badge color="grey">expires {d.expiry_date}</Badge><Badge color="grey">{costLabel(d) ?? 'cost not entered'} / yr</Badge>
        <Badge color={d.auto_renew ? 'teal' : 'amber'}>auto-renew {d.auto_renew === null ? '?' : d.auto_renew ? 'on' : 'OFF'}</Badge>
        <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{d.tracking === 'portfolio' ? 'not a sending domain' : d.kind === 'main_event' ? 'event website' : d.used ? 'used by mailboxes/events' : 'NOT used by any mailbox or event'}</span>
        <div style={{ flex: 1 }} />
        <Badge color={v.verdict === 'keep' ? 'teal' : v.verdict === 'discard' ? 'red' : v.verdict === 'conflict' ? 'amber' : 'grey'}>{v.verdict === 'pending' ? `${v.waiting} waiting` : v.verdict}</Badge>
      </div>
      {all.map(x => <div key={x.staff_id} style={{ fontSize: 13, marginTop: 4 }}><b>{data.names[x.staff_id] ?? 'Someone'}</b>: <Badge color={x.decision === 'keep' ? 'teal' : 'red'}>{x.decision}</Badge> {x.comment ? <span>“{x.comment}”</span> : null} <span style={{ color: 'var(--ink3)' }}>{new Date(x.decided_at).toLocaleString()}</span></div>)}
      {isReviewer && !closed && (
        <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input style={{ ...inp, flex: 1, minWidth: 220 }} placeholder="Comment (required if you discard)" value={comment} onChange={e => setComment(e.target.value)} />
          <Button variant={mine?.decision === 'keep' ? 'teal' : 'ghost'} onClick={() => decide('keep')}>Keep</Button>
          <Button variant={mine?.decision === 'discard' ? 'teal' : 'ghost'} onClick={() => decide('discard')}>Discard</Button>
        </div>)}
      {closed && <div style={{ fontSize: 13, marginTop: 6 }}><i>{adminAction(v.verdict, d.auto_renew)}</i></div>}
      {closed && (out ? <div style={{ fontSize: 13, marginTop: 4 }}>✅ <b>{data.names[out.done_by] ?? 'Admin'}</b> marked it <b>{out.outcome === 'renewed' ? 'renewed' : 'allowed to lapse'}</b>{out.note ? ` (“${out.note}”)` : ''}</div>
        : data.me.level === 'admin' && <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}><input style={{ ...inp, flex: 1, minWidth: 200 }} placeholder="Note (optional)" value={note} onChange={e => setNote(e.target.value)} /><Button variant="ghost" onClick={() => outcome('renewed')}>Mark renewed</Button><Button variant="ghost" onClick={() => outcome('lapse')}>Mark lapsing</Button></div>)}
      {err && <div style={{ fontSize: 13, color: 'crimson', marginTop: 4 }}>{err}</div>}
    </div>)
}

export default function RenewalReviewPage() {
  const [data, setData] = useState<Data | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState('')
  const reload = useCallback(() => { fetch('/api/marketing/email-senders/renewal-review').then(r => r.json()).then(d => d.error ? setErr(d.error) : setData(d)).catch(() => setErr('Could not load.')) }, [])
  useEffect(() => { reload() }, [reload])
  const head = <PageHeader eyebrow="Email Senders" title="Monthly renewal review" description="On the 15th of each month the domains expiring the next month come here. Each reviewer marks keep or discard; when all have answered, the admins act. A domain nobody answers for is renewed by default." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!data) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  async function submit(id: string) { const r = await post('/api/marketing/email-senders/renewal-review/submit', { cycle_id: id }); setMsg(r.error ?? (r.finalised ? 'Submitted. Everyone has answered, so the admins have been sent the final list.' : 'Submitted. The admins get the list once everyone has answered.')); reload() }
  return (
    <div style={{ padding: '24px', maxWidth: '1000px' }}>
      {head}
      {msg && <Card padded>{msg}</Card>}
      <div style={{ display: 'grid', gap: 14, marginTop: 16 }}>
        {data.cycles.length === 0 && <Card padded>No review has opened yet. The first one opens automatically on or after the 15th, for the domains expiring the following month.</Card>}
        {data.cycles.map(c => {
          const isReviewer = c.reviewer_ids.includes(data.me.id), submitted = c.submissions.some(s => s.staff_id === data.me.id)
          const doms = c.domain_ids.map(id => data.domains[id]).filter(Boolean).sort((a, b) => (a.expiry_date ?? '').localeCompare(b.expiry_date ?? ''))
          return (
            <Card key={c.id} padded>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 800, fontSize: 17 }}>Expiring in {monthLabel(c.cycle_month)}</div>
                <Badge color={c.final_sent_at ? 'teal' : 'amber'}>{c.final_sent_at ? (c.final_incomplete ? 'closed, some did not answer' : 'complete, with the admins') : `open, due ${c.due_at.slice(0, 10)}`}</Badge>
                <span style={{ fontSize: 13, color: 'var(--ink3)' }}>{doms.length} domain{doms.length > 1 ? 's' : ''}</span>
              </div>
              <div style={{ fontSize: 13, margin: '6px 0' }}>Reviewers: {c.reviewer_ids.length === 0 ? <i>none set up (admins can add some in Settings)</i> : c.reviewer_ids.map(id => <span key={id} style={{ marginRight: 10 }}>{data.names[id] ?? 'Someone'} {c.submissions.some(s => s.staff_id === id) ? '✅ submitted' : '⏳ waiting'}</span>)}</div>
              {doms.map(d => <DomainRow key={d.id} c={c} d={d} data={data} reload={reload} />)}
              {isReviewer && !c.final_sent_at && <div style={{ marginTop: 10 }}><Button variant="teal" onClick={() => submit(c.id)}>{submitted ? 'Submit again (after changes)' : 'Submit my answers'}</Button></div>}
            </Card>)
        })}
      </div>
    </div>
  )
}
