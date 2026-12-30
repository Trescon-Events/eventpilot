'use client'

import { use, useCallback, useEffect, useMemo, useState } from 'react'
import PageHeader from '@/app/components/PageHeader'
import { Badge, Button, Input, Select, Textarea, Toast, type BadgeColor } from '@/app/components/ui'
import { useBreadcrumbLabel } from '@/app/lib/nav/breadcrumb-labels'
import { BOOTH_LABEL, BOOTH_TYPES, parseBoothLines, type BoothStatus, type BoothType } from '@/app/lib/booths/spec'

/* Operations > Booth Artwork: one private upload link per exhibitor booth, the files they sent, and who is still missing something.
   Nothing is emailed to exhibitors from here: the team copies the link into their own email. */

type FileInfo = { id: string; slot: string; label: string; name: string; size: number }
type Booth = {
  id: string; company_name: string; booth_type: BoothType; booth_number: string | null; is_corner: boolean; status: BoothStatus; link: string | null; link_off: boolean
  first_name: string | null; last_name: string | null; email: string | null; mobile: string | null; submitted_at: string | null; team_note: string | null; missing: string[]; files: FileInfo[]
}
type Settings = { deadline: string | null; guide_1x2_url: string | null; guide_2x2_url: string | null; guide_3x3_url: string | null; floor_plan_url: string | null }
type Data = { event_name: string; can_manage: boolean; settings: Settings | null; booths: Booth[] }

const STATUS: Record<BoothStatus, { label: string; color: BadgeColor }> = {
  waiting: { label: 'Waiting for exhibitor', color: 'grey' }, submitted: { label: 'Needs your check', color: 'amber' },
  changes: { label: 'Changes requested', color: 'purple' }, approved: { label: 'Approved', color: 'teal' },
}
const ORDER: BoothStatus[] = ['submitted', 'changes', 'waiting', 'approved']
const card = { padding: '16px 18px', border: '1px solid var(--border)', borderRadius: '10px', background: 'var(--card)' } as const
const small = { fontSize: '13px', color: 'var(--ink3)', lineHeight: 1.5 } as const
const row = { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } as const
const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const EMPTY: Settings = { deadline: null, guide_1x2_url: null, guide_2x2_url: null, guide_3x3_url: null, floor_plan_url: null }

export default function BoothArtworkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: eventId } = use(params)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<'add' | 'settings' | null>(null)
  const [lines, setLines] = useState('')
  const [settings, setSettings] = useState<Settings>(EMPTY)
  const [filter, setFilter] = useState<BoothStatus | 'all'>('all')
  const [open, setOpen] = useState<{ id: string; mode: 'files' | 'edit' | 'changes' | 'delete' | 'new_link' } | null>(null)
  const [note, setNote] = useState('')
  const [edit, setEdit] = useState<{ company_name: string; booth_type: BoothType; booth_number: string; is_corner: boolean } | null>(null)
  useBreadcrumbLabel(eventId, data?.event_name ?? null)

  const load = useCallback(async () => {
    const res = await fetch(`/api/events/operations/booths?event_id=${encodeURIComponent(eventId)}`).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (!res?.ok || !body) { setError(body?.error ?? 'Could not load the booths.'); return }
    setError(null); setData(body)
  }, [eventId])
  useEffect(() => { void (async () => { await load() })() }, [load])

  async function act(body: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true)
    const res = await fetch('/api/events/operations/booths', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...body }) }).catch(() => null)
    const out = await res?.json().catch(() => null)
    setBusy(false)
    if (!res?.ok) { setToast({ message: out?.error ?? 'Could not save. Please try again.', type: 'error' }); return false }
    setToast({ message: done, type: 'success' }); await load(); return true
  }
  async function copy(text: string, done: string) {
    try { await navigator.clipboard.writeText(text); setToast({ message: done, type: 'success' }) }
    catch { setToast({ message: 'Your browser blocked copying. Please try again.', type: 'error' }) }
  }
  async function download(f: FileInfo): Promise<boolean> {
    const res = await fetch(`/api/events/operations/booths?event_id=${encodeURIComponent(eventId)}&download=${f.id}`).catch(() => null)
    const out = await res?.json().catch(() => null)
    if (!res?.ok) { setToast({ message: out?.error ?? 'Could not download the file.', type: 'error' }); return false }
    const a = document.createElement('a'); a.href = out.url; a.rel = 'noopener noreferrer'; document.body.appendChild(a); a.click(); a.remove()
    return true
  }
  async function downloadAll(files: FileInfo[]) {
    setBusy(true)
    for (const f of files) { if (!(await download(f))) break; await new Promise(r => setTimeout(r, 1200)) } // browsers drop downloads started at the same instant
    setBusy(false)
  }

  const parsed = useMemo(() => parseBoothLines(lines), [lines])
  const booths = data?.booths ?? []
  const shown = booths.filter(b => filter === 'all' || b.status === filter).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
  const count = (s: BoothStatus) => booths.filter(b => b.status === s).length
  const manage = !!data?.can_manage
  const toggle = (id: string, mode: NonNullable<typeof open>['mode']) => setOpen(o => (o?.id === id && o.mode === mode ? null : { id, mode }))
  const waitingLinks = booths.filter(b => (b.status === 'waiting' || b.status === 'changes') && b.link && !b.link_off)

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)' }}>
      <PageHeader eyebrow="Operations" title="Booth Artwork" backHref={`/admin/events/${eventId}/operations`} backLabel="Operations"
        description="Give each exhibitor a private link to upload their booth artwork, check what arrives, and see who still has to send theirs." />
      <div style={{ padding: '24px 32px', maxWidth: '1000px', display: 'grid', gap: '16px' }}>
        {error && <div role="alert" style={{ color: 'var(--red)', fontSize: '14px' }}>{error}</div>}
        {!data && !error && <div style={small}>Loading…</div>}

        {data && manage && <div style={row}>
          <Button onClick={() => setPanel(p => (p === 'add' ? null : 'add'))}>Add exhibitors</Button>
          <Button variant="ghost" onClick={() => { setSettings({ ...EMPTY, ...data.settings }); setPanel(p => (p === 'settings' ? null : 'settings')) }}>Deadline and guidelines</Button>
          {waitingLinks.length > 0 && <Button variant="ghost" onClick={() => void copy(waitingLinks.map(b => `${b.company_name}\t${b.link}`).join('\n'), `Copied ${waitingLinks.length} link${waitingLinks.length === 1 ? '' : 's'}. Paste into Excel or your email.`)}>Copy all open links</Button>}
        </div>}

        {panel === 'add' && <div style={card}>
          <label style={{ fontSize: '14px', fontWeight: 700 }} htmlFor="booth-lines">One exhibitor per line: company, booth type, booth number, corner</label>
          <p style={small}>Booth type is 1x2 (Startup Pod), 2x2 or 3x3. Booth number and the word corner are optional. You can paste straight from Excel.</p>
          <Textarea id="booth-lines" rows={6} style={{ width: '100%' }} value={lines} onChange={e => setLines(e.target.value)} placeholder={'Acme Bank, 2x2, A-10, corner\nPayCo, 1x2, P-04'} />
          {parsed.errors.map(e => <div key={e} style={{ ...small, color: 'var(--red)' }}>{e}</div>)}
          <div style={{ ...row, marginTop: '10px' }}>
            <Button disabled={busy || !parsed.booths.length || parsed.errors.length > 0} onClick={() => void act({ action: 'add', booths: parsed.booths }, 'Added. Copy each link into your email to the exhibitor.').then(ok => { if (ok) { setLines(''); setPanel(null) } })}>
              Add {parsed.booths.length || ''} exhibitor{parsed.booths.length === 1 ? '' : 's'}</Button>
            <Button variant="ghost" onClick={() => setPanel(null)}>Cancel</Button>
          </div>
        </div>}

        {panel === 'settings' && <div style={{ ...card, display: 'grid', gap: '12px' }}>
          <p style={{ ...small, margin: 0 }}>Exhibitors see the deadline, the guidelines for their own booth type, and the floor plan. Leave a box empty to hide it.</p>
          <label style={small}>Artwork deadline<Input type="date" value={settings.deadline ?? ''} onChange={e => setSettings(s => ({ ...s, deadline: e.target.value || null }))} /></label>
          {([['guide_1x2_url', 'Startup Pod 1x2 guidelines link'], ['guide_2x2_url', 'Booth 2x2 guidelines link'], ['guide_3x3_url', 'Booth 3x3 guidelines link'], ['floor_plan_url', 'Floor plan link']] as const).map(([k, label]) =>
            <label key={k} style={small}>{label}<Input type="url" placeholder="https://" style={{ width: '100%' }} value={settings[k] ?? ''} onChange={e => setSettings(s => ({ ...s, [k]: e.target.value || null }))} /></label>)}
          <div style={row}>
            <Button disabled={busy} onClick={() => void act({ action: 'settings', deadline: settings.deadline, guide_1x2_url: settings.guide_1x2_url, guide_2x2_url: settings.guide_2x2_url, guide_3x3_url: settings.guide_3x3_url, floor_plan_url: settings.floor_plan_url }, 'Saved.').then(ok => { if (ok) setPanel(null) })}>Save</Button>
            <Button variant="ghost" onClick={() => setPanel(null)}>Cancel</Button>
          </div>
        </div>}

        {data && booths.length > 0 && <label style={{ ...small, ...row }}>Show
          <Select value={filter} onChange={e => setFilter(e.target.value as BoothStatus | 'all')}>
            <option value="all">All booths ({booths.length})</option>
            {ORDER.map(s => <option key={s} value={s}>{STATUS[s].label} ({count(s)})</option>)}
          </Select></label>}
        {data && booths.length === 0 && <div style={{ ...small, fontSize: '14px', padding: '32px 0' }}>{manage ? 'No exhibitors yet. Add them to get an upload link for each one.' : 'No exhibitors have been added yet.'}</div>}

        {shown.map(b => {
          const mode = open?.id === b.id ? open.mode : null
          return <div key={b.id} style={{ ...card, borderColor: b.status === 'submitted' ? 'var(--amber)' : 'var(--border)' }}>
            <div style={{ ...row, justifyContent: 'space-between' }}>
              <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                <div style={{ fontSize: '15px', fontWeight: 800, overflowWrap: 'anywhere' }}>{b.company_name}</div>
                <div style={small}>{BOOTH_LABEL[b.booth_type]}{b.booth_number ? ` · ${b.booth_number}` : ''}{b.is_corner ? ' · corner' : ''}{b.submitted_at ? ` · sent ${new Date(b.submitted_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dubai' })}` : ''}</div>
              </div>
              {b.link_off && <Badge color="red">Link off</Badge>}
              <Badge color={STATUS[b.status].color}>{STATUS[b.status].label}</Badge>
            </div>
            {b.missing.length > 0 && <div style={{ ...small, marginTop: '6px' }}>{b.files.length ? `Still missing: ${b.missing.join(', ')}` : 'Nothing uploaded yet.'}</div>}
            <div style={{ ...row, marginTop: '12px' }}>
              {b.files.length > 0 && <Button variant="ghost" onClick={() => toggle(b.id, 'files')}>{mode === 'files' ? 'Hide files' : `Files (${b.files.length})`}</Button>}
              {manage && b.link && !b.link_off && b.status !== 'approved' && <Button variant="ghost" onClick={() => void copy(b.link!, `Link for ${b.company_name} copied.`)}>Copy link</Button>}
              {manage && b.status === 'submitted' && <Button disabled={busy} onClick={() => void act({ action: 'approve', id: b.id }, 'Approved.')}>Approve</Button>}
              {manage && (b.status === 'submitted' || b.status === 'approved') && <Button variant="amber" onClick={() => { setNote(''); toggle(b.id, 'changes') }}>Ask for changes</Button>}
              {manage && <Button variant="ghost" onClick={() => { setEdit({ company_name: b.company_name, booth_type: b.booth_type, booth_number: b.booth_number ?? '', is_corner: b.is_corner }); toggle(b.id, 'edit') }}>Edit</Button>}
            </div>

            {mode === 'files' && <div style={{ marginTop: '12px', display: 'grid', gap: '6px' }}>
              {b.email && <div style={small}>Contact: {b.first_name} {b.last_name}, {b.email}, {b.mobile}</div>}
              {b.files.map(f => <div key={f.id} style={{ ...row, justifyContent: 'space-between', borderTop: '1px solid var(--border-light)', paddingTop: '6px' }}>
                <div style={{ minWidth: 0, flex: '1 1 260px' }}><div style={{ fontSize: '14px', fontWeight: 700 }}>{f.label}</div><div style={{ ...small, overflowWrap: 'anywhere' }}>{f.name} ({fmtSize(f.size)})</div></div>
                <Button variant="ghost" onClick={() => void download(f)}>Download</Button>
              </div>)}
              <div><Button disabled={busy} onClick={() => void downloadAll(b.files)}>{busy ? 'Working…' : 'Download all'}</Button></div>
            </div>}

            {mode === 'changes' && <div style={{ marginTop: '12px', display: 'grid', gap: '8px' }}>
              <label style={small}>What needs to change? The exhibitor sees this on their page.<Textarea rows={3} style={{ width: '100%' }} value={note} onChange={e => setNote(e.target.value)} /></label>
              <p style={{ ...small, margin: 0 }}>No email is sent. After saving, copy the link and send it to the exhibitor yourself.</p>
              <div style={row}><Button variant="amber" disabled={busy || !note.trim()} onClick={() => void act({ action: 'changes', id: b.id, note }, 'Uploads are open again for this exhibitor. Send them their link.').then(ok => { if (ok) setOpen(null) })}>Save and reopen uploads</Button><Button variant="ghost" onClick={() => setOpen(null)}>Cancel</Button></div>
            </div>}

            {mode === 'edit' && edit && <div style={{ marginTop: '12px', display: 'grid', gap: '10px' }}>
              <div style={row}>
                <label style={small}>Company<Input value={edit.company_name} onChange={e => setEdit({ ...edit, company_name: e.target.value })} /></label>
                <label style={small}>Booth type<Select value={edit.booth_type} onChange={e => setEdit({ ...edit, booth_type: e.target.value as BoothType, is_corner: e.target.value !== '1x2' && edit.is_corner })}>{BOOTH_TYPES.map(t => <option key={t} value={t}>{BOOTH_LABEL[t]}</option>)}</Select></label>
                <label style={small}>Booth number<Input value={edit.booth_number} onChange={e => setEdit({ ...edit, booth_number: e.target.value })} /></label>
                {edit.booth_type !== '1x2' && <label style={{ ...small, ...row }}><input type="checkbox" checked={edit.is_corner} onChange={e => setEdit({ ...edit, is_corner: e.target.checked })} />Corner booth</label>}
              </div>
              <div style={row}>
                <Button disabled={busy || !edit.company_name.trim()} onClick={() => void act({ action: 'update', id: b.id, ...edit }, 'Saved.').then(ok => { if (ok) setOpen(null) })}>Save</Button>
                <Button variant="ghost" onClick={() => setOpen({ id: b.id, mode: 'new_link' })}>Replace link</Button>
                {!b.link_off && <Button variant="ghost" disabled={busy} onClick={() => void act({ action: 'link_off', id: b.id }, 'The link no longer works. Use Replace link to give them a new one.')}>Turn link off</Button>}
                <Button variant="red" onClick={() => setOpen({ id: b.id, mode: 'delete' })}>Delete</Button>
              </div>
            </div>}

            {mode === 'new_link' && <div style={{ ...row, marginTop: '12px' }}><span style={small}>The old link stops working at once. Uploaded files are kept.</span>
              <Button disabled={busy} onClick={() => void act({ action: 'new_link', id: b.id }, 'New link ready. Copy it and send it to the exhibitor.').then(ok => { if (ok) setOpen(null) })}>Replace link</Button><Button variant="ghost" onClick={() => setOpen(null)}>Cancel</Button></div>}
            {mode === 'delete' && <div style={{ ...row, marginTop: '12px' }}><span style={small}>Delete {b.company_name} and its {b.files.length} file{b.files.length === 1 ? '' : 's'}? This cannot be undone.</span>
              <Button variant="red" disabled={busy} onClick={() => void act({ action: 'delete', id: b.id }, 'Deleted.').then(ok => { if (ok) setOpen(null) })}>Delete for good</Button><Button variant="ghost" onClick={() => setOpen(null)}>Cancel</Button></div>}
          </div>
        })}
      </div>
      <Toast message={toast?.message ?? null} type={toast?.type} onClose={() => setToast(null)} />
    </div>
  )
}
