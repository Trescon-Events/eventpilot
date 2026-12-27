'use client'
import { useEffect, useState } from 'react'
import { Badge, Button, Card, SearchableSelect } from '@/app/components/ui'

type Staff = { id: string; name: string; email: string }
type Section = { key: string; label: string; owner_staff_id: string | null; backup_staff_id: string | null; effective_owner: { id: string; name: string } | null }
type Playbook = { kind: string; label: string; autoLevel: number; enabled: boolean }
type Tok = { configured: boolean; updatedAt: string | null; updatedByName: string | null }
type Data = { managedDomains: { domain: string; note: string | null }[]; cloudflare: { trescon: Tok; difc: Tok }; github: { trescon: Tok; difc: Tok }; sections: Section[]; admins: string[]; staff: Staff[]; playbooks: Playbook[]; mailboxes: { mailbox: string; last_scan_at: string | null; last_error: string | null; kind_of_mailbox: string | null }[] }
type Test = { kind: string; readable: boolean; detail: string; next_step: string | null }

async function put(body: unknown) { const r = await fetch('/api/signals/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.ok ? null : ((await r.json().catch(() => ({}))).error ?? 'Failed') as string }

export default function SettingsPanel() {
  const [tok, setTok] = useState<{ trescon: string; difc: string }>({ trescon: '', difc: '' }); const [gtok, setGtok] = useState<{ trescon: string; difc: string }>({ trescon: '', difc: '' }); const [dom, setDom] = useState(''); const [box, setBox] = useState(''); const [changing, setChanging] = useState(false)
  const [d, setD] = useState<Data | null>(null); const [msg, setMsg] = useState(''); const [test, setTest] = useState<Test | null>(null); const [busy, setBusy] = useState(false)
  const load = () => fetch('/api/signals/settings').then(r => r.json()).then(setD)
  useEffect(() => { load() }, [])
  if (!d) return <Card padded>Loading…</Card>
  const people = d.staff.map(p => ({ id: p.id, label: p.name, sublabel: p.email }))
  const nameOf = (id: string) => d.staff.find(p => p.id === id)?.name ?? 'Unknown'
  const save = async (body: unknown) => { const e = await put(body); setMsg(e ?? 'Saved.'); load() }
  const call = async (action: 'test' | 'scan', mailbox?: string) => { setBusy(true); setTest(null); const r = await fetch('/api/signals/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, mailbox }) }); const j = await r.json().catch(() => ({})); setBusy(false); if (action === 'test') { setTest(j); if (mailbox && j.readable) { await save({ mailbox }); setChanging(false); setBox('') } } else setMsg(`Scan finished: ${JSON.stringify(j.runs?.[0] ?? j)}`); load() }
  const cfSave = async (acct: 'trescon' | 'difc', value?: string) => { setBusy(true); const r = await fetch('/api/signals/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cfAccount: acct, cfValue: value }) }); const j = await r.json().catch(() => ({})); setBusy(false); setMsg(j.verify ? `${acct === 'trescon' ? 'Trescon' : 'DIFC'}: ${j.verify.ok ? 'OK. ' : 'Problem. '}${j.verify.detail}${j.verify.zones?.length ? ' Domains: ' + j.verify.zones.join(', ') : ''}` : j.error ?? 'Failed'); if (value) setTok(t => ({ ...t, [acct]: '' })); load() }
  const ghSave = async (acct: 'trescon' | 'difc', value?: string) => { setBusy(true); const r = await fetch('/api/signals/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ghAccount: acct, ghValue: value }) }); const j = await r.json().catch(() => ({})); setBusy(false); setMsg(j.verify ? `${acct === 'trescon' ? 'Trescon' : 'DIFC'} GitHub: ${j.verify.ok ? 'OK. ' : 'Problem. '}${j.verify.detail}` : j.error ?? 'Failed'); if (value) setGtok(t => ({ ...t, [acct]: '' })); load() }
  const ghCard = (acct: 'trescon' | 'difc', name: string) => { const t = d.github[acct]; return (
    <div key={acct} style={{ fontSize: 13, display: 'grid', gap: 6 }}>
      <div><b>{name}</b> {t.configured ? <Badge color="teal">Saved{t.updatedAt ? ` ${new Date(t.updatedAt).toLocaleDateString()}` : ''}{t.updatedByName ? ` by ${t.updatedByName}` : ''}</Badge> : <Badge color="amber">Not saved</Badge>}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><input type="password" autoComplete="off" placeholder={t.configured ? 'Paste a new token to replace it' : 'Paste the token here'} value={gtok[acct]} onChange={e => setGtok(x => ({ ...x, [acct]: e.target.value }))} style={{ flex: 1, minWidth: 260, padding: 6 }} /><Button variant="teal" disabled={busy || !gtok[acct].trim()} onClick={() => ghSave(acct, gtok[acct])}>Save and check</Button>{t.configured && <Button variant="ghost" disabled={busy} onClick={() => ghSave(acct)}>Check saved token</Button>}</div>
    </div>) }
  const tokCard = (acct: 'trescon' | 'difc', name: string) => { const t = d.cloudflare[acct]; return (
    <div key={acct} style={{ fontSize: 13, display: 'grid', gap: 6 }}>
      <div><b>{name}</b> {t.configured ? <Badge color="teal">Saved{t.updatedAt ? ` ${new Date(t.updatedAt).toLocaleDateString()}` : ''}{t.updatedByName ? ` by ${t.updatedByName}` : ''}</Badge> : <Badge color="amber">Not saved</Badge>}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><input type="password" autoComplete="off" placeholder={t.configured ? 'Paste a new token to replace it' : 'Paste the token here'} value={tok[acct]} onChange={e => setTok(x => ({ ...x, [acct]: e.target.value }))} style={{ flex: 1, minWidth: 260, padding: 6 }} /><Button variant="teal" disabled={busy || !tok[acct].trim()} onClick={() => cfSave(acct, tok[acct])}>Save and check</Button>{t.configured && <Button variant="ghost" disabled={busy} onClick={() => cfSave(acct)}>Check saved token</Button>}</div>
    </div>) }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {msg && <Card padded>{msg}</Card>}
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Action access (Cloudflare)</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Lets Signals add a www to main-address redirect by itself when a Google notice calls for it. Create one token per Cloudflare account with only <b>Zone: Read</b> and <b>Single Redirects: Edit</b> (no DNS), and paste it here. It is stored encrypted and never shown again. Every change is logged and can be undone from the log.</p>
        <div style={{ display: 'grid', gap: 14 }}>{tokCard('trescon', 'Trescon account')}{tokCard('difc', 'DIFC IH Events account')}</div>
      </Card>
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Action access (GitHub)</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Lets Signals fix a missing or wrong canonical tag by itself, through a pull request that it merges once the repo&apos;s checks pass, verifies on the live site, and reverts if it is not right. Create one fine-grained token per GitHub organisation with <b>Contents: Read and write</b> and <b>Pull requests: Read and write</b> only, on all repositories of that organisation. It only ever edits the repo and page file set for a managed domain. Stored encrypted and never shown again.</p>
        <div style={{ display: 'grid', gap: 14 }}>{ghCard('trescon', 'Trescon-Events organisation')}{ghCard('difc', 'DIFC-Innovation-Hub-Events organisation')}</div>
      </Card>
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Domains Signals may act on</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Re-checks and automatic changes only ever touch these domains (and sites in the Site Registry), never a domain named in an email.</p>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>{d.managedDomains.map(m => <Badge key={m.domain} color="grey">{m.domain} <a href="#" onClick={e => { e.preventDefault(); save({ removeDomain: m.domain }) }} aria-label={`Remove ${m.domain}`}>×</a></Badge>)}</div>
        <div style={{ display: 'flex', gap: 8 }}><input placeholder="example.com" value={dom} onChange={e => setDom(e.target.value)} style={{ padding: 6 }} /><Button variant="ghost" disabled={!dom.trim()} onClick={async () => { await save({ addDomain: dom }); setDom('') }}>Add domain</Button></div>
      </Card>
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Mailbox</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>The shared mailbox Signals reads vendor notices from. Checked automatically every 3 hours.</p>
        {d.mailboxes[0] && !changing ? (
          <div style={{ fontSize: 14 }}>
            <Badge color={d.mailboxes[0].last_error ? 'red' : 'teal'}>{d.mailboxes[0].last_error ? 'Problem' : 'Connected'}</Badge> <b>{d.mailboxes[0].mailbox}</b>
            {d.mailboxes[0].last_scan_at ? <span style={{ color: 'var(--ink3)' }}> · last checked {new Date(d.mailboxes[0].last_scan_at).toLocaleString()}</span> : null}
            {d.mailboxes[0].last_error ? <div style={{ fontSize: 13, marginTop: 6 }}>{d.mailboxes[0].last_error}</div> : null}
            <div style={{ marginTop: 6 }}><a href="#" onClick={e => { e.preventDefault(); setChanging(true); setTest(null) }}>Change mailbox</a></div>
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input placeholder="signals@tresconglobal.com" value={box} onChange={e => setBox(e.target.value)} style={{ padding: 6, minWidth: 260 }} />
              <Button variant="teal" disabled={busy || !box.trim()} onClick={async () => { const m = box.trim().toLowerCase(); await call('test', m); }}>Save and test</Button>
              {d.mailboxes[0] && <Button variant="ghost" onClick={() => { setChanging(false); setTest(null) }}>Cancel</Button>}
            </div>
            {test && !test.readable && <div style={{ marginTop: 10, fontSize: 13 }}><Badge color="amber">Not saved</Badge> {test.detail}{test.next_step && <div><b>Next step:</b> {test.next_step}</div>}</div>}
          </div>
        )}
      </Card>
      <Card padded style={{ overflow: 'visible', paddingBottom: 190 }}>
        <h3 style={{ margin: '0 0 6px' }}>Section owners</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Each section has one accountable owner. Alerts go by email to that person only. The backup is reminded after 3 days; the Super Admin after 6. Until you choose someone, alerts go to the person shown in grey.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          {d.sections.map(s => (
            <div key={s.key} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 1fr', gap: 10, alignItems: 'center', fontSize: 13 }}>
              <b>{s.label}</b>
              <label>Owner <SearchableSelect compact options={people} value={s.owner_staff_id ?? ''} emptyOptionLabel="— none —" placeholder="Search a person…" onChange={id => save({ section: s.key, ownerId: id || null, backupId: s.backup_staff_id })} />{!s.owner_staff_id && s.effective_owner && <span style={{ color: 'var(--ink3)' }}> now: {s.effective_owner.name}</span>}</label>
              <label>Backup <SearchableSelect compact options={people} value={s.backup_staff_id ?? ''} emptyOptionLabel="— none —" placeholder="Search a person…" onChange={id => save({ section: s.key, ownerId: s.owner_staff_id, backupId: id || null })} /></label>
            </div>))}
        </div>
      </Card>
      <Card padded style={{ overflow: 'visible', paddingBottom: 190 }}>
        <h3 style={{ margin: '0 0 6px' }}>Module admins</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Admins see every section and change these settings. Search for a person to add them; click the x on a name to remove them.</p>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {d.admins.length === 0 && <span style={{ fontSize: 13, color: 'var(--ink3)' }}>No extra admins yet.</span>}
          {d.admins.map(id => <Badge key={id} color="teal">{nameOf(id)} <a href="#" aria-label={`Remove ${nameOf(id)}`} onClick={e => { e.preventDefault(); save({ admins: d.admins.filter(x => x !== id) }) }}>×</a></Badge>)}
        </div>
        <div style={{ maxWidth: 420 }}><SearchableSelect options={people.filter(p => !d.admins.includes(p.id))} value="" placeholder="Search a person to add…" onChange={id => { if (id) save({ admins: [...d.admins, id] }) }} /></div>
        <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>Platform admins are always admins. People who only need to see the module can be given access in Settings, Access.</div>
      </Card>
      <Card padded>
        <h3 style={{ margin: '0 0 6px' }}>Automatic playbooks</h3>
        <p style={{ fontSize: 13, margin: '0 0 10px' }}>Switch a playbook off and its notices go to a person instead. Billing, security, permissions, legal terms, wording and DNS are never automatic.</p>
        {d.playbooks.map(p => <label key={p.kind} style={{ display: 'flex', gap: 8, fontSize: 13, padding: '3px 0' }}><input type="checkbox" checked={p.enabled} onChange={e => save({ playbook: p.kind, enabled: e.target.checked })} />{p.label}</label>)}
      </Card>
    </div>
  )
}
