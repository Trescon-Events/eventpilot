'use client'
import { Badge, Button, Card, Input, Select } from '@/app/components/ui'
import { googleItems, targetOf, titleOf, type Choices, type GoogleKey, type GoogleLook } from '@/app/lib/website-admin/setup-flow'
import { Choice, Dim, Head, Line, Row, Title, count, days } from './parts'
import type { View } from './useSetup'

/* Step 4: ready-made suggestions for how the website looks in Google. Each is used, or left for later; the texts can be changed first. */
const box: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '12px 16px', marginTop: 10, fontSize: 14, lineHeight: 1.55, overflowWrap: 'anywhere' }
export default function StepGoogle({ view, look, value, choose, again, locked }: { view: View; look: GoogleLook; value: Choices['google']; choose: (c: Choices['google']) => void; again: () => void; locked: boolean }) {
  const { now, series } = view, items = googleItems(look, now), settled = items.filter(k => value.items[k]).length, f = now.facts
  const set = (k: GoogleKey, x: 'use' | 'later') => choose({ ...value, items: { ...value.items, [k]: x } })
  const card: Record<GoogleKey, { title: string; why: string; body: React.ReactNode }> = {
    event: { title: 'Event details for Google', why: 'So Google can list the event with its dates and place.', body: f && <div style={box}><div style={{ fontWeight: 700, fontSize: 16 }}>{f.name}</div><div>{days(f.start, f.end)}</div><div>{f.place}</div></div> },
    org: { title: 'The brand behind this website', why: `A note for Google that visitors don’t see. It says that this website belongs to the ${now.org?.name ?? series.name} brand, with its logo and social media pages. Copied from ${series.key}, so all editions say the same.`, body: now.org && <div style={box}><div style={{ fontWeight: 700, fontSize: 16 }}>{now.org.name}</div><div>{[now.org.url.replace(/^https?:\/\/|\/$/g, ''), now.org.logo ? 'the logo' : '', now.org.sameAs?.length ? count(now.org.sameAs.length, 'social media page') : ''].filter(Boolean).join(', ').replace(/, ([^,]+)$/, ' and $1')}</div></div> },
    titles: { title: `${count(look.titles.length, 'page')} with the same title as another page`, why: 'Google can’t tell them apart. Each gets its own title. You can change the words.', body: <div style={box}>{look.titles.map((t, n) => <label key={t.path} style={{ display: 'grid', gap: 4, marginTop: n ? 12 : 0 }}><span style={{ color: 'var(--ink3)', fontSize: 13 }}>{series.key}{t.path}</span><Input disabled={locked} maxLength={120} value={value.titles[t.path] ?? t.title} onChange={e => choose({ ...value, titles: { ...value.titles, [t.path]: e.target.value } })} aria-label={`Title of ${t.path}`} /><span style={{ color: 'var(--ink3)', fontSize: 12.5 }}>{count(titleOf(t, value).length, 'letter')}{titleOf(t, value).length > 65 ? ', Google may cut it off' : ''}</span></label>)}</div> },
    old: { title: `${count(look.old.length, 'old address', 'old addresses')} no longer ${look.old.length === 1 ? 'works' : 'work'}`, why: 'Visitors who use one will be sent to the page you choose, for good.', body: <div style={box}>{look.old.map((o, n) => { const to = targetOf(o, value); return <label key={o.from} style={{ display: 'grid', gap: 4, marginTop: n ? 14 : 0 }}><span><b>{o.from}</b> <span style={{ color: 'var(--ink3)' }}>{o.why}</span></span><Select disabled={locked} aria-label={`New page for ${o.from}`} value={to} onChange={e => choose({ ...value, old: { ...value.old, [o.from]: e.target.value } })}><option value="">Choose the page visitors should see…</option>{[...new Set([...(to ? [to] : []), ...look.paths])].map(p => <option key={p} value={p}>{p}</option>)}</Select></label> })}</div> },
  }
  const done = [now.seo.event ? 'Google is told about the event.' : look.ownEvent ? 'The website tells Google about the event itself.' : '', now.seo.org ? 'Google knows the brand behind this website.' : look.ownOrg ? 'The website tells Google its brand itself.' : ''].filter(Boolean)
  return <>
    <Title sub={items.length ? 'EventPilot prepared these from the event and the website. Use them, or leave them for later.' : 'EventPilot has no suggestion for this website.'}>How this website looks in Google</Title>
    {look.note && <Card padded><Dim>{look.note}</Dim></Card>}
    {items.length > 1 && <Row><Button variant="teal" disabled={locked} onClick={() => choose({ ...value, items: { ...value.items, ...Object.fromEntries(items.map(k => [k, 'use'])) } })}>Use all {items.length} suggestions</Button><Dim>{settled} of {items.length} chosen</Dim></Row>}
    {items.map(k => <Card key={k} padded><Head title={card[k].title} state={value.items[k] === 'use' ? <Badge color="teal">Will be used</Badge> : value.items[k] ? <Badge color="grey">Left for later</Badge> : <Badge color="amber">Needs your choice</Badge>} /><Dim>{card[k].why}</Dim>{card[k].body}
      <Row><Choice disabled={locked} on={value.items[k] === 'use'} onClick={() => set(k, 'use')}>Use this</Choice><Choice disabled={locked} on={value.items[k] === 'later'} onClick={() => set(k, 'later')}>Later</Choice></Row></Card>)}
    {!f && !now.seo.event && !look.ownEvent && <Card padded color="amber"><Head title="Event details for Google" state={<Badge color="amber">Not possible yet</Badge>} /><Dim>Google can’t be told about the event: {now.factsWhy}. It stays on the list of open points.</Dim></Card>}
    {done.length > 0 && <Card padded>{done.map((d, n) => <Line key={d} first={!n} name="Already done" state={<Badge color="teal">Live</Badge>}>{d}</Line>)}</Card>}
    <Row><Button variant="ghost" disabled={locked} onClick={again}>Look again</Button><Dim>Google may show different words. Every text can be changed later under SEO.</Dim></Row>
  </>
}
