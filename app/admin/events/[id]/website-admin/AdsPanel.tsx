'use client'
import { useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'
import { UTM_MEDIUMS, UTM_SOURCES, buildUtm } from '@/app/lib/website-admin/utm'
import type { AdsReport } from '@/app/lib/website-admin/ads-report'
import type { AdsDetail } from '@/app/lib/google-ads/reports'

type Conn = { clientConfigured: boolean; connected: boolean; connectedAt: string | null; redirectUri: string }

/* Ads & campaigns tab: read-only. Paid campaign results and site traffic by campaign from Google Analytics 4, a tagging check, and a link builder with one naming convention. Changes nothing anywhere. */

const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px', width: '100%' }
const lbl: React.CSSProperties = { fontSize: '12px', color: 'var(--ink3)', marginBottom: '3px' }
const th: React.CSSProperties = { textAlign: 'left', padding: '6px 8px', fontSize: '12px', color: 'var(--ink3)', fontWeight: 600, whiteSpace: 'nowrap' }
const td: React.CSSProperties = { padding: '6px 8px', fontSize: '13px', borderTop: '1px solid var(--line, #2a3a44)' }
const num = (n: number) => Math.round(n).toLocaleString('en-US')

export default function AdsPanel({ eventId, siteUrl }: { eventId: string; siteUrl: string }) {
  const [days, setDays] = useState(28)
  const [rep, setRep] = useState<AdsReport | null>(null)
  const [prefixes, setPrefixes] = useState('')
  const [saved, setSaved] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [savedCustomer, setSavedCustomer] = useState('')
  const [detail, setDetail] = useState<AdsDetail | null>(null)
  const [detailErr, setDetailErr] = useState('')
  const [adminConn, setAdminConn] = useState<Conn | null>(null)
  const [cid, setCid] = useState('')
  const [csec, setCsec] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [u, setU] = useState({ base: '/', source: 'linkedin', medium: 'paid-social', campaign: '', content: '' })

  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/ads?event_id=${eventId}&days=${days}`).then(r => r.json()).then(d => {
      if (!alive) return
      setLoading(false)
      setDetail(d.detail ?? null); setDetailErr(d.detailError ?? '')
      if (typeof d.customerId === 'string') { setSavedCustomer(d.customerId); setCustomerId(c => (reload === 0 ? d.customerId : c)) }
      if (d.prefixes) { setSaved((d.prefixes as string[]).join(', ')); setPrefixes(p => (reload === 0 ? (d.prefixes as string[]).join(', ') : p)) }
      if (d.error) { setErr(d.error); setRep(null) } else { setErr(''); setRep(d.report) }
    }).catch(() => { if (alive) { setLoading(false); setErr('Could not load.') } })
    return () => { alive = false }
  }, [eventId, days, reload])

  useEffect(() => {
    let alive = true
    fetch('/api/admin/google-ads/client').then(r => r.ok ? r.json() : null).then(d => { if (alive && d) setAdminConn(d) }).catch(() => {})
    return () => { alive = false }
  }, [reload])

  async function saveClient() {
    const r = await fetch('/api/admin/google-ads/client', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: cid, clientSecret: csec }) })
    const d = await r.json().catch(() => ({}))
    setToast({ text: r.ok ? 'Saved.' : (d.error ?? 'Something went wrong.'), type: r.ok ? 'success' : 'error' })
    if (r.ok) { setCid(''); setCsec(''); setReload(n => n + 1) }
  }

  async function savePrefixes() {
    const list = prefixes.split(',').map(x => x.trim()).filter(Boolean)
    const r = await fetch('/api/events/website-admin/ads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'save_prefixes', prefixes: list, customerId }) })
    const d = await r.json().catch(() => ({}))
    setToast({ text: r.ok ? 'Saved.' : (d.error ?? 'Something went wrong.'), type: r.ok ? 'success' : 'error' })
    if (r.ok) { setLoading(true); setReload(n => n + 1) }
  }

  const built = useMemo(() => buildUtm(u, siteUrl), [u, siteUrl])
  const cur = rep?.currency ? rep.currency + ' ' : ''
  const grouped = useMemo(() => {
    const m = new Map<string, { problem: string; n: number; sessions: number }>()
    for (const i of rep?.tagIssues ?? []) { const k = i.problem; const g = m.get(k) ?? { problem: k, n: 0, sessions: 0 }; g.n++; g.sessions += i.sessions; m.set(k, g) }
    return [...m.values()]
  }, [rep])

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <Card padded>
        <div style={{ fontWeight: 700 }}>Ads &amp; campaigns</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          Read-only. Paid results come from Google Analytics (the Google Ads accounts are linked to it), so budgets, keywords and search terms are not shown, and nothing here can change an ad account. Google Analytics only counts visitors who accepted cookies, so visit numbers are lower than the ad platforms&apos; own click counts.
        </div>
        <div style={{ display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          {[7, 28, 90].map(d => <Button key={d} variant={d === days ? 'teal' : 'ghost'} onClick={() => { setLoading(true); setDays(d) }}>Last {d} days</Button>)}
          {rep && <span style={{ fontSize: '12px', color: 'var(--ink3)' }}>{rep.start} to {rep.end} · {rep.currency}</span>}
        </div>
      </Card>

      <Card padded>
        <div style={{ fontWeight: 600, marginBottom: '6px' }}>Which Google Ads campaigns belong to this event?</div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '6px' }}>The Google Ads account also runs other events&apos; campaigns. Type how this event&apos;s campaign names start, separated by commas (for example <b>DFS</b>).</div>
        <div style={{ display: 'flex', gap: '8px' }}><input style={inp} value={prefixes} onChange={e => setPrefixes(e.target.value)} placeholder="DFS" /><Button variant="teal" disabled={prefixes.trim() === saved.trim() && customerId === savedCustomer} onClick={savePrefixes}>Save</Button></div>
        <div style={{ ...lbl, marginTop: '10px' }}>Google Ads account number for this event (10 digits, optional; needed for budgets, keywords and search terms)</div>
        <input style={inp} value={customerId} onChange={e => setCustomerId(e.target.value)} placeholder="511-069-0068" />
        {rep?.unfiltered && <div style={{ marginTop: '8px' }}><Badge color="amber">not filtered</Badge> <span style={{ fontSize: '12px' }}>Every campaign in the linked account is shown below, including other events.</span></div>}
        {!!rep?.hiddenCampaigns && <div style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '6px' }}>{rep.hiddenCampaigns} other campaign(s) in the account are hidden by this filter.</div>}
      </Card>

      {adminConn && (!adminConn.clientConfigured || !adminConn.connected) && (
        <Card padded>
          <div style={{ fontWeight: 600, marginBottom: '6px' }}>Connect Google Ads (admin, one time)</div>
          <div style={{ fontSize: '12px', color: 'var(--ink3)', lineHeight: 1.6, marginBottom: '8px' }}>Adds budgets, keywords and search terms. It only ever reads; nothing here can change an ad account. Sign in as the login that owns the Trescon manager account. The sign-in client must come from the Google Cloud project <b>dfs-daily-summary</b>, where Google Ads API access was granted. Add this exact redirect address to it: <code>{adminConn.redirectUri}</code></div>
          {!adminConn.clientConfigured ? (
            <div style={{ display: 'grid', gap: '8px' }}>
              <input style={inp} placeholder="OAuth client ID (…apps.googleusercontent.com)" value={cid} onChange={e => setCid(e.target.value)} />
              <input style={inp} type="password" placeholder="OAuth client secret" value={csec} onChange={e => setCsec(e.target.value)} />
              <div><Button variant="teal" disabled={!cid || !csec} onClick={saveClient}>Save client</Button></div>
            </div>
          ) : <a href="/api/admin/google-ads/connect"><Button variant="teal">Connect Google Ads</Button></a>}
        </Card>)}
      {adminConn?.connected && <div style={{ fontSize: '12px', color: 'var(--ink3)' }}><Badge color="teal">Google Ads connected</Badge> read-only{customerId ? '' : ' · add the account number above to see budgets, keywords and search terms'}</div>}
      {detailErr && !loading && <Card padded><Badge color="amber">Google Ads detail</Badge> {detailErr}</Card>}
      {detail && !loading && (
        <Card padded>
          <div style={{ fontWeight: 600, marginBottom: '8px' }}>Campaigns, budgets and status (Google Ads, last {days === 28 ? 30 : days} days)</div>
          <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Campaign</th><th style={th}>Status</th><th style={th}>Type</th><th style={th}>Daily budget</th><th style={th}>Spend</th><th style={th}>Clicks</th><th style={th}>Conversions</th></tr></thead>
            <tbody>{detail.campaigns.map(c => <tr key={c.name}><td style={td}>{c.name}</td><td style={td}>{c.status}</td><td style={td}>{c.channel}</td><td style={td}>{detail.currency} {num(c.budget)}</td><td style={td}>{detail.currency} {num(c.cost)}</td><td style={td}>{num(c.clicks)}</td><td style={td}>{c.conversions.toFixed(1)}</td></tr>)}</tbody></table></div>
          {detail.keywords.length > 0 && <><div style={{ fontWeight: 600, margin: '14px 0 6px' }}>Top keywords by spend</div><table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Keyword</th><th style={th}>Match</th><th style={th}>Spend</th><th style={th}>Clicks</th><th style={th}>Conversions</th></tr></thead><tbody>{detail.keywords.map((k, i) => <tr key={i}><td style={td}>{k.keyword}</td><td style={td}>{k.match}</td><td style={td}>{num(k.cost)}</td><td style={td}>{num(k.clicks)}</td><td style={td}>{k.conversions.toFixed(1)}</td></tr>)}</tbody></table></>}
          {detail.terms.length > 0 && <><div style={{ fontWeight: 600, margin: '14px 0 6px' }}>Top search terms by spend</div><table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>What people searched</th><th style={th}>Campaign</th><th style={th}>Spend</th><th style={th}>Clicks</th><th style={th}>Conversions</th></tr></thead><tbody>{detail.terms.map((k, i) => <tr key={i}><td style={td}>{k.term}</td><td style={td}>{k.campaign}</td><td style={td}>{num(k.cost)}</td><td style={td}>{num(k.clicks)}</td><td style={td}>{k.conversions.toFixed(1)}</td></tr>)}</tbody></table></>}
          {detail.notes.map(t => <div key={t} style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '8px' }}>{t}</div>)}
        </Card>)}

      {loading && <Card padded>Loading from Google Analytics…</Card>}
      {err && !loading && <Card padded><Badge color="amber">could not load</Badge> {err}</Card>}

      {rep && !loading && <>
        <Card padded>
          <div style={{ fontWeight: 600, marginBottom: '8px' }}>Paid campaigns (Google Ads)</div>
          {rep.paid.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>No spend in this period.</div> : (
            <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Campaign</th><th style={th}>Spend</th><th style={th}>Clicks</th><th style={th}>Impressions</th><th style={th}>Click rate</th><th style={th}>Cost / click</th><th style={th}>Key events</th><th style={th}>Cost / key event</th></tr></thead>
              <tbody>
                {rep.paid.map(p => <tr key={p.campaign}><td style={td}>{p.campaign}</td><td style={td}>{cur}{num(p.cost)}</td><td style={td}>{num(p.clicks)}</td><td style={td}>{num(p.impressions)}</td><td style={td}>{(p.ctr * 100).toFixed(2)}%</td><td style={td}>{p.cpc.toFixed(2)}</td><td style={td}>{num(p.keyEvents)}</td><td style={td}>{p.costPerKeyEvent === null ? 'n/a' : num(p.costPerKeyEvent)}</td></tr>)}
                <tr><td style={{ ...td, fontWeight: 700 }}>Total</td><td style={{ ...td, fontWeight: 700 }}>{cur}{num(rep.paidTotal.cost)}</td><td style={td}>{num(rep.paidTotal.clicks)}</td><td style={td}>{num(rep.paidTotal.impressions)}</td><td style={td}>{(rep.paidTotal.ctr * 100).toFixed(2)}%</td><td style={td}>{rep.paidTotal.cpc.toFixed(2)}</td><td style={td}>{num(rep.paidTotal.keyEvents)}</td><td style={td}>{rep.paidTotal.costPerKeyEvent === null ? 'n/a' : num(rep.paidTotal.costPerKeyEvent)}</td></tr>
              </tbody></table></div>)}
          <div style={{ fontSize: '12px', color: 'var(--ink3)', marginTop: '8px' }}>&quot;Key events&quot; are the goals Google Analytics counts (form submissions and similar) from visitors who accepted cookies; true cost per lead is higher-quality in HubSpot.</div>
        </Card>

        <Card padded>
          <div style={{ fontWeight: 600, marginBottom: '8px' }}>All site traffic by source (this site only)</div>
          <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Source</th><th style={th}>Medium</th><th style={th}>Campaign</th><th style={th}>Visits</th><th style={th}>Key events</th><th style={th}>Lead forms</th></tr></thead>
            <tbody>{rep.traffic.slice(0, 40).map((t, i) => <tr key={i}><td style={td}>{t.source}</td><td style={td}>{t.medium}</td><td style={td}>{t.campaign}</td><td style={td}>{num(t.sessions)}</td><td style={td}>{num(t.keyEvents)}</td><td style={td}>{num(t.leads)}</td></tr>)}</tbody></table></div>
        </Card>

        <Card padded>
          <div style={{ fontWeight: 600, marginBottom: '6px' }}>Link tagging check</div>
          {grouped.length === 0 ? <div style={{ fontSize: '13px' }}><Badge color="teal">all good</Badge> Every meaningful source in this period follows the naming convention.</div> : <>
            <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '8px' }}>Links that do not follow the convention make results harder to compare. Old campaigns cannot be re-tagged; use the builder below for new ones.</div>
            <div style={{ display: 'grid', gap: '6px' }}>{grouped.map(g => <div key={g.problem} style={{ fontSize: '13px' }}><Badge color="amber">{g.n} source{g.n > 1 ? 's' : ''}</Badge> {g.problem} · {num(g.sessions)} visits</div>)}</div>
            <details style={{ marginTop: '8px', fontSize: '12px' }}><summary style={{ cursor: 'pointer' }}>Show each one</summary>
              <ul style={{ margin: '6px 0 0 18px' }}>{rep.tagIssues.map((i, k) => <li key={k}>{i.source} | {i.medium} | {i.campaign} ({num(i.sessions)} visits)</li>)}</ul></details></>}
        </Card>
      </>}

      <Card padded>
        <div style={{ fontWeight: 600, marginBottom: '6px' }}>Campaign link builder</div>
        <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '10px' }}>One convention for every link we place: lowercase with underscores, and a fixed list of mediums. Google Ads campaigns are tagged automatically; use this for everything else (LinkedIn, email, partners, QR codes).</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px' }}>
          <div><div style={lbl}>Page (path or https address)</div><input style={inp} value={u.base} onChange={e => setU({ ...u, base: e.target.value })} /></div>
          <div><div style={lbl}>Where it will be placed</div><input style={inp} list="utm-sources" value={u.source} onChange={e => setU({ ...u, source: e.target.value })} /><datalist id="utm-sources">{UTM_SOURCES.map(s => <option key={s} value={s} />)}</datalist></div>
          <div><div style={lbl}>Type</div><select style={inp} value={u.medium} onChange={e => setU({ ...u, medium: e.target.value })}>{UTM_MEDIUMS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>
          <div><div style={lbl}>Campaign name</div><input style={inp} value={u.campaign} onChange={e => setU({ ...u, campaign: e.target.value })} placeholder="dfs27_delegates_gcc" /></div>
          <div><div style={lbl}>Which version (optional)</div><input style={inp} value={u.content} onChange={e => setU({ ...u, content: e.target.value })} placeholder="video_a" /></div>
        </div>
        <div style={{ marginTop: '10px', fontSize: '13px', wordBreak: 'break-all' }}>
          {'error' in built ? <span style={{ color: 'var(--ink3)' }}>{built.error}</span> : <><code>{built.url}</code> <Button variant="ghost" onClick={() => navigator.clipboard.writeText(built.url).then(() => setToast({ text: 'Copied.', type: 'success' }))}>Copy</Button></>}
        </div>
      </Card>
    </div>
  )
}
