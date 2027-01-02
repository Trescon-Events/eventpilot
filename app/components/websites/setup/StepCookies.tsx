'use client'
import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import { remover, type Choices, type CookiesLook } from '@/app/lib/website-admin/setup-flow'
import { Choice, Dim, Head, Line, Row, Title, day } from './parts'
import { SETUP_URL, type View } from './useSetup'

/* Step 2: the cookie banner as visitors will see it, and the tools that collect data. The preview runs the very files that are live on the series website, closed off: it can't load anything, set a cookie or count a visit. */
function Preview({ series, folder }: { series: string; folder: string }) {
  const [files, setFiles] = useState<{ js: string; css: string } | null>(null), [err, setErr] = useState(''), [turn, setTurn] = useState(0)
  useEffect(() => {
    let alive = true
    fetch(`${SETUP_URL}?preview=${encodeURIComponent(series)}`).then(r => r.json()).then(d => { if (!alive) return; if (d.js) setFiles(d); else setErr(d.error ?? 'The live banner could not be read.') }).catch(() => { if (alive) setErr('The live banner could not be read.') })
    return () => { alive = false }
  }, [series, turn])
  const doc = useMemo(() => files && `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><style>body{margin:0;font-family:Arial,sans-serif;color:GrayText;background:Canvas;color-scheme:light}p.x{margin:0;padding:20px 24px;font-weight:700}${files.css.replace(/<\//g, '<\\/')}</style>
<script>Object.defineProperty(document,'cookie',{get:function(){return ''},set:function(){}});navigator.sendBeacon=function(){return true}</script></head><body><p class="x">${series}${folder}</p><script id="site-setup" data-site="${folder}" data-gtm="">${files.js.replace(/<\/script/gi, '<\\/script')}</script></body></html>`, [files, series, folder])
  if (err) return <Card padded color="amber"><Head title="The preview can’t be shown right now" /><Dim>{err} The banner itself is the same one that {series} uses; you can see it there.</Dim><Row><Button variant="teal" onClick={() => { setErr(''); setTurn(n => n + 1) }}>Try again</Button></Row></Card>
  return <Card padded><Head title="This is what visitors see" state={<Button variant="ghost" onClick={() => setTurn(n => n + 1)}>Show it again</Button>} />
    {doc ? <iframe key={turn} title="Preview of the cookie banner" sandbox="allow-scripts" srcDoc={doc} style={{ width: '100%', height: 350, border: '1px solid var(--border)', borderRadius: 10, background: 'white' }} /> : <div style={{ height: 350, display: 'grid', placeItems: 'center' }}><Dim>Loading the banner…</Dim></div>}
    <Dim>Try the buttons. In this preview nothing is saved or counted, and the links don’t open. The wording is the same on every website of the series and can’t be changed here.</Dim></Card>
}

export default function StepCookies({ view, look, value, choose, locked }: { view: View; look: CookiesLook | undefined; value: Choices['cookies']; choose: (c: Choices['cookies']) => void; locked: boolean }) {
  const { now, series, first } = view, folder = (now.details?.link ?? first.link).slice(series.key.length) || '/'
  return <>
    <Title sub={now.banner.on ? `The banner is already on${now.banner.since ? ` since ${day(now.banner.since)}` : ''}. Nothing changes here.` : 'The banner appears on every page once you put the website live.'}>Cookie banner</Title>
    <Preview series={series.key} folder={folder} />
    {look && <Card padded><Head title="Tools that may collect visitor data" /><Dim>After the setup, EventPilot looks at the home page every day and tells {now.told.map(p => p.name).join(' and ') || 'the people under Access'} if another tool appears there.</Dim>{look.note && <Dim>{look.note}</Dim>}
      <div style={{ marginTop: 8 }}>{look.tools.map((t, n) => <Line key={t.key} first={!n} name={t.label} state={t.status === 'live' ? <Badge color="teal">Already approved</Badge> : t.status === 'series' ? <Badge color="teal">Approved for this series</Badge> : value.tools[t.key] ? <Badge color={value.tools[t.key] === 'allow' ? 'teal' : 'purple'}>{value.tools[t.key] === 'allow' ? 'Will be approved' : 'To be removed'}</Badge> : <Badge color="amber">Needs your choice</Badge>}>
        {t.purpose} <span style={{ color: 'var(--ink3)' }}>({t.id})</span>
        {t.direct && <Dim><b style={{ color: 'var(--amber)' }}>It runs before the visitor has agreed</b>, because it is written straight into the page. {t.status === 'ask' ? 'If it belongs here, it should be moved into Tag Manager, where it waits for the answer.' : 'It should be moved into Tag Manager, where it waits for the answer.'}</Dim>}
        {t.status === 'ask' && <><Dim>This one is on the website, but {series.name} has not approved it before. If you don’t know it, have it removed.</Dim><Row>
          <Choice disabled={locked} on={value.tools[t.key] === 'allow'} onClick={() => choose({ tools: { ...value.tools, [t.key]: 'allow' } })}>It belongs here</Choice>
          <Choice disabled={locked} on={value.tools[t.key] === 'remove'} onClick={() => choose({ tools: { ...value.tools, [t.key]: 'remove' } })}>It has to be removed</Choice></Row>{value.tools[t.key] === 'remove' && <Dim>{remover(now, view.me.name)?.name ?? 'The web team'} gets a task for this when you put the website live.</Dim>}</>}</Line>)}</div></Card>}
  </>
}
