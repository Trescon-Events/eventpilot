'use client'
import { useCallback, useEffect, useState, use } from 'react'
import { Card, Button, Input, Badge, Toast } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import SeoPanel from './SeoPanel'
import BannersPanel from './BannersPanel'
import AdsPanel from './AdsPanel'
import TrackingPanel from './TrackingPanel'
import VisitAlertsPanel from './VisitAlertsPanel'
import DailySummaryPanel from './DailySummaryPanel'
import ContentCheck from './ContentCheck'
import Recipients from './Recipients'
import CodeAccessPanel from './CodeAccessPanel'
import EditionCard from './EditionCard'

/* Website Admin — foundation. One page per event with four tabs:
   Overview (the registered site, its Google connections, latest health checks), Access (who approves publishing for THIS site),
   Activity (every change, with who made it) and History (saved versions with "Restore this version").
   The tools that actually change the site (tracking, SEO, banners, rosters) are added to this page module by module; each saves a version when it publishes. */

type Role = 'admin' | 'approver' | 'editor'
type Overview = { role: Role; site: null | { live_url: string | null; repo_url: string | null; preview_url: string | null; hosting_provider: string | null; commissioning_state: string | null }; connections: { provider: string; status: string; property_ref: string | null; last_verified_at: string | null; last_error: string | null }[]; health: { check_key: string; status: string; detail: string; checked_at: string }[] }
type Approver = { id: string; staff_id: string; created_at: string; staff: { name: string; email: string; department: string | null } | null }
type Person = { id: string; name: string; email: string; department: string | null }
type Audit = { id: number; actor_name: string | null; action: string; target_type: string | null; target_id: string | null; note: string | null; created_at: string }
type Version = { id: string; kind: string; note: string | null; status: string; created_at: string; published_at: string | null; restored_from: string | null }

const TABS = ['Overview', 'SEO', 'Banners & pop-ups', 'Ads & campaigns', 'Tracking', 'Traffic alerts', 'Daily summary', 'Content check', 'Access', 'Code access', 'Activity', 'History'] as const
const statusColor = (s: string) => s === 'pass' || s === 'verified' || s === 'published' ? 'teal' : s === 'fail' || s === 'error' || s === 'rejected' ? 'red' : s === 'warn' || s === 'pending' || s === 'connected_unverified' ? 'amber' : 'grey'
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const label = (s: string) => s.replace(/_/g, ' ')

export default function WebsiteAdminPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: eventId } = use(params)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview')
  const [ov, setOv] = useState<Overview | null>(null)
  const [approvers, setApprovers] = useState<Approver[]>([])
  const [audit, setAudit] = useState<Audit[]>([])
  const [versions, setVersions] = useState<Version[]>([])
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Person[]>([])
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)

  const [reload, setReload] = useState(0)
  const load = useCallback(() => setReload(n => n + 1), [])
  useEffect(() => {
    let live = true
    Promise.all([
      fetch(`/api/events/website-admin/overview?event_id=${eventId}`).then(r => r.json()),
      fetch(`/api/events/website-admin/approvers?event_id=${eventId}`).then(r => r.json()),
      fetch(`/api/events/website-admin/activity?event_id=${eventId}`).then(r => r.json()),
    ]).then(([a, b, c]) => {
      if (!live) return
      if (!a.error) setOv(a)
      setApprovers(b.approvers ?? [])
      setAudit(c.audit ?? [])
      setVersions(c.versions ?? [])
    }).catch(() => {})
    return () => { live = false }
  }, [eventId, reload])

  useEffect(() => {
    if (q.trim().length < 2) return
    let live = true
    const t = setTimeout(async () => {
      const r = await fetch(`/api/events/website-admin/staff-search?event_id=${eventId}&q=${encodeURIComponent(q.trim())}`).then(x => x.json()).catch(() => ({}))
      if (live) setFound(r.staff ?? [])
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, eventId])
  const shownPeople = q.trim().length >= 2 ? found : []

  const isAdmin = ov?.role === 'admin'
  async function addApprover(p: Person) {
    const r = await fetch(`/api/events/website-admin/approvers?event_id=${eventId}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ staff_id: p.id }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setToast({ text: j.error ?? 'Could not add.', type: 'error' }); return }
    setToast({ text: `${p.name} can now approve publishing for this site.`, type: 'success' }); setQ(''); setFound([]); load()
  }
  async function removeApprover(a: Approver) {
    const r = await fetch(`/api/events/website-admin/approvers?event_id=${eventId}&staff_id=${a.staff_id}`, { method: 'DELETE' })
    if (!r.ok) { setToast({ text: 'Could not remove.', type: 'error' }); return }
    setToast({ text: `${a.staff?.name ?? 'Person'} removed as approver.`, type: 'success' }); load()
  }

  return (
    <div>
      <PageHeader eyebrow="Website Admin" title="Website" backHref="/admin/websites" backLabel="All websites" description="Manage this website: who approves publishing, what changed and when, and earlier versions you can restore. It belongs to the website, not to one edition of the event." />
      <div style={{ padding: '20px 32px', fontFamily: 'var(--font-manrope), Manrope, sans-serif' }}>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '18px', flexWrap: 'wrap' }}>
          {TABS.map(t => <Button key={t} variant={tab === t ? 'teal' : 'ghost'} onClick={() => setTab(t)}>{t}</Button>)}
          {ov && <span style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: '12px', color: 'var(--ink3)' }}>Your access: <strong>{ov.role}</strong></span>}
        </div>

        {tab === 'Overview' && (
          <div style={{ display: 'grid', gap: '16px', maxWidth: '900px' }}>
            {!ov?.site ? (
              <Card padded><strong>No website registered here yet.</strong><div style={{ marginTop: '8px', fontSize: '13px', color: 'var(--ink3)' }}>An admin registers it under Integrations › Site Registry (live address, GitHub repo, hosting). Nothing here changes the site until then.</div></Card>
            ) : (<>
              <EditionCard siteId={eventId} />
              <Card padded>
                <div style={{ fontWeight: 700, marginBottom: '8px' }}>Registered website</div>
                <div style={{ fontSize: '13px', lineHeight: 1.8 }}>
                  <div>Live: {ov.site.live_url ?? '—'}</div><div>Preview: {ov.site.preview_url ?? '—'}</div>
                  <div>Hosting: {ov.site.hosting_provider ?? '—'} · State: {ov.site.commissioning_state ?? '—'}</div>
                </div>
              </Card>
              <Card padded>
                <div style={{ fontWeight: 700, marginBottom: '8px' }}>Google connections</div>
                {ov.connections.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>None connected yet.</div> : ov.connections.map(c => (
                  <div key={c.provider} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0' }}>
                    <Badge color={statusColor(c.status)}>{label(c.status)}</Badge><span>{c.provider === 'ga4' ? 'Google Analytics 4' : c.provider === 'search_console' ? 'Search Console' : c.provider}</span>
                    <span style={{ color: 'var(--ink3)' }}>{c.property_ref ?? ''}</span>{c.last_error && <span style={{ color: 'var(--red, #c0392b)' }}>{c.last_error}</span>}
                  </div>))}
              </Card>
              <Card padded>
                <div style={{ fontWeight: 700, marginBottom: '8px' }}>Latest health checks</div>
                {ov.health.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>No check has run yet. They run daily; a failure alerts the people chosen under Admin › Super Admin › Alerts.</div> : ov.health.map(h => (
                  <div key={h.check_key} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '4px 0' }}>
                    <Badge color={statusColor(h.status)}>{h.status}</Badge><strong>{label(h.check_key)}</strong><span style={{ color: 'var(--ink3)' }}>{h.detail} · {when(h.checked_at)}</span>
                  </div>))}
              </Card>
            </>)}
          </div>
        )}

        {tab === 'SEO' && <SeoPanel eventId={eventId} />}
        {tab === 'Banners & pop-ups' && <BannersPanel eventId={eventId} />}
        {tab === 'Ads & campaigns' && <AdsPanel eventId={eventId} siteUrl={ov?.site?.live_url ?? 'https://example.com'} />}
        {tab === 'Tracking' && <TrackingPanel eventId={eventId} />}
        {tab === 'Traffic alerts' && <VisitAlertsPanel eventId={eventId} />}
        {tab === 'Daily summary' && <DailySummaryPanel eventId={eventId} />}
        {tab === 'Content check' && <ContentCheck eventId={eventId} />}

        {tab === 'Code access' && <div style={{ maxWidth: '760px' }}><CodeAccessPanel eventId={eventId} /></div>}
        {tab === 'Access' && (
          <div style={{ display: 'grid', gap: '16px', maxWidth: '760px' }}>
            <Recipients eventId={eventId} isAdmin={isAdmin} />
            <Card padded>
              <div style={{ fontWeight: 700, marginBottom: '4px' }}>Who approves publishing for this site</div>
              <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '12px' }}>Each website has its own approvers. Changes that go live (tracking, banners, rosters) wait for one of them. Admins can always approve.</div>
              {approvers.length === 0 && <div style={{ fontSize: '13px', marginBottom: '10px' }}><Badge color="amber">No approver set</Badge> Publishing stays blocked until you add one.</div>}
              {approvers.map(a => (
                <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 0', borderBottom: '1px solid var(--border-light)' }}>
                  <div style={{ flex: 1 }}><strong>{a.staff?.name ?? 'Unknown'}</strong> <span style={{ color: 'var(--ink3)', fontSize: '12px' }}>{a.staff?.email} {a.staff?.department ? `· ${a.staff.department}` : ''}</span></div>
                  {isAdmin && <Button variant="ghost" onClick={() => removeApprover(a)}>Remove</Button>}
                </div>))}
              {isAdmin ? (
                <div style={{ marginTop: '14px' }}>
                  <Input placeholder="Search staff by name or email…" value={q} onChange={e => setQ(e.target.value)} />
                  {shownPeople.map(p => (
                    <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 0' }}>
                      <div style={{ flex: 1 }}>{p.name} <span style={{ color: 'var(--ink3)', fontSize: '12px' }}>{p.email}{p.department ? ` · ${p.department}` : ''}</span></div>
                      <Button variant="teal" onClick={() => addApprover(p)} disabled={approvers.some(a => a.staff_id === p.id)}>{approvers.some(a => a.staff_id === p.id) ? 'Already added' : 'Make approver'}</Button>
                    </div>))}
                </div>
              ) : <div style={{ marginTop: '10px', fontSize: '12px', color: 'var(--ink3)' }}>Only admins can change approvers.</div>}
            </Card>
            <Card padded><div style={{ fontSize: '13px', color: 'var(--ink3)' }}>Who may <em>use</em> Website Admin at all (marketing and web dev staff) is set in this module&apos;s access settings; approvers get in automatically.</div></Card>
          </div>
        )}

        {tab === 'Activity' && (
          <Card padded style={{ maxWidth: '900px' }}>
            {audit.length === 0 ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>No changes recorded yet.</div> : audit.map(a => (
              <div key={a.id} style={{ display: 'flex', gap: '12px', fontSize: '13px', padding: '6px 0', borderBottom: '1px solid var(--border-light)' }}>
                <span style={{ color: 'var(--ink3)', minWidth: '150px' }}>{when(a.created_at)}</span><strong style={{ minWidth: '130px' }}>{a.actor_name ?? 'System'}</strong><span>{label(a.action)}{a.note ? ` — ${a.note}` : ''}</span>
              </div>))}
          </Card>
        )}

        {tab === 'History' && (
          <Card padded style={{ maxWidth: '900px' }}>
            <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '10px' }}>Every published change is saved here in full. Pick any earlier version and restore it: the restore is recorded as a new change and follows the same approval, so it can itself be undone.</div>
            {versions.length === 0 ? <div style={{ fontSize: '13px' }}>Nothing published through Website Admin yet. Versions appear here as soon as the first tool (tracking, banners, SEO or rosters) publishes.</div> : versions.map(v => (
              <div key={v.id} style={{ display: 'flex', gap: '12px', alignItems: 'center', fontSize: '13px', padding: '6px 0', borderBottom: '1px solid var(--border-light)' }}>
                <span style={{ color: 'var(--ink3)', minWidth: '150px' }}>{when(v.published_at ?? v.created_at)}</span><Badge color={statusColor(v.status)}>{v.status}</Badge><strong style={{ minWidth: '90px' }}>{v.kind}</strong><span style={{ flex: 1 }}>{v.note ?? ''}{v.restored_from ? ' (a restore)' : ''}</span>
              </div>))}
          </Card>
        )}
      </div>
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
    </div>
  )
}
