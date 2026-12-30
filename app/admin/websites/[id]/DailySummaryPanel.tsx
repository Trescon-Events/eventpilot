'use client'
import { indiaTime } from '@/app/lib/website-admin/daily-summary-time'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'

/* Daily summary tab: the email with HubSpot contact figures and Google Analytics visit figures (moved here from the old Cloudflare Worker). Draft wording and figures until Madhu approves.
   Anyone with Website Admin access can edit and preview; switching it ON needs an approver. */

const FIGURES: [string, string][] = [
  ['newContacts', 'New contacts'], ['forms', 'Contacts who submitted a form'], ['visitors', 'Known contacts who visited the site'], ['totals', 'Contacts in HubSpot (total)'],
  ['industry', 'New contacts by industry'], ['country', 'New contacts by country'], ['seniority', 'New contacts by seniority'],
  ['visits', 'Website visits and people'], ['leads', 'Form leads on the website'], ['sources', 'Where visitors came from'], ['pages', 'Most viewed pages'], ['countries', 'Visitors by country'],
]
type Settings = { enabled: boolean; recipients: string[]; send_time_dubai: string; subject_prefix: string; figures: Record<string, boolean> }
type Ver = { id: string; status: string; note: string | null; created_at: string; restored_from: string | null }
type Info = { configured: boolean; updatedAt: string | null; updatedByName: string | null }
type Site = { brand: string; short: string; visitors: boolean; series?: string | null } | null
type Run = { day: string; at: string; info: { ok?: boolean; error?: string; problems?: string[] } } | null
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' }

export default function DailySummaryPanel({ eventId }: { eventId: string }) {
  const [live, setLive] = useState<Settings | null>(null)
  const [draft, setDraft] = useState<Settings | null>(null)
  const [recipientsText, setRecipientsText] = useState('')
  const [saved, setSaved] = useState(false)
  const [canApprove, setCanApprove] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [key, setKey] = useState<Info | null>(null)
  const [keyText, setKeyText] = useState('')
  const [site, setSite] = useState<Site>(null)
  const [lastRun, setLastRun] = useState<Run>(null)
  const [versions, setVersions] = useState<Ver[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ subject: string; html: string; problems: string[] } | null>(null)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/daily-summary?event_id=${eventId}`).then(r => r.json()).then(d => {
      if (!alive || d.error) return
      setLive(d.settings); setDraft(JSON.parse(JSON.stringify(d.settings))); setRecipientsText((d.settings.recipients as string[]).join('\n'))
      setSaved(d.saved); setSite(d.site); setCanApprove(d.canApprove); setIsAdmin(d.isAdmin); setKey(d.key); setLastRun(d.lastRun); setVersions(d.versions ?? [])
    }).catch(() => {})
    return () => { alive = false }
  }, [eventId, reload])

  const current: Settings | null = useMemo(() => draft ? { ...draft, recipients: recipientsText.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean) } : null, [draft, recipientsText])
  const dirty = useMemo(() => !!live && !!current && JSON.stringify(live) !== JSON.stringify({ ...current, recipients: [...new Set(current.recipients.map(e => e.toLowerCase()))] }), [live, current])

  async function post(payload: object) {
    setBusy(true)
    const r = await fetch('/api/events/website-admin/daily-summary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...payload }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    return { ok: r.ok, d, msg: r.ok ? (d.message ?? 'Done.') : (d.error ?? 'Something went wrong.') }
  }
  const act = async (payload: object, after?: () => void) => { const x = await post(payload); setToast({ text: x.msg, type: x.ok ? 'success' : 'error' }); if (x.ok) { after?.(); refresh() } }

  if (!draft || !current || !live) return <Card padded>Loading…</Card>
  if (site?.series) return <Card padded><div style={{ fontWeight: 700 }}>Daily summary email</div><div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>{site.brand} has its own section in the {site.series} daily email, which covers the whole series. Its recipients and send time are set on the {site.series} series website.</div></Card>
  const lbl: React.CSSProperties = { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px' }
  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 700 }}>Daily summary email</div>
          <Badge color={live.enabled ? 'teal' : 'grey'}>{live.enabled ? 'on' : saved ? 'off' : 'not set up'}</Badge>
          <Badge color="amber">draft wording</Badge>
        </div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          One email a day with the contact figures from HubSpot (only contacts clearly tagged {site?.brand ?? 'with this event'}; the HubSpot account is shared with other brands) and yesterday&apos;s website figures from Google Analytics. Use <b>Preview</b> to see today&apos;s real email and <b>Send a test to me</b> to receive it yourself. Nothing is sent to anyone else until an approver switches it on.
          {lastRun && <div style={{ marginTop: '6px' }}>Last run: {lastRun.info?.ok === false ? <Badge color="red">failed</Badge> : <Badge color="teal">sent</Badge>} {when(lastRun.at)}{lastRun.info?.error ? ` · ${lastRun.info.error}` : ''}{lastRun.info?.problems?.length ? ` · left out: ${lastRun.info.problems.length} part(s)` : ''}</div>}
        </div>
      </Card>

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '4px' }}>HubSpot read-only key</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '8px' }}>
          {key?.configured ? <><Badge color="teal">saved</Badge> {key.updatedAt ? `Saved ${when(key.updatedAt)}${key.updatedByName ? ` by ${key.updatedByName}` : ''}. ` : ''}It is stored encrypted and never shown again.</> : <><Badge color="amber">missing</Badge> Without it the contact figures are left out of the email.</>}
        </div>
        {isAdmin
          ? <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <input type="password" autoComplete="off" style={{ ...inp, flex: 1, minWidth: '240px' }} placeholder={key?.configured ? 'Paste a new key to replace it' : 'Paste the HubSpot service key (read-only)'} value={keyText} onChange={e => setKeyText(e.target.value)} />
              <Button variant="ghost" disabled={busy || keyText.trim().length < 10} onClick={() => act({ action: 'set_key', value: keyText }, () => setKeyText(''))}>Save key</Button>
            </div>
          : <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>Only an administrator can save or replace the key.</div>}
      </Card>

      <Card padded>
        <label style={{ ...lbl, fontWeight: 600, fontSize: '14px' }}>
          <input type="checkbox" checked={draft.enabled} disabled={!canApprove} onChange={e => setDraft({ ...draft, enabled: e.target.checked })} /> Send the daily email
          {!canApprove && <span style={{ fontWeight: 400, color: 'var(--ink3)' }}>(an approver switches this on)</span>}
        </label>
        <div style={{ display: 'grid', gap: '10px', marginTop: '10px' }}>
          <div><div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '4px' }}>Who receives it (one email address per line)</div>
            <textarea style={{ ...inp, width: '100%', minHeight: '70px' }} value={recipientsText} onChange={e => setRecipientsText(e.target.value)} placeholder="name@example.com" /></div>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={lbl}>Send at <input type="time" style={inp} value={draft.send_time_dubai} onChange={e => setDraft({ ...draft, send_time_dubai: e.target.value })} /> Dubai time{/^\d\d:\d\d$/.test(draft.send_time_dubai) ? ` (${indiaTime(draft.send_time_dubai)} India)` : ''}</label>
            <label style={lbl}>Subject starts with <input style={{ ...inp, width: '220px' }} value={draft.subject_prefix} maxLength={60} onChange={e => setDraft({ ...draft, subject_prefix: e.target.value })} /></label>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>Figures to include</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '6px' }}>
            {FIGURES.filter(([k]) => k !== 'visitors' || site?.visitors).map(([k, label]) => <label key={k} style={lbl}><input type="checkbox" checked={!!draft.figures[k]} onChange={e => setDraft({ ...draft, figures: { ...draft.figures, [k]: e.target.checked } })} /> {label}</label>)}
          </div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input style={{ ...inp, flex: 1, minWidth: '200px' }} placeholder="What did you change? (optional note)" value={note} onChange={e => setNote(e.target.value)} />
            <Button variant="ghost" disabled={busy} onClick={async () => { const x = await post({ action: 'preview', settings: current }); if (x.ok) setPreview(x.d); else setToast({ text: x.msg, type: 'error' }) }}>{busy ? 'Working…' : 'Preview'}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => act({ action: 'test', settings: current })}>Send a test to me</Button>
            <Button variant="teal" disabled={busy || !dirty} onClick={() => act({ action: 'save', settings: current, note }, () => setNote(''))}>Save</Button>
            {dirty && <Button variant="ghost" onClick={() => { setDraft(JSON.parse(JSON.stringify(live))); setRecipientsText(live.recipients.join('\n')) }}>Discard edits</Button>}
          </div>
        </div>
      </Card>

      {preview && (
        <Card padded>
          <div style={{ fontWeight: 700 }}>Preview: {preview.subject}</div>
          {preview.problems.length > 0 && <div style={{ fontSize: '12px', color: 'var(--ink3)', margin: '4px 0' }}>{preview.problems.join(' ')}</div>}
          <iframe title="Email preview" sandbox="" srcDoc={preview.html} style={{ width: '100%', height: '560px', border: '1px solid var(--line, #2a3a44)', borderRadius: '8px', background: 'white', marginTop: '8px' }} />
        </Card>)}

      <Card padded>
        <div style={{ fontWeight: 700, marginBottom: '8px' }}>Earlier versions</div>
        {versions.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Nothing saved yet.</div> : versions.map((v, i) => (
          <div key={v.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0', flexWrap: 'wrap' }}>
            <Badge color={v.status === 'published' ? 'teal' : 'grey'}>{v.status === 'published' ? 'current' : v.status}</Badge>
            <span>{when(v.created_at)}{v.note ? ` · ${v.note}` : ''}{v.restored_from ? ' · restore' : ''}</span>
            {i > 0 && v.status !== 'published' && <Button variant="ghost" disabled={busy} onClick={() => act({ action: 'restore', version_id: v.id })}>Restore this version</Button>}
          </div>))}
      </Card>
    </div>
  )
}
