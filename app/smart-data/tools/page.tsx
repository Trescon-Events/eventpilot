'use client'
import { useRef, useState } from 'react'
import { Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, ListInput, small, td, th } from '@/app/components/smart-data/kit'
import type { ListKind } from '@/app/lib/smart-data/read-list'

const TOOLS: Record<string, { label: string; what: string; cost: string; kind: ListKind; result: string }> = {
  link: { label: 'LinkedIn link fixer', what: 'Turns Sales Navigator, encoded or broken links into normal profile links. Each row needs the first name, last name and company.', cost: 'Free.', kind: 'people', result: 'Normal link' },
  website: { label: 'Website finder', what: 'Finds the official website of a company. Says "Not found" rather than give a doubtful one.', cost: 'Up to 1 Apollo credit for a company not looked up before.', kind: 'companies', result: 'Website' },
  category: { label: 'Category finder', what: 'Suggests the L2 category from the company\'s own website.', cost: 'Free.', kind: 'companies', result: 'L2' },
  email: { label: 'Email check', what: 'Says if an address is safe to send to.', cost: 'Up to 1 check each with MillionVerifier and ZeroBounce for an address not checked before.', kind: 'people', result: 'Result' },
}
type Line = Record<string, string> & { answer?: string; note?: string }

export default function ToolsPage() {
  const [tool, setTool] = useState('link'), [rows, setRows] = useState<Line[]>([]), [running, setRunning] = useState(false), [err, setErr] = useState(''), stop = useRef(false), t = TOOLS[tool]
  const done = rows.filter(r => 'note' in r).length
  async function run() {
    setRunning(true); setErr(''); stop.current = false
    let next = rows.findIndex(r => !('note' in r))
    const work = async () => {
      while (next >= 0 && next < rows.length && !stop.current) {
        const i = next++, r = rows[i]
        if ('note' in r) continue
        const a = await api<{ answer: string | null; note: string }>('/api/smart-data/tools', { tool, firstName: r.firstName, lastName: r.lastName, company: r.name ?? r.company, link: r.linkedinUrl, website: r.domain, country: r.country, email: r.email })
        if (a.error) { stop.current = true; setErr(`Stopped: ${a.error}`); return }
        setRows(all => all.map((x, j) => j === i ? { ...x, answer: a.answer ?? '', note: a.note } : x))
      }
    }
    await Promise.all([work(), work(), work()])
    setRunning(false)
  }
  function download() {
    const cols = [...new Set(rows.flatMap(r => Object.keys(r)))].filter(c => c !== 'answer' && c !== 'note'), cell = (v = '') => `"${(/^[=+\-@\t]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`
    const csv = [[...cols, t.result, 'Note'], ...rows.map(r => [...cols.map(c => r[c]), r.answer, r.note])].map(l => l.map(x => cell(x)).join(',')).join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv' })); a.download = `${tool}-results.csv`; a.click(); URL.revokeObjectURL(a.href)
  }
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Tools" description="One job at a time, outside a request. Keep this page open while it runs." />
      <div style={{ padding: 24, maxWidth: 980, display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{Object.entries(TOOLS).map(([k, x]) => <Button key={k} variant={tool === k ? 'solid' : 'ghost'} disabled={running} onClick={() => { setTool(k); setRows([]); setErr('') }}>{x.label}</Button>)}</div>
        <Card padded><div style={{ display: 'grid', gap: 10 }}><div style={{ fontSize: 13 }}>{t.what} <span style={small}>{t.cost}</span></div>{!rows.length && <ListInput key={tool} kind={t.kind} useLabel="Use this list" onUse={r => setRows(r)} />}
          {rows.length > 0 && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {running ? <Button variant="ghost" onClick={() => { stop.current = true }}>Stop</Button> : done < rows.length && <Button onClick={() => void run()}>{done ? 'Continue' : 'Start'}</Button>}
            {done > 0 && !running && <Button variant="ghost" onClick={download}>Download results</Button>}{!running && <Button variant="ghost" onClick={() => { setRows([]); setErr('') }}>New list</Button>}
            <span style={small}>{done.toLocaleString('en-GB')} of {rows.length.toLocaleString('en-GB')} done</span>
          </div>}
        </div></Card>
        <Err>{err}</Err>
        {rows.length > 0 && <Card padded><div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Given</th><th style={th}>{t.result}</th><th style={th}>Note</th></tr></thead>
          <tbody>{rows.slice(0, 200).map((r, i) => <tr key={i}><td style={td}>{[r.firstName, r.lastName, r.name ?? r.company, r.email, r.domain, r.linkedinUrl].filter(Boolean).join(', ')}</td><td style={td}>{'note' in r ? r.answer || 'Not found' : ''}</td><td style={{ ...td, color: 'var(--ink3)' }}>{r.note}</td></tr>)}</tbody>
        </table></div>{rows.length > 200 && <div style={small}>The first 200 are shown. The download has all of them.</div>}</Card>}
      </div>
    </div>
  )
}
