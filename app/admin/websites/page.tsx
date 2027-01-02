'use client'
import Link from 'next/link'
import { Badge, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { Attention, CardHead, dim, niceDate, row, Stats, Tiles, type AttentionItem } from '@/app/components/websites/Attention'
import { useSites } from '@/app/components/websites/useSites'

/* Websites overview: what needs a person first, then the numbers, the next events and where to go. The full list is under All websites. */
const names = (xs: { title: string }[]) => xs.slice(0, 4).map(x => x.title).join(', ') + (xs.length > 4 ? ` and ${xs.length - 4} more` : '')
const R = '/admin/websites'
export default function WebsitesOverview() {
  const { data, err } = useSites()
  const head = <PageHeader eyebrow="Websites" title="Websites" description="Every event website run through EventPilot: what needs a person today, and where to go next." />
  if (err || !data) return <div style={{ padding: 24 }}>{head}<div style={{ marginTop: 16 }}><Card padded>{err || 'Loading…'}</Card></div></div>
  const live = data.sites.filter(s => !s.archived), unfinished = live.filter(s => s.setup), failing = live.filter(s => s.failing.length), waiting = live.filter(s => s.waiting), over = live.filter(s => s.toArchive)
  const to = (xs: { anchorId: string }[]) => (xs.length === 1 ? `${R}/${xs[0].anchorId}` : `${R}/all`)
  const items: AttentionItem[] = []
  if (failing.length) items.push({ key: 'f', tone: 'red', title: `${failing.length} website${failing.length > 1 ? 's have' : ' has'} a failed check`, detail: names(failing), href: to(failing), cta: 'See what failed' })
  for (const s of unfinished) items.push({ key: `u-${s.anchorId}`, tone: 'amber', title: `${s.title}: the setup is not finished`, detail: `${s.setup!.by ? `Started by ${s.setup!.by}. ` : ''}${s.setup!.hidden ? 'For now, this website is not in the daily checks and emails.' : 'The daily checks already look at this website.'}`, href: `${R}/new?event=${s.anchorId}`, cta: 'Continue' })
  if (data.setupWaiting) items.push({ key: 's', tone: 'amber', title: `${data.setupWaiting} ${data.setupWaiting > 1 ? 'people ask' : 'person asks'} for a website to be set up`, detail: 'An approver opens the request and continues with the setup.', href: `${R}/new`, cta: 'Review' })
  if (waiting.length) items.push({ key: 'w', tone: 'amber', title: `Changes wait for approval on ${waiting.length} website${waiting.length > 1 ? 's' : ''}`, detail: names(waiting), href: to(waiting), cta: 'Review' })
  if (over.length) items.push({ key: 'o', tone: 'amber', title: `${over.length} event${over.length > 1 ? 's have' : ' has'} finished`, detail: `${names(over)}. Archive the edition and start the next one.`, href: `${R}/post-event`, cta: 'Open Post-event' })
  const next = live.filter(s => s.currentEventDate && !s.toArchive).sort((a, b) => a.currentEventDate!.localeCompare(b.currentEventDate!)).slice(0, 6)
  return (
    <div style={{ padding: 24, maxWidth: 1100 }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Attention items={items} clear={live.length ? 'All clear. Nothing needs a person right now.' : 'No websites you can open yet.'} />
        <Stats items={[{ value: live.length, label: 'Active websites', color: 'teal' }, { value: live.length - failing.length, label: 'Without failed checks', color: 'lime' }, { value: waiting.reduce((n, s) => n + s.waiting, 0) + data.setupWaiting, label: 'Waiting for approval', color: 'amber' }, { value: data.sites.length - live.length, label: 'Archived', color: 'purple' }]} />
        <Card padded>
          <CardHead title="Next events" href={`${R}/all`} cta="All websites" />
          {next.length === 0 ? <div style={dim}>No upcoming event dates.</div> : next.map((s, n) => <div key={s.anchorId} style={row(n)}>
            <Link href={`${R}/${s.anchorId}`} style={{ flex: 1, minWidth: 200, fontWeight: 700, color: 'var(--teal)' }}>{s.title}</Link><span style={{ color: 'var(--ink3)' }}>{niceDate(s.currentEventDate)}</span>
            {s.failing.length ? <Badge color="red">{s.failing.length} failed</Badge> : <Badge color="teal">no failed checks</Badge>}</div>)}
        </Card>
        <Tiles items={[...(data.canSetUp ? [{ title: 'Set up a website', text: 'Seven short steps, once the website is published.', href: `${R}/new` }] : []), { title: 'Post-event', text: 'Archive a finished edition and start the next one.', href: `${R}/post-event` }]} />
      </div>
    </div>)
}
