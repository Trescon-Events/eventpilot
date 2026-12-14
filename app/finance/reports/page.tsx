'use client'

import { useCallback, useEffect, useState } from 'react'
import PageHeader from '@/app/components/PageHeader'
import { api, box, inputStyle, smallBtn } from '../settings/ui'
import { fmtDate } from '../requests/shared'

type Cell = string | number | null | { n: number; cur: string }
type Report = { title: string; subtitle: string; columns: { header: string; date?: boolean }[]; rows: { kind: 'data' | 'group' | 'total'; cells: Cell[] }[] }
const REPORTS = [['run', 'Wednesday payment run'], ['pending', 'Pending approvals'], ['upcoming', 'Upcoming payments'], ['renewals', 'Subscription renewals'], ['monthly', 'Monthly spend'], ['vendors', 'Vendor balances'], ['forecast', 'Forecast']] as const

const show = (c: Cell, date?: boolean) => {
  if (c === null || c === undefined) return ''
  if (typeof c === 'object') return `${c.n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c.cur}`
  if (date && typeof c === 'string' && /^\d{4}-\d{2}-\d{2}/.test(c)) return fmtDate(c.slice(0, 10))
  return String(c)
}

/* Reports: viewable here and downloadable as a formatted spreadsheet. Both come from the same data, and show only what you may see. */
export default function ReportsPage() {
  const [key, setKey] = useState<(typeof REPORTS)[number][0]>('pending')
  const [weeks, setWeeks] = useState('8')
  const [runId, setRunId] = useState('')
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [eventId, setEventId] = useState('')
  const [evs, setEvs] = useState<{ event_id: string; name: string }[]>([])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch once
  useEffect(() => { api('/api/finance/budgets').then(r => { if (r.ok) setEvs(r.data.events.filter((e: { set: unknown }) => e.set)) }) }, [])
  const [runs, setRuns] = useState<{ id: string; run_date: string }[]>([])
  const [rep, setRep] = useState<Report | null>(null)
  const [err, setErr] = useState('')
  const qs = key === 'upcoming' ? `weeks=${weeks}` : key === 'run' && runId ? `run_id=${runId}` : key === 'monthly' ? `year=${year}` : key === 'forecast' ? `year=${year}${eventId ? `&event_id=${eventId}` : ''}` : ''
  const load = useCallback(async () => { setRep(null); setErr(''); const r = await api(`/api/finance/reports/${key}?${qs}`); if (r.ok) setRep(r.data); else setErr(r.error === 'Forbidden' ? 'You do not have access to this report.' : r.error || 'Could not load') }, [key, qs])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load and when the report or filters change
  useEffect(() => { load() }, [load])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch once
  useEffect(() => { api('/api/finance/runs').then(r => { if (r.ok) setRuns(r.data.runs) }) }, [])

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Reports" />
      <div style={{ maxWidth: 1250, margin: '0 auto', padding: 24 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
          {REPORTS.map(([k, t]) => <button key={k} onClick={() => setKey(k)} style={{ ...smallBtn, padding: '8px 14px', fontWeight: 800, background: key === k ? 'var(--card-hi)' : 'transparent', color: key === k ? 'var(--ink)' : 'var(--ink3)' }}>{t}</button>)}
          <div style={{ flex: 1 }} />
          {key === 'upcoming' && <select value={weeks} onChange={e => setWeeks(e.target.value)} style={inputStyle}><option value="4">Next 4 weeks</option><option value="6">Next 6 weeks</option><option value="8">Next 8 weeks</option></select>}
          {(key === 'monthly' || key === 'forecast') && <select value={year} onChange={e => setYear(e.target.value)} style={inputStyle}>{[2026, 2027, 2028, 2029].map(y => <option key={y} value={y}>{y}</option>)}</select>}
          {key === 'forecast' && <select value={eventId} onChange={e => setEventId(e.target.value)} style={inputStyle}><option value="">All budgets</option>{evs.map(e => <option key={e.event_id} value={e.event_id}>{e.name}</option>)}</select>}
          {key === 'run' && <select value={runId} onChange={e => setRunId(e.target.value)} style={inputStyle}><option value="">Latest run</option>{runs.map(r => <option key={r.id} value={r.id}>Wednesday {fmtDate(r.run_date)}</option>)}</select>}
          <a href={`/api/finance/reports/${key}?format=xlsx${qs ? `&${qs}` : ''}`} className="tbtn tbtn-teal" style={{ textDecoration: 'none' }}>Download spreadsheet</a>
        </div>
        {err && <div style={{ color: 'var(--red)' }}>{err}</div>}
        {!rep && !err && <div style={{ color: 'var(--ink3)' }}>Loading…</div>}
        {rep && (
          <div style={box}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>{rep.title}</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)', margin: '2px 0 12px' }}>{rep.subtitle}</div>
            {rep.rows.length === 0 ? <div style={{ color: 'var(--ink3)', fontSize: 13 }}>Nothing to show.</div> : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12 }}>
                  <thead><tr>{rep.columns.map(c => <th key={c.header} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '2px solid var(--border)', color: 'var(--ink3)', whiteSpace: 'nowrap' }}>{c.header}</th>)}</tr></thead>
                  <tbody>
                    {rep.rows.map((r, i) => r.kind === 'group'
                      ? <tr key={i}><td colSpan={rep.columns.length} style={{ padding: '10px 8px 4px', fontWeight: 800, color: 'var(--ink2)' }}>{show(r.cells[0])}</td></tr>
                      : <tr key={i} style={{ background: r.kind === 'total' ? 'var(--card-hi)' : undefined, fontWeight: r.kind === 'total' ? 800 : 400 }}>
                          {r.cells.map((c, j) => <td key={j} style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)', verticalAlign: 'top', textAlign: typeof c === 'object' && c ? 'right' : 'left', whiteSpace: typeof c === 'object' ? 'nowrap' : undefined }}>{show(c, rep.columns[j]?.date)}</td>)}
                        </tr>)}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
