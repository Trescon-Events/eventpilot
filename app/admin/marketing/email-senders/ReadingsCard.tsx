'use client'
import { useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'
import type { Reading } from '@/app/lib/email-senders/score'
import { parsePlacement, placementColor } from '@/app/lib/email-senders/readings-input'

/* Hand-entered reputation readings for one domain: Google Postmaster rating, Mailivery health score, and inbox-placement test results.
   (Postmaster has no simple key API and Mailivery's list API is not usable on our account, so these are read off their dashboards.) */
const inp = { padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' } as const
const latest = (r: Reading[], source: string, metric: string) => r.filter(x => x.source === source && x.metric === metric).sort((a, b) => b.read_at.localeCompare(a.read_at))[0]

export default function ReadingsCard({ domainId, readings, send }: { domainId: string; readings: Reading[]; send: (body: object) => Promise<string | null> }) {
  const [rating, setRating] = useState(''); const [score, setScore] = useState('')
  const [p, setP] = useState({ inbox: '', spam: '', other: '', tested_on: new Date().toISOString().slice(0, 10) })
  const [msg, setMsg] = useState('')
  const go = async (body: object) => { const e = await send({ domain_id: domainId, ...body }); setMsg(e ?? '') }
  const pm = latest(readings, 'postmaster', 'domain_reputation'), ml = latest(readings, 'mailivery', 'health_score')
  const tests = readings.filter(x => x.source === 'mailivery' && x.metric === 'inbox_placement').sort((a, b) => b.read_at.localeCompare(a.read_at)).slice(0, 6)
  return (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: 6 }}>Reputation readings</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flexWrap: 'wrap' }}>
        <span style={{ width: 170 }}>Google Postmaster rating</span>
        <select style={inp} value={rating} onChange={e => setRating(e.target.value)}><option value="">choose…</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="bad">Bad</option></select>
        <Button variant="ghost" disabled={!rating} onClick={() => go({ kind: 'postmaster', rating, reason: 'Read from Google Postmaster' })}>Record</Button>
        <span style={{ color: 'var(--ink3)' }}>{pm ? `Latest: ${pm.value} (${pm.read_at.slice(0, 10)})` : 'None yet'}</span>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flexWrap: 'wrap', marginTop: 8 }}>
        <span style={{ width: 170 }}>Mailivery health score</span>
        <input style={{ ...inp, width: 90 }} inputMode="numeric" placeholder="0–100" value={score} onChange={e => setScore(e.target.value)} />
        <Button variant="ghost" disabled={score.trim() === ''} onClick={() => { go({ kind: 'mailivery_health', score: score.trim(), reason: 'Read from the Mailivery dashboard' }); setScore('') }}>Record</Button>
        <span style={{ color: 'var(--ink3)' }}>{ml ? `Latest: ${ml.value}/100 (${ml.read_at.slice(0, 10)})` : 'None yet'}</span>
      </div>
      <div style={{ fontWeight: 600, fontSize: 13, margin: '14px 0 6px' }}>Inbox placement tests</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flexWrap: 'wrap' }}>
        <input type="date" style={inp} value={p.tested_on} onChange={e => setP({ ...p, tested_on: e.target.value })} />
        <input style={{ ...inp, width: 80 }} inputMode="numeric" placeholder="inbox %" value={p.inbox} onChange={e => setP({ ...p, inbox: e.target.value })} />
        <input style={{ ...inp, width: 80 }} inputMode="numeric" placeholder="spam %" value={p.spam} onChange={e => setP({ ...p, spam: e.target.value })} />
        <input style={{ ...inp, width: 80 }} inputMode="numeric" placeholder="other %" value={p.other} onChange={e => setP({ ...p, other: e.target.value })} />
        <Button variant="ghost" disabled={p.inbox.trim() === '' || p.spam.trim() === ''} onClick={() => { go({ kind: 'placement', ...p, other: p.other.trim() === '' ? 0 : p.other, reason: 'Inbox placement test result' }); setP({ ...p, inbox: '', spam: '', other: '' }) }}>Record test</Button>
      </div>
      {tests.length === 0 ? <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>No placement tests recorded. Run one in Mailivery (Inbox Placement Test) and type the result here; the first one is your baseline.</div> : (
        <div style={{ marginTop: 8, display: 'grid', gap: 3 }}>
          {tests.map((t, i) => { const v = parsePlacement(t.value); return v && (
            <div key={i} style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'center' }}><span style={{ width: 90, color: 'var(--ink3)' }}>{t.read_at.slice(0, 10)}</span><Badge color={placementColor(v)}>{v.inbox}% inbox</Badge><span style={{ color: 'var(--ink3)' }}>{v.spam}% spam · {v.other}% other</span></div>) })}
        </div>)}
      {msg && <div style={{ fontSize: 13, color: 'var(--red, #b91c1c)', marginTop: 6 }}>{msg}</div>}
    </Card>
  )
}
