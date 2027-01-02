'use client'
import { Badge, Card, Input } from '@/app/components/ui'
import type { AdsLook, Choices } from '@/app/lib/website-admin/setup-flow'
import CodeCard from '../CodeCard'
import { Choice, Dim, Head, Line, Row, Title, day } from './parts'
import type { View } from './useSetup'

/* Step 5: how EventPilot recognises this website's campaigns. Step 6: alerts and who looks after the website. */
export function StepAds({ view, look, value, choose, locked }: { view: View; look: AdsLook; value: Choices['ads']; choose: (c: Choices['ads']) => void; locked: boolean }) {
  const { now, series } = view, place = now.details?.place ?? view.first.place, isSuggested = !now.ads.prefix && value.use && value.prefix === now.ads.suggested, other = now.ads.others[0]
  return <>
    <Title sub="EventPilot does not create campaigns. It recognises this website’s campaigns by the start of their name, and then shows what they brought in.">Ads</Title>
    <Card padded>
      <Line first name="Google Ads account" state={look.readable ? <Badge color="teal">Connected</Badge> : <Badge color="amber">Not readable</Badge>}>{look.readable ? `The account of ${series.name}` : `${look.why} This does not hold up the setup.`}</Line>
      <Line name={<label htmlFor="setup-ads">Campaign names for {place} start with</label>} state={value.use && value.prefix && value.prefix === now.ads.prefix ? <Badge color="teal">Already saved</Badge> : isSuggested ? <Badge color="purple">Suggested</Badge> : null}>
        <Input id="setup-ads" disabled={locked || !value.use} value={value.prefix} maxLength={40} autoCapitalize="characters" spellCheck={false} onChange={e => choose({ use: true, prefix: e.target.value.toUpperCase().replace(/\s/g, '_') })} style={{ width: '100%' }} />
        <Dim>{value.use && value.prefix ? <>Whoever creates a campaign starts its name with this, for example <b>{value.prefix}_Search_Delegates</b>.</> : 'A short code for this website.'}{other && ` ${other.name.replace(`${series.name} `, '')} uses ${other.prefix}.`}</Dim>
        <Row><Choice disabled={locked} on={value.use} onClick={() => choose({ use: true, prefix: value.prefix || now.ads.suggested })}>Use this</Choice><Choice disabled={locked} on={!value.use} onClick={() => choose({ ...value, use: false })}>No ads for now</Choice></Row></Line>
    </Card>
    <Card padded><Head title="Before the first campaign" /><Dim>The ads account needs a payment card. EventPilot can’t see whether it has one, so check it in Google Ads first.</Dim></Card>
  </>
}

export function StepPeople({ view, value, choose, locked }: { view: View; value: Choices['people']; choose: (c: Choices['people']) => void; locked: boolean }) {
  const { now, series } = view, id = view.event.id, names = (xs: { name: string }[]) => xs.map(p => p.name).join(', ')
  const access = (what: string) => <a href={`/admin/websites/${id}/access`} aria-label={`Access: ${what}`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal-mid)' }}>Access</a>
  return <>
    <Title sub="Who hears about problems, and who looks after this website.">Alerts and people</Title>
    <Card padded>
      <Line first name="Traffic alerts" state={<Row><Choice disabled={locked} on={value.alerts} onClick={() => choose({ alerts: true })}>On</Choice><Choice disabled={locked} on={!value.alerts} onClick={() => choose({ alerts: false })}>Off</Choice></Row>}>{value.alerts ? <>EventPilot tells you when visits or enquiries drop or jump. {now.banner.on && now.alerts.from ? `First comparison on ${day(now.alerts.from)}.` : 'The first comparison is about 30 days after the banner goes live, because visits are counted differently from then on.'}</> : 'Nobody is told when visits drop or jump.'}</Line>
      <Line name="Daily checks" state={<Badge color="teal">Always on</Badge>}>Pages, forms, tools, words and figures, every day.</Line>
      <Line name="Who is told about problems" state={now.told.length ? null : <Badge color="amber">Nobody yet</Badge>}>{names(now.told) || 'So far nobody hears about a problem.'}<Dim>They get an email and a notification when something is wrong. {now.told.length ? 'Change it any time' : 'Choose somebody'} under {access('Who is told about problems')}.</Dim></Line>
      <Line name="Who looks after it">{names(now.approvers) || 'Administrators only'}<Dim>They can change the settings of this website and approve what others send in. {now.inSetup ? `Taken over from ${series.name}. ` : ''}Change it any time under {access('Who looks after it')}.</Dim></Line>
    </Card>
    <CodeCard eventId={id} />
  </>
}
