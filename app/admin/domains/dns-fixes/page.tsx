'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import GodaddyWritePanel from '../GodaddyWritePanel'
import CloudflarePanel from '../CloudflarePanel'

/* DNS fixes: what EventPilot found wrong in the email-authentication records, what it would change, and what it already changed. Admins apply a fix with one click;
   every change is logged with the old records and can be undone. Automatic fixing (low-risk fixes on outreach domains only) is OFF until an admin switches it on. */
type Change = { type: string; name: string; before: string[]; after: string[] }
type Prop = { key: string; label: string; why: string; risk: 'low' | 'medium' | 'high'; autoAllowed: boolean; humanAfter?: string; changes: Change[] }
type Dom = { domain_id: string; domain: string; kind: string; host: 'godaddy' | 'cloudflare' | 'other'; ready: boolean; score: number | null; proposals: Prop[] }
type LogRow = { id: number; actor_name: string | null; action: string; domain: string; after: { fix?: string; mode?: string; verified?: boolean; score_before?: number | null; score_after?: number | null } | null; reason: string | null; created_at: string; rolled_back: boolean }
type Data = { proposals: Dom[]; log: LogRow[]; autofix: boolean; tokens: { godaddy: boolean; cloudflare: boolean } }
const HOST = { godaddy: 'GoDaddy DNS', cloudflare: 'Cloudflare DNS', other: 'Other DNS host (manual)' } as const
const riskColor = { low: 'teal', medium: 'amber', high: 'red' } as const
const th = { padding: 6, textAlign: 'left' as const, color: 'var(--ink3)' }

export default function DnsFixesPage() {
  const level = useLevel('domains')
  const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(''); const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({})
  const load = useCallback(() => fetch('/api/marketing/email-senders/dns-fixes').then(r => r.json()).then(j => j.error ? setErr(j.error) : setD(j)).catch(() => setErr('Could not load.')), [])
  useEffect(() => { if (level === 'admin') load() }, [level, load])
  const post = (url: string, body: object) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ message: 'Network error.' }))
  async function apply(dom: Dom, p: Prop) {
    if (!window.confirm(`${p.label} on ${dom.domain}?\n\n${p.changes.map(c => `${c.type} ${c.name}: ${c.after.join(' | ')}`).join('\n')}\n\nThe old records are saved and the change can be undone.`)) return
    setBusy(dom.domain_id + p.key); setMsg('')
    const r = await post('/api/marketing/email-senders/dns-fixes/apply', { domain_id: dom.domain_id, fix: p.key })
    setBusy(''); const text = `${r.message ?? r.error}${r.humanAfter ? ` Next step for a person: ${r.humanAfter}` : ''}`; setResults(x => ({ ...x, [dom.domain_id]: { ok: !!r.ok, text } })); setMsg(`${dom.domain}: ${text}`); load()
  }
  async function undo(row: LogRow) {
    if (!window.confirm(`Put the ${row.domain} records back as they were before this change?`)) return
    setBusy('u' + row.id); const r = await post('/api/marketing/email-senders/dns-fixes/rollback', { id: row.id }); setBusy(''); setMsg(`${row.domain}: ${r.message ?? r.error}`); load()
  }
  async function toggle(on: boolean) {
    if (on && !window.confirm('Switch on automatic fixing?\n\nOnce a day EventPilot will apply only these low-risk fixes, only on outreach domains, at most 5 per run: add Microsoft 365 to SPF, create a missing SPF or DMARC record, publish the Microsoft DKIM CNAMEs. It never touches main event domains and never tightens DMARC. You get an email for everything it does, and each change can be undone here.')) return
    setBusy('auto'); await post('/api/marketing/email-senders/dns-fixes/autofix', { enabled: on }); setBusy(''); load()
  }
  const head = <PageHeader eyebrow="Marketing · Domains" title="DNS fixes" description="Problems found in domain email-authentication records, what EventPilot would change, and what it has already changed. Every change is logged and can be undone." />
  if (level !== 'admin') return <div style={{ padding: 24 }}>{head}<Card padded>This page is for console admins.</Card></div>
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!d) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  return (
    <div style={{ padding: 24, maxWidth: 1100 }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <div style={{ fontWeight: 700 }}>Automatic fixing</div><Badge color={d.autofix ? 'teal' : 'grey'}>{d.autofix ? 'ON' : 'OFF'}</Badge><div style={{ flex: 1 }} />
            <Button variant={d.autofix ? 'ghost' : 'teal'} disabled={busy === 'auto'} onClick={() => toggle(!d.autofix)}>{d.autofix ? 'Switch off' : 'Switch on'}</Button>
          </div>
          <div style={{ fontSize: 13, color: 'var(--ink3)', marginTop: 6 }}>When on, the daily check applies only low-risk fixes on outreach domains (Microsoft 365 in SPF, a missing SPF or DMARC record, the Microsoft DKIM CNAMEs), at most 5 a run, and emails the admins what it did. Main event domains and DMARC tightening are never automatic. Recommended: try a few fixes by hand first, then switch it on.</div>
        </Card>
        <GodaddyWritePanel />
        <CloudflarePanel />
        {msg && <Card padded><div style={{ fontSize: 13 }}>{msg}</div></Card>}
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Proposed fixes ({d.proposals.reduce((n, x) => n + x.proposals.length, 0)})</div>
          {!d.proposals.length && <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Nothing to fix: the latest checks found no records EventPilot would change.</div>}
          {d.proposals.map(dom => (
            <div key={dom.domain_id} style={{ borderTop: '1px solid var(--border, #eee)', padding: '10px 0' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <b>{dom.domain}</b>{dom.score !== null && <Badge color={dom.score >= 36 ? 'teal' : dom.score >= 28 ? 'amber' : 'red'}>DNS {dom.score}/40</Badge>}
                <Badge color="grey">{HOST[dom.host]}</Badge>{dom.kind === 'main_event' && <Badge color="amber">main event domain</Badge>}
                {dom.host !== 'other' && !dom.ready && <Badge color="amber">token not saved</Badge>}
              </div>
              {results[dom.domain_id] && <div style={{ margin: '6px 0', padding: '6px 10px', borderRadius: 6, fontSize: 13, border: `1px solid ${results[dom.domain_id].ok ? 'var(--teal, #0d9488)' : 'var(--red, #dc2626)'}` }}>{results[dom.domain_id].ok ? 'Done. ' : 'Failed. '}{results[dom.domain_id].text}</div>}
              {dom.proposals.map(p => (
                <div key={p.key} style={{ marginTop: 8, paddingLeft: 10, borderLeft: '3px solid var(--border, #ddd)' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600 }}>{p.label}</span><Badge color={riskColor[p.risk]}>{p.risk} risk</Badge>{p.autoAllowed && <Badge color="teal">can run automatically</Badge>}
                    <div style={{ flex: 1 }} />
                    {dom.host !== 'other' && dom.ready ? <Button variant="teal" disabled={busy === dom.domain_id + p.key} onClick={() => apply(dom, p)}>{busy === dom.domain_id + p.key ? 'Applying…' : 'Apply'}</Button> : <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{dom.host === 'other' ? 'Make this change at the DNS host' : 'Save the token above to enable Apply'}</span>}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--ink3)', margin: '4px 0' }}>{p.why}</div>
                  {p.changes.map((c, i) => <div key={i} style={{ fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' }}>{c.type} <b>{c.name}</b>: {c.before.length ? <><s>{c.before.join(' | ')}</s> → </> : 'add '}{c.after.filter(a => !c.before.includes(a)).join(' | ')}</div>)}
                  {p.humanAfter && <div style={{ fontSize: 12, marginTop: 4 }}><b>Then a person must:</b> {p.humanAfter}</div>}
                </div>))}
            </div>))}
        </Card>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Change log</div>
          {!d.log.length ? <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No DNS changes yet.</div> : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr>{['When', 'Domain', 'What', 'By', 'Result', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{d.log.map(r => (
                <tr key={r.id} style={{ borderTop: '1px solid var(--border, #eee)' }}>
                  <td style={{ padding: 6 }}>{new Date(r.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</td><td style={{ padding: 6 }}>{r.domain}</td>
                  <td style={{ padding: 6 }}>{r.action === 'dns_fix_rolled_back' ? 'Undo' : r.reason ?? r.after?.fix}</td><td style={{ padding: 6 }}>{r.actor_name ?? '—'}</td>
                  <td style={{ padding: 6 }}>{r.action === 'dns_fix_failed' ? <Badge color="red">failed</Badge> : r.action === 'dns_fix_rolled_back' ? <Badge color="grey">undone</Badge> : r.rolled_back ? <Badge color="grey">undone later</Badge> : <Badge color={r.after?.verified ? 'teal' : 'amber'}>{r.after?.verified ? 'applied' : 'check records'}</Badge>}{r.action === 'dns_fix_failed' && r.reason ? <span style={{ fontSize: 12 }}> {r.reason}</span> : null}{r.after?.score_before != null && r.after?.score_after != null ? <span style={{ fontSize: 12, color: 'var(--ink3)' }}> {r.after.score_before}→{r.after.score_after}</span> : null}</td>
                  <td style={{ padding: 6 }}>{r.action === 'dns_fix_applied' && !r.rolled_back && <Button variant="ghost" disabled={busy === 'u' + r.id} onClick={() => undo(r)}>Undo</Button>}</td>
                </tr>))}</tbody>
            </table>)}
        </Card>
      </div>
    </div>
  )
}
