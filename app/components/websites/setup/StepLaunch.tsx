'use client'
import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Select } from '@/app/components/ui'
import { blocker, canStart, goodForms, headline, JOBS, LIVE_ROWS, nextJob, openPoints, PARTS, plan, PROOFS, SETTLED, STEPS, targetOf, undone, type Choices, type Job, type JobKey, type JobState, type SetupState } from '@/app/lib/website-admin/setup-flow'
import { Dim, Head, Line, Reading, Row, Title, count, day } from './parts'
import type { Setup, View } from './useSetup'

/* Step 7: the list of what will really change, putting it live, and the last page. "Confirmed" is only said for what EventPilot read on the live website. */
type LookPart = 'cookies' | 'forms' | 'google' | 'ads'
export function Summary({ setup, choices, go, agree, setAgree, locked, reading, errors, again }: { setup: Setup; choices: Choices; go: (n: number) => void; agree: boolean; setAgree: (x: boolean) => void; locked: boolean; reading: LookPart[]; errors: Partial<Record<LookPart, string>>; again: (p: LookPart) => void }) {
  const v = setup.view!, s = { looks: v.state!.looks, choices, tasks: v.state!.tasks, doers: v.state!.doers }, { now } = v, failed = reading.find(p => errors[p])
  // Everything was read more than a day ago, or the setup is done once more: the person can only wait, so there is nothing to open.
  if (reading.length) return <>
    <Title sub="EventPilot reads the website again, so that the list shows how it is today. Your choices are kept.">Check, then put it live</Title>
    <Reading what={`Reading, about ${reading.includes('google') && reading.includes('forms') ? '2 minutes' : '1 minute'}…`} error={failed && errors[failed]} again={() => failed && again(failed)} /></>
  const lines = plan(s, now, v.me.name), nothing = lines.every(l => !l.changes.length), partly = !now.inSetup || now.banner.on || now.seo.event || now.seo.org || now.seo.titles.length > 0 || now.seo.redirects.length > 0
  const open = PARTS.map((p, i) => ({ p, step: i + 2, why: blocker(p, s, now) })).filter(x => x.why)
  return <>
    <Title sub={nothing ? 'Everything is already as you chose it. EventPilot only looks at the live website once more. Nothing changes there.' : partly ? 'Only what is marked as new changes when you press the button. The rest is already live and stays as it is.' : 'This is everything that changes when you press the button. Nothing has changed on the website so far.'}>{nothing ? 'Check again' : 'Check, then put it live'}</Title>
    <Card padded>{lines.map((l, n) => <Line key={l.name} first={!n} name={l.name} state={<Button variant="ghost" title={`Go to ${STEPS[l.step - 1].name}`} onClick={() => go(l.step)}>{l.changes.length ? 'Change' : 'Look'}</Button>}>
      {l.changes.map(x => <div key={x}><Badge color="purple">New</Badge> <span style={{ color: 'var(--ink)', fontWeight: 600 }}>{x}</span></div>)}{l.now.map(x => <div key={x}>{x}</div>)}{l.later.map(x => <div key={x}>{x}</div>)}</Line>)}</Card>
    {open.map(x => <Card key={x.p} padded color="amber"><Head title={STEPS[x.step - 1].name} state={<Button variant="ghost" onClick={() => go(x.step)}>Open</Button>} /><Dim>{x.why}</Dim></Card>)}
    <label style={{ display: 'flex', gap: 12, alignItems: 'center', minHeight: 44, cursor: 'pointer', fontSize: 15 }}><input type="checkbox" checked={agree} disabled={locked} onChange={e => setAgree(e.target.checked)} style={{ width: 22, height: 22, accentColor: 'var(--teal-mid)' }} />{nothing ? 'I have looked at this list.' : 'I have checked this, and it can go live.'}</label>
  </>
}

const WORD: Record<JobState, [string, 'teal' | 'amber' | 'red' | 'grey' | 'purple']> = { todo: ['Not started', 'grey'], running: ['Working', 'purple'], waiting: ['Waiting for the website', 'amber'], done: ['Done', 'teal'], same: ['Already done', 'teal'], open: ['Needs you', 'amber'], late: ['Not visible yet', 'amber'], blocked: ['Stopped', 'red'], failed: ['Stopped', 'red'], skipped: ['Left for later', 'grey'], auto: ['Tomorrow, by itself', 'grey'] }
const word = (j: Job) => (PROOFS.includes(j.key) && j.state === 'done' ? 'Confirmed' : PROOFS.includes(j.key) && j.state === 'skipped' ? 'Not visible yet' : WORD[j.state][0]), tone = (j: Job) => (PROOFS.includes(j.key) && j.state === 'skipped' ? 'amber' : WORD[j.state][1])

/** A choice that turned out to be impossible after the launch began. Only this one can still be changed. */
function Correct({ v, s, job, busy, press }: { v: View; s: SetupState; job: Job; busy: boolean; press: (body: object) => void }) {
  const [old, setOld] = useState<Record<string, string>>({}), [who, setWho] = useState(''), fix = job.fix!, g = s.looks.google, box: React.CSSProperties = { display: 'grid', gap: 10, marginTop: 10 }
  if (fix.part === 'forms') return <div style={box}><label style={{ display: 'grid', gap: 4 }}><span>Who gets the task now?</span><Select value={who} disabled={busy} onChange={e => setWho(e.target.value)}><option value="">Choose…</option><option value="self">I’ll do it</option>{v.now.team.filter(p => p.id !== v.me.id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></label>
    <div><Button variant="teal" disabled={busy || !who} onClick={() => press({ action: 'correct', job: job.key, who })}>Save and go on</Button></div></div>
  const bad = (g?.old ?? []).filter(o => fix.keys.includes(targetOf(o, s.choices.google))), pages = (g?.paths ?? []).filter(p => !fix.keys.includes(p))
  return <div style={box}>{bad.map(o => <label key={o.from} style={{ display: 'grid', gap: 4 }}><span>Page for the old address <b>{o.from}</b></span><Select value={old[o.from] ?? ''} disabled={busy} onChange={e => setOld({ ...old, [o.from]: e.target.value })}><option value="">Choose the page visitors should see…</option>{pages.map(p => <option key={p} value={p}>{p}</option>)}</Select></label>)}
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><Button variant="teal" disabled={busy || bad.some(o => !old[o.from])} onClick={() => press({ action: 'correct', job: job.key, old })}>Save and go on</Button><Button variant="ghost" disabled={busy} onClick={() => press({ action: 'correct', job: job.key, later: true })}>Leave the old addresses for later</Button></div></div>
}

export function Progress({ setup }: { setup: Setup }) {
  const v = setup.view!, s = v.state!, jobs = s.launch!.jobs, next = nextJob(jobs), { send, load } = setup, busy = useRef(false), [err, setErr] = useState(''), [turn, setTurn] = useState(0), [pressing, setPressing] = useState(false)
  const key = next?.key, st = next?.state, drive = v.canEdit
  // This page asks for one piece of work after the other. Waiting for the website: again every 30 seconds.
  useEffect(() => {
    if (st === 'failed' || st === 'blocked') return
    const work = async () => {
      if (busy.current) return
      busy.current = true
      if (!drive || (key && next && !canStart(next, Date.now()))) await load()
      else { const r = await send(key ? { action: 'job', job: key } : { action: 'finish' }); setErr(r.ok ? '' : r.data.error ?? 'EventPilot did not answer.') }
      busy.current = false; setTurn(n => n + 1)
    }
    const t = setTimeout(() => void work(), err ? 10_000 : st === 'waiting' ? 30_000 : st === 'running' || !drive ? 5_000 : 50)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, st, turn, drive, err])
  const press = async (body: object) => { setPressing(true); const r = await send(body); setErr(r.ok ? '' : r.data.error ?? 'EventPilot did not answer.'); setPressing(false); setTurn(n => n + 1) }
  const settled = jobs.filter(j => SETTLED.includes(j.state)).length, stopped = st === 'failed' || st === 'blocked', off = pressing || !drive
  const row = (j: Job, n: number) => {
    const now = j.key === key, shown: Job = now && st === 'todo' && drive ? { ...j, state: 'running' } : j, later = <Dim>“Finish later” goes on with the rest. This point stays on the last page, and you can do it from there at any time.</Dim>
    return <Line key={j.key} first={!n} name={JOBS[j.key]} state={<Badge color={tone(shown)}>{word(shown)}</Badge>}>{j.detail}
      {now && st === 'waiting' && <><Dim>The website usually follows within 10 minutes. EventPilot looks again every 30 seconds, for 20 minutes at most. “Don’t wait” goes on with the rest and leaves this marked as not visible yet.</Dim><Row><Button variant="ghost" disabled={off} onClick={() => press({ action: 'job', job: j.key })}>Look now</Button><Button variant="ghost" disabled={off} onClick={() => press({ action: 'skip', job: j.key })}>Don’t wait</Button></Row></>}
      {now && st === 'blocked' && j.block && <><Dim>{j.block.by} sent the change on {day(j.block.at)}. <a href={`/admin/websites/${v.event.id}`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal-mid)' }}>Look at it</a> first and approve or reject it there. Or reject it here: then it does not go live, and EventPilot does not tell {j.block.by}, so tell them yourself.</Dim>
        <Row><Button variant="teal" disabled={off} onClick={() => press({ action: 'again', job: j.key })}>It is decided, go on</Button><Button variant="ghost" disabled={off} onClick={() => press({ action: 'aside', job: j.key })}>Reject the change by {j.block.by}</Button><Button variant="ghost" disabled={off} onClick={() => press({ action: 'skip', job: j.key })}>Finish later</Button></Row>{later}</>}
      {now && st === 'failed' && <>{j.fix && drive && <Correct key={j.at} v={v} s={s} job={j} busy={off} press={b => void press(b)} />}<Row>{!j.fix && <Button variant="teal" disabled={off} onClick={() => press({ action: 'again', job: j.key })}>Try again</Button>}{!['join', 'catchUp'].includes(j.key) && <Button variant="ghost" disabled={off} onClick={() => press({ action: 'skip', job: j.key })}>Finish later</Button>}</Row>{!['join', 'catchUp'].includes(j.key) && later}</>}</Line>
  }
  const saving = jobs.filter(j => !LIVE_ROWS.includes(j.key)), checking = jobs.filter(j => LIVE_ROWS.includes(j.key))
  return <>
    <Title sub={stopped ? 'One point needs you. Everything above it is finished and stays as it is.' : 'It is best to keep this page open. If you close it, EventPilot finishes the current point and then stops. It goes on as soon as you or another approver opens this page again.'}>{stopped ? 'This has stopped' : saving.length ? 'Putting it live' : 'Checking again'}</Title>
    {err && <Card padded color="amber"><Dim role="alert">{err} EventPilot tries again by itself.</Dim></Card>}
    <div role="status" style={{ fontSize: 14 }}>{settled} of {jobs.length} finished</div>
    {saving.length > 0 && <Card padded><Head title="Saving" />{saving.map(row)}</Card>}
    <Card padded><Head title="Checking the live website" />{checking.map(row)}</Card>
  </>
}

/** A setting and its proof are one thing to the person: when the proof is there, the setting is not listed a second time. */
const PROVES: Partial<Record<JobKey, JobKey>> = { banner: 'seeBanner', tools: 'seeTools', google: 'seeGoogle' }
export function Finish({ setup }: { setup: Setup }) {
  const v = setup.view!, s = v.state!, { now } = v, { send } = setup, jobs = s.launch!.jobs, site = `/admin/websites/${v.event.id}`, open = openPoints(s, now, site), left = undone(jobs), proofs = jobs.filter(j => PROOFS.includes(j.key)), forms = s.looks.forms, good = forms ? goodForms(forms).length : 0
  const saved = jobs.filter(j => !PROOFS.includes(j.key) && !left.includes(j) && !proofs.some(p => p.key === PROVES[j.key]))
  const [visits, setVisits] = useState<{ sessions: number | null; error?: string } | null>(null), [pressing, setPressing] = useState(false), [err, setErr] = useState('')
  useEffect(() => { if (!v.canEdit) return; let alive = true; void send({ action: 'visits' }).then(r => { if (alive) setVisits(r.ok ? { sessions: (r.data.sessions as number | null) ?? null } : { sessions: null, error: r.data.error }) }); return () => { alive = false } }, [send, v.canEdit])
  const press = async (body: object) => { setPressing(true); const r = await send(body); setPressing(false); setErr(r.ok ? '' : r.data.error ?? 'That did not work. Try again.') }
  return <>
    <Title sub={left.length ? `Everything you chose is saved, unless it says otherwise below. Last looked at by ${s.done!.by} on ${day(s.done!.at)}.` : `Finished by ${s.done!.by} on ${day(s.done!.at)}.${open.length ? ' A few points are still open.' : ''}`}>{headline(`${v.series.name} ${now.details?.place ?? ''}`.trim(), jobs)}</Title>
    {err && <Card padded color="amber"><Dim role="alert">{err}</Dim></Card>}
    <Card padded color={left.some(j => PROOFS.includes(j.key)) ? 'amber' : 'default'}><Head title="On the live website" />{proofs.map((j, n) => <Line key={j.key} first={!n} name={JOBS[j.key]} state={<span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Badge color={tone(j)}>{word(j)}</Badge>{j.state !== 'done' && v.canEdit && <Button variant="teal" disabled={pressing} title={`Check again: ${JOBS[j.key]}`} onClick={() => press({ action: 'again', job: j.key })}>Check again</Button>}</span>}>{j.detail}</Line>)}</Card>
    {(saved.length > 0 || good > 0) && <Card padded><Head title="In EventPilot" />{good > 0 && <Line first name="Forms">{count(good, 'form')} correct, read on {day(forms!.at)}</Line>}{saved.map((j, n) => <Line key={j.key} first={!n && !good} name={JOBS[j.key]} state={<Badge color={tone(j)}>{word(j)}</Badge>}>{j.detail}</Line>)}</Card>}
    <Card padded color={open.length ? 'amber' : 'default'}><Head title="Still open" />{open.length ? open.map((o, n) => <Line key={n} wide first={!n} name={o.what} state={o.job ? v.canEdit && <Button variant="teal" disabled={pressing} onClick={() => press({ action: 'again', job: o.job })}>Do it now</Button> : o.href && <Button variant="ghost" href={o.href}>Open</Button>}>{o.who}</Line>) : <Dim>{left.length ? 'Nothing else.' : 'Nothing.'}</Dim>}</Card>
    <Card padded><Head title="From tomorrow" />
      <Line first name="Visits in Google Analytics" state={visits?.sessions ? <Badge color="teal">Confirmed</Badge> : visits?.sessions === 0 ? <Badge color="amber">None yesterday</Badge> : <Badge color="grey">Not known yet</Badge>}>{visits?.sessions ? `${visits.sessions} visits yesterday.` : visits?.sessions === 0 ? 'Google Analytics counted no visits yesterday. Look again tomorrow; if it stays like this, look under Tracking whether Google Analytics is on the website.' : visits?.error ?? 'The figures of a day are complete the day after. Open this page again then.'}</Line>
      <Line name="Daily email" state={now.email.on ? undefined : <Badge color="grey">Switched off</Badge>}>{now.email.on ? `Sent every day at ${now.email.time} (Dubai time) to ${now.email.to.join(', ')}. This website has its own section in it.` : `The daily email of ${v.series.name} is switched off, so nobody gets one. It is switched on at the series page, under Daily summary.`}</Line>
      <Line name="Problems">{now.told.length ? `${now.told.map(p => p.name).join(', ')} ${now.told.length === 1 ? 'is' : 'are'} told when a daily check finds something.` : 'Nobody is told yet. Choose somebody under Access.'}</Line>
      {now.alerts.on && now.alerts.from && <Line name="Traffic alerts">First comparison on {day(now.alerts.from)}.</Line>}</Card>
    <Row><Button variant="solid" href={site}>Open this website</Button><Button variant="ghost" href="/admin/websites/new">Set up another website</Button>{v.canEdit && <Button variant="ghost" disabled={pressing} onClick={() => press({ action: 'reopen' })}>Go through the setup again</Button>}</Row>
  </>
}
