'use client'
import { useEffect, useState } from 'react'
import { Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'

type Line = { name: string; credits: number; calls: number; estimated: number }
type Balance = { left: number; total: number } | null
type Data = { balances: { apollo: Balance; lusha: Balance }; days: number; byProvider: Line[]; byPerson: Line[]; byEvent: Line[]; byRequest: Line[]; uncertain: number }

export default function UsagePage() {
  const [days, setDays] = useState(30)
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { fetch(`/api/smart-data/usage?days=${days}`).then(r => r.json()).then(j => j.error ? setErr(j.error) : setD(j)).catch(() => setErr('Could not load.')) }, [days])
  const table = (title: string, lines: Line[]) => (
    <Card padded>
      <b style={{ fontSize: 13 }}>{title}</b>
      {lines.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink3)', paddingTop: 6 }}>Nothing yet.</div> : (
        <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', marginTop: 6 }}>
          <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}><th>Name</th><th>Calls</th><th>Credits</th><th>of which estimated</th></tr></thead>
          <tbody>{lines.map(l => <tr key={l.name} style={{ borderTop: '1px solid var(--border-light)' }}><td style={{ padding: '6px 0' }}>{l.name}</td><td>{l.calls}</td><td>{l.credits}</td><td>{l.estimated || '—'}</td></tr>)}</tbody>
        </table>
      )}
    </Card>
  )
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Usage and cost" description="Credits by provider, person, event and request. Estimated figures are those the provider does not report on each call." actions={
        <select value={days} onChange={e => setDays(Number(e.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select>
      } />
      <div style={{ padding: 24, maxWidth: 820, display: 'grid', gap: 14 }}>
        {err && <Card padded color="red">{err}</Card>}
        {!d && !err && <Card padded>Loading…</Card>}
        {d && <>
          {d.uncertain > 0 && <Card padded color="red">{d.uncertain} call(s) may have been charged but returned no answer. They are not repeated automatically.</Card>}
          <Card padded>
            <b style={{ fontSize: 13 }}>Left with the providers now</b>
            {(['apollo', 'lusha'] as const).map(p => <div key={p} style={{ fontSize: 13, paddingTop: 6 }}>{p === 'apollo' ? 'Apollo' : 'Lusha'}: {d.balances[p] ? `${d.balances[p].left.toLocaleString('en-GB')} of ${d.balances[p].total.toLocaleString('en-GB')} credits` : 'could not be read'}</div>)}
          </Card>
          {table('By provider', d.byProvider)}{table('By person', d.byPerson)}{table('By event', d.byEvent)}{table('By request', d.byRequest)}
        </>}
      </div>
    </div>
  )
}
