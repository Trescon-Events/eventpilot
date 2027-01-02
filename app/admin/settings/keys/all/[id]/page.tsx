'use client'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import PageHeader from '@/app/components/PageHeader'
import { Badge, Button, Card } from '@/app/components/ui'
import { CardHead, dim, niceDate } from '@/app/components/websites/Attention'
import { useKeys } from '@/app/components/keys/KeysShell'
import { Code, Expires, Fact, GRID, NotRead, WRAP, say } from '@/app/components/keys/parts'
import { useBreadcrumbLabel } from '@/app/lib/nav/breadcrumb-labels'
import { CREDENTIALS } from '@/app/lib/registry/credentials'
import { KEYS_ROOT, MODE, STORE_LABEL, canRenew } from '@/app/lib/registry/keys-view'

/* One key: what it is for, when it expires, who owns it, where it is kept, and the button to renew it step by step. */
export default function KeyPage() {
  const { id } = useParams<{ id: string }>(), { now, loading, failed, dates, usage, rotations, stored, renew, setDate, owner } = useKeys(), c = CREDENTIALS.find(x => x.id === id)
  useBreadcrumbLabel(id, c?.platform)
  const back = <Link href={`${KEYS_ROOT}/all`} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13, textDecoration: 'none' }}>← All keys</Link>
  if (!c) return <div style={WRAP}><PageHeader eyebrow="Admin settings · Keys & Credentials" title="Key not found" description="This key is not in the list. It may have been removed or renamed." /><div style={GRID}><div>{back}</div></div></div>
  const mode = MODE[c.mode], r = rotations?.[c.id]
  return (
    <div style={WRAP}>
      <PageHeader eyebrow={`Keys & Credentials · ${c.group}`} title={c.platform} description={c.what} />
      <div style={GRID}>
        <div>{back}</div>
        {failed && <NotRead owner={owner} />}
        <Card padded>
          <CardHead title="Status" />
          <Fact first name="Expires">{loading ? 'Loading…' : <span style={{ display: 'inline-flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>{dates ? <Expires e={dates[c.id]} now={now} known fixed={!canRenew(c)} /> : 'Could not be read'}{dates?.[c.id]?.source === 'auto' && <span style={dim}>read from the platform</span>}{owner && <button onClick={() => setDate(c)} style={{ background: 'none', border: 0, padding: 0, color: 'var(--teal)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>{dates?.[c.id]?.expiresOn || dates?.[c.id]?.source === 'never' ? 'Change' : 'Set the date'}</button>}</span>}</Fact>
          <Fact name="Last renewed">{loading ? 'Loading…' : !rotations ? 'Could not be read' : r ? `${niceDate(r.at)}${r.by ? ` by ${r.by}` : ''}` : 'Not recorded'}</Fact>
          <Fact name="Used by">{usage[c.id].join(', ')}</Fact>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', paddingTop: 14, borderTop: '1px solid var(--border-light)' }}>{canRenew(c) ? owner ? <><Button variant="teal" onClick={() => renew(c)}>Renew this key</Button><span style={dim}>EventPilot takes you through it step by step.</span></> : <span style={dim}>Only the Super Admin can renew keys.</span> : <span style={{ ...dim, color: 'var(--amber)' }}>This one can’t simply be renewed. Read below before you change anything.</span>}</div>
        </Card>
        <Card padded>
          <CardHead title="Renewing it" />
          <Fact first name="Good to know"><Badge color={mode.color}>{mode.label}</Badge><div style={{ marginTop: 4 }}>{mode.hint}</div></Fact>
          <Fact name="Steps">{c.rotate}</Fact>
          {c.alsoSet && <Fact name="Also change it here"><span style={{ color: 'var(--amber)' }}>{c.alsoSet}</span></Fact>}
          {c.note && <Fact name="Note">{c.note}</Fact>}
        </Card>
        <Card padded>
          <CardHead title="Account and place" />
          <Fact first name="Sign in as">{say(c.login)}</Fact>
          <Fact name="Where to manage it"><a href={c.consoleUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)', fontWeight: 700 }}>Open the platform ↗</a></Fact>
          <Fact name="Kept in">{c.stores.map(s => STORE_LABEL[s]).join(', ')}{stored[c.id]?.stored && <div style={dim}>EventPilot uses the key that was pasted here.</div>}</Fact>
          {c.vars.length > 0 && <Fact name="Technical name"><span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{c.vars.map(v => <Code key={v}>{v}</Code>)}</span></Fact>}
        </Card>
      </div>
    </div>)
}
