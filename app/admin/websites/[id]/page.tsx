'use client'
import { use } from 'react'
import { Badge, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { Attention, CardHead, dim, row, Stats, type AttentionItem } from '@/app/components/websites/Attention'
import EditionCard from './EditionCard'
import { useOverview } from './useOverview'

/* One website, overview: what needs a person, the numbers, the edition it serves, its Google connections and the latest checks. The tools are the other pages in the left panel. */
const label = (s: string) => s.replace(/_/g, ' ').replace(/^ga4\b/, 'Google Analytics').replace(/^./, c => c.toUpperCase())
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const tone = (s: string) => (s === 'pass' || s === 'verified' ? 'teal' : s === 'fail' || s === 'error' ? 'red' : 'amber') as 'teal' | 'red' | 'amber'
const PAGE: Record<string, [string, string]> = { seo: ['SEO', 'seo'], tracking: ['tracking', 'tracking'], banner: ['banner', 'banners'], banners: ['banner', 'banners'], site_details: ['website details', '../new'], site_banner: ['cookie banner', 'banners'] }

export default function SiteOverview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params), { ov, err } = useOverview(id), R = `/admin/websites/${id}`
  const head = <PageHeader eyebrow="Websites" title={ov?.title ?? 'Website'} description={ov?.site?.live_url ? <a href={ov.site.live_url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)' }}>{ov.site.live_url.replace(/^https?:\/\//, '')} ↗</a> : 'One website: what needs a person, and its tools in the left panel.'} />
  if (err || !ov) return <div style={{ padding: 24 }}>{head}<div style={{ marginTop: 16 }}><Card padded>{err || 'Loading…'}</Card></div></div>
  if (!ov.site) return <div style={{ padding: 24 }}>{head}<div style={{ marginTop: 16 }}><Card padded><b>No website is registered here yet.</b><div style={{ ...dim, marginTop: 4 }}>An edition of a series is added under Set up a website. An administrator registers any other website in the event workspace, under Integrations.</div></Card></div></div>
  const failed = ov.health.filter(h => h.status === 'fail'), warn = ov.health.filter(h => h.status === 'warn')
  const items: AttentionItem[] = failed.map(h => ({ key: h.check_key, tone: 'red', title: `${label(h.check_key)}: check failed`, detail: h.detail, href: '#checks', cta: 'See checks' }))
  if (ov.setup) items.unshift({ key: 'setup', tone: 'amber', title: 'The setup of this website is not finished', detail: `${ov.setup.by ? `Started by ${ov.setup.by}. ` : ''}Everything is saved.`, href: `/admin/websites/new?event=${id}`, cta: 'Continue the setup' })
  for (const k of [...new Set(ov.waiting.map(w => w.kind))]) { const [name, page] = PAGE[k] ?? [k.replace(/_/g, ' '), 'history'], n = ov.waiting.filter(w => w.kind === k).length; items.push({ key: `w-${k}`, tone: 'amber', title: `${n} ${name} change${n > 1 ? 's wait' : ' waits'} for approval`, detail: 'Nothing changes on the website until it is approved.', href: page.startsWith('..') ? '/admin/websites/new' : `${R}/${page}`, cta: 'Review' }) }
  if (ov.changes) items.push({ key: 'ch', tone: 'amber', title: `${ov.changes} website ${ov.changes > 1 ? 'changes' : 'change'} to finish`, detail: 'Something changed on the website. EventPilot shows the steps that are left.', href: `${R}/changes`, cta: 'Open Changes' })
  if (ov.forms && !ov.forms.checked) items.push({ key: 'forms', tone: 'amber', title: 'The forms have not been checked yet', detail: 'EventPilot compares the forms on the website with the approved setup. It takes up to a minute.', href: `${R}/forms`, cta: 'Open Forms' })
  else if (ov.forms?.fix) items.push({ key: 'forms', tone: 'red', title: `Forms: ${ov.forms.fix} ${ov.forms.fix > 1 ? 'things' : 'thing'} to fix`, detail: 'Contacts may be missing or counted for another edition.', href: `${R}/forms`, cta: 'Open Forms' })
  if (ov.cookieBanner === false && !ov.waiting.some(w => w.kind === 'site_banner')) items.push({ key: 'cb', tone: 'amber', title: 'The cookie banner is off', detail: 'Visitors are not asked about cookies yet.', href: `${R}/banners`, cta: 'Open Banners' })
  if (ov.alertsWaiting) items.push({ key: 'ta', tone: 'amber', title: 'Traffic alerts can be switched on', detail: 'EventPilot now has four full weeks of visits to compare with. Switch the alerts on, or say they are not needed.', href: `${R}/traffic-alerts`, cta: 'Open Traffic alerts' })
  if (!ov.approvers) items.push({ key: 'ap', tone: 'amber', title: 'Nobody can approve changes yet', detail: 'Only administrators can publish until an approver is chosen.', href: `${R}/access`, cta: 'Open Access' })
  if (ov.told === 0) items.push({ key: 'told', tone: 'amber', title: 'Nobody is told about problems yet', detail: 'The daily checks and alerts of this website run only for the people chosen under Access.', href: `${R}/access`, cta: 'Open Access' })
  for (const h of warn) items.push({ key: h.check_key, tone: 'teal', title: label(h.check_key), detail: h.detail, href: '#checks', cta: 'See checks' })
  return (
    <div style={{ padding: 24, maxWidth: 1100 }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Attention items={items} clear="All clear. Nothing needs a person right now." />
        <Stats items={[{ value: `${ov.health.filter(h => h.status === 'pass').length}/${ov.health.length}`, label: 'Checks passed', color: failed.length ? 'red' : 'teal' }, { value: ov.waiting.length, label: 'Waiting for approval', color: 'amber' }, { value: ov.approvers, label: ov.approvers === 1 ? 'Approver' : 'Approvers', color: 'indigo' }, { value: `${ov.connections.length}/2`, label: 'Google connections', color: 'purple' }]} />
        {!ov.seriesHome && <EditionCard siteId={id} />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 12, alignItems: 'start' }}>
          <Card padded>
            <CardHead title="Google connections" />
            {ov.connections.length === 0 ? <div style={dim}>None connected yet.</div> : ov.connections.map((c, n) => <div key={c.provider} style={row(n)}><b style={{ flex: 1 }}>{c.provider === 'ga4' ? 'Google Analytics' : c.provider === 'search_console' ? 'Search Console' : c.provider}</b><span style={{ color: 'var(--ink3)', overflowWrap: 'anywhere' }}>{c.property_ref}</span><Badge color={tone(c.status)}>{c.status === 'connected_unverified' ? 'connected' : c.status.replace(/_/g, ' ')}</Badge>{c.last_error && <div style={{ ...dim, flexBasis: '100%' }}>{c.last_error}</div>}</div>)}
          </Card>
          <Card padded>
            <CardHead title="Last change" href={`${R}/activity`} cta="All activity" />
            {ov.lastChange ? <div style={dim}><b style={{ color: 'var(--ink)' }}>{label(ov.lastChange.action)}</b><br />{ov.lastChange.actor_name ?? 'EventPilot'} · {when(ov.lastChange.created_at)}</div> : <div style={dim}>No changes recorded yet.</div>}
          </Card>
        </div>
        <div id="checks"><Card padded>
          <CardHead title="Latest checks" />
          {ov.health.length === 0 ? <div style={dim}>No check has run yet. They run every day.</div> : ov.health.map((h, n) => <div key={h.check_key} style={row(n)}><Badge color={tone(h.status)}>{h.status === 'pass' ? 'OK' : h.status === 'fail' ? 'failed' : 'note'}</Badge><b style={{ minWidth: 190 }}>{label(h.check_key)}</b><span style={{ flex: 1, minWidth: 200, color: 'var(--ink3)' }}>{h.detail}</span><span style={{ color: 'var(--ink3)', fontSize: 12 }}>{when(h.checked_at)}</span></div>)}
        </Card></div>
      </div>
    </div>)
}
