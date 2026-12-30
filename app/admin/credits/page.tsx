'use client'
import { useCallback, useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Badge, Button, Card, Toast, type BadgeColor } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, field, small } from '@/app/components/smart-data/kit'
import { show } from '@/app/lib/credits/forecast'
import type { View } from '@/app/lib/credits/service'

type Data = { tools: View[]; staff: { id: string; name: string }[]; admin: boolean }
const LEVEL: Record<View['level'], { label: string; color: BadgeColor; rank: number }> = {
  urgent: { label: 'Almost out', color: 'red', rank: 0 }, low: { label: 'Low', color: 'amber', rank: 1 }, unknown: { label: 'No figure yet', color: 'grey', rank: 2 }, ok: { label: 'Fine', color: 'teal', rank: 3 },
}
const date = (d: string) => new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: d.length === 10 ? 'UTC' : 'Asia/Kolkata' })
const when = (d: string) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

/** One line of readings. The table under it says the same in words, so nothing depends on the drawing. */
function Trend({ t }: { t: View }) {
  if (t.trend.length < 2) return <span style={small}>The trend appears after two days of readings.</span>
  const top = Math.max(...t.trend.map(p => p.amount), 1), first = Date.parse(t.trend[0].day), span = Math.max(1, Date.parse(t.trend.at(-1)!.day) - first)
  const pts = t.trend.map(p => `${((Date.parse(p.day) - first) / span) * 196 + 2},${38 - (p.amount / top) * 34}`).join(' ')
  return (
    <svg viewBox="0 0 200 40" width="200" height="40" role="img" aria-label={`From ${show(t, t.trend[0].amount)} on ${date(t.trend[0].day)} to ${show(t, t.trend.at(-1)!.amount)} on ${date(t.trend.at(-1)!.day)}`}>
      <title>{`${date(t.trend[0].day)}: ${show(t, t.trend[0].amount)}. ${date(t.trend.at(-1)!.day)}: ${show(t, t.trend.at(-1)!.amount)}`}</title>
      <line x1="2" x2="198" y1="38" y2="38" stroke="var(--border-light)" /><polyline points={pts} fill="none" stroke="var(--teal, #12C9BD)" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  )
}
const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => <div style={{ minWidth: 130 }}><div style={small}>{label}</div><div style={{ fontSize: 13.5 }}>{children}</div></div>

function runsOut(t: View): string {
  const f = t.forecast
  if (!t.last) return 'Not known'
  if (t.last.amount <= 0) return 'Has run out'
  if (f.perDay === null) return 'Not known yet: it needs two days of readings'
  if (f.perDay === 0) return 'Not at the present pace'
  if (f.renewsFirst) return `Lasts until it renews`
  return (f.daysLeft ?? 0) > 730 ? 'Not in the next two years' : `${date(f.runsOut!)} (${f.daysLeft} days)`
}

export default function CreditsPage() {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState<string | null>(null), [done, setDone] = useState(''), [version, setVersion] = useState(0)
  const load = useCallback(async () => { const j = await api<Data>('/api/admin/credits'); if (j.error) setErr(j.error); else { setD(j); setVersion(v => v + 1) } }, [])
  useEffect(() => { void load() }, [load])
  async function post(body: Record<string, unknown>, said: string) {
    setErr(''); setBusy(true)
    const j = await api('/api/admin/credits', body)
    if (j.error) setErr(j.error); else setDone(said)
    await load(); setBusy(false)
    return !j.error
  }
  const tools = [...(d?.tools ?? [])].sort((a, b) => LEVEL[a.level].rank - LEVEL[b.level].rank)
  const name = (id: string | null) => (id ? d?.staff.find(s => s.id === id)?.name ?? 'No longer active' : null)
  const save = (t: View, key: string, value: unknown) => void post({ action: 'change', tool: t.id, field: key, value }, 'Saved')
  const number = (t: View, key: 'lowDays' | 'urgentDays' | 'lowLeft' | 'lowUsedPct' | 'urgentUsedPct', label: string) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><span style={{ width: 250 }}>{label}</span>
      <input type="number" min={0} style={{ ...field, width: 110 }} disabled={!d?.admin} key={`${key}${version}`} defaultValue={t[key] ?? ''} placeholder="off" onBlur={e => { const v = e.target.value.trim() === '' ? null : Number(e.target.value); if (v !== t[key]) save(t, key, v) }} />
    </label>
  )
  const person = (t: View, key: 'ownerId' | 'backupId', label: string) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><span style={{ width: 250 }}>{label}</span>
      <select style={field} disabled={!d?.admin} value={t[key] ?? ''} onChange={e => save(t, key, e.target.value || null)}><option value="">Nobody chosen</option>{d?.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
    </label>
  )
  return (
    <div>
      <PageHeader eyebrow="Administration" title="Credits" description="What is left with every paid tool EventPilot uses, and when it runs out. Balances are read every hour." actions={<Button variant="ghost" disabled={busy} onClick={() => void post({ action: 'check' }, 'Balances read again')}>{busy ? 'Working…' : 'Read the balances now'}</Button>} />
      <div style={{ padding: 24, maxWidth: 1000, display: 'grid', gap: 14 }}>
        {err && <Card padded color="red">{err}</Card>}
        {!d && !err && <Card padded>Loading…</Card>}
        {tools.map(t => (
          <Card padded key={t.id}><div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <b style={{ fontSize: 15 }}>{t.name}</b><Badge color={LEVEL[t.level].color}>{LEVEL[t.level].label}</Badge>{t.byHand && <Badge color="grey">Entered by hand</Badge>}
              <a href={t.billingUrl} target="_blank" rel="noreferrer" style={{ marginLeft: 'auto', fontSize: 13, display: 'inline-flex', gap: 5, alignItems: 'center' }}>Billing page <ExternalLink size={13} /></a>
            </div>
            <div style={small}>{t.does} Used by: {t.usedBy.join(', ')}.</div>
            {t.error && <div style={{ fontSize: 13, color: t.setUp ? 'var(--red)' : 'var(--ink3)' }}>{t.setUp ? 'Could not be read. ' : ''}{t.error}.{t.last ? ` The figure below is the last good reading, from ${when(t.last.readAt)}.` : ''}</div>}
            <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <Fact label={t.measure === 'spent' ? 'Spent this month' : 'Left'}><b style={{ fontSize: 17 }}>{t.last ? show(t, t.last.amount) : 'Not known'}</b>{t.last?.total ? <div style={small}>of {t.last.total.toLocaleString('en-GB')}</div> : null}{t.last && <div style={small}>{t.byHand ? `Entered for ${date(t.last.day)}${t.last.day < today() ? `, ${Math.round((Date.parse(today()) - Date.parse(t.last.day)) / 864e5)} days old` : ''}` : `Read ${when(t.last.readAt)}`}</div>}</Fact>
              {t.measure === 'left' && <>
                <Fact label="Used">{t.forecast.used === null ? 'Not known yet' : <>{show(t, t.forecast.used)}<div style={small}>{t.forecast.usedSince === 'cycle' ? 'in this cycle' : `since ${date(t.forecast.usedSince!)}`}</div></>}</Fact>
                <Fact label="Average a day">{t.forecast.perDay === null ? 'Not known yet' : show(t, Math.round(t.forecast.perDay * 100) / 100)}</Fact>
                <Fact label="Runs out">{runsOut(t)}</Fact>
              </>}
              <Fact label="Renews or ends">{t.renewsOn ? <>{date(t.renewsOn)}{t.renewsOn < today() && <div style={{ ...small, color: 'var(--red)' }}>This date has passed</div>}</> : t.cycleEnd ? <>{date(t.cycleEnd)}<div style={small}>told by the tool</div></> : 'Not entered'}</Fact>
              <Fact label="Tops it up">{name(t.ownerId) ?? 'Nobody chosen'}<div style={small}>{t.backupId ? `Backup: ${name(t.backupId)}` : t.ownerId ? 'No backup' : 'Warnings go to the Super Admin'}</div></Fact>
              <div><div style={small}>Trend</div><Trend t={t} /></div>
            </div>
            {t.calls.length > 0 && <div style={{ fontSize: 13 }}>Last 30 days, counted by EventPilot: {t.calls.map(c => `${c.module} ${show(t, c.credits)} (${c.calls.toLocaleString('en-GB')} calls)`).join(', ')}.</div>}
            {t.byHand && <form key={`hand${version}`} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }} onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget), v = String(f.get('amount') ?? '').trim(); if (!v) return setErr('Give the figure.'); void post({ action: 'enter', tool: t.id, amount: Number(v), day: f.get('day') }, 'Saved') }}>
              <span style={small}>{t.byHand}.</span>
              <label>{t.measure === 'spent' ? 'Spent this month' : 'Left'} ({t.unit}) <input name="amount" type="number" step="any" min={0} style={{ ...field, width: 120 }} /></label>
              <label>on <input name="day" type="date" max={today()} defaultValue={today()} style={field} /></label>
              <Button variant="ghost" type="submit" disabled={busy}>Save</Button>
            </form>}
            <div><button type="button" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)} style={{ ...field, cursor: 'pointer' }}>{open === t.id ? 'Close' : 'Owner, renewal and warnings'}</button></div>
            {open === t.id && <div style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--border-light)', paddingTop: 12 }}>
              {person(t, 'ownerId', 'Who tops it up')}{person(t, 'backupId', 'Backup')}
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><span style={{ width: 250 }}>Contract or credits end on</span><input type="date" style={field} key={`renew${version}`} defaultValue={t.renewsOn ?? ''} onBlur={e => { const v = e.target.value || null; if (v !== t.renewsOn) save(t, 'renewsOn', v) }} /></label>
              {t.measure === 'left' && <>{number(t, 'lowDays', 'Warn when fewer than this many days are left')}{number(t, 'urgentDays', 'Urgent when fewer than this many days are left')}{number(t, 'lowLeft', `Also warn at this many left (${t.unit})`)}{number(t, 'lowUsedPct', 'Also warn at this % used')}{number(t, 'urgentUsedPct', 'Also urgent at this % used')}</>}
              <span style={small}>Each warning goes out once, by bell and email, and again only after a top-up or a new cycle.{t.id === 'apollo' ? ' At the urgent % used, new requests for phone numbers also need a module admin.' : ''}{d?.admin ? '' : ' Only a module admin can change the people and the levels.'}</span>
            </div>}
          </div></Card>
        ))}
      </div>
      {done && <Toast message={done} onClose={() => setDone('')} />}
    </div>
  )
}
