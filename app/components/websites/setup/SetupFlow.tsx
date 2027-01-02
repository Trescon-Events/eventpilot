'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Card } from '@/app/components/ui'
import { blocker, PARTS, plan, SETTLED, STEPS, ticket, undone, type PartKey } from '@/app/lib/website-admin/setup-flow'
import ConfirmDialog from '../ConfirmDialog'
import { Dim, Reading } from './parts'
import StepWebsite, { ready, type WebsiteForm } from './StepWebsite'
import StepCookies from './StepCookies'
import StepForms from './StepForms'
import StepGoogle from './StepGoogle'
import { StepAds, StepPeople } from './StepAdsPeople'
import { Finish, Progress, Summary } from './StepLaunch'
import { useSetup, type Setup, type View, type WebsiteLook } from './useSetup'

/* The guided setup of one website: a bar that stays at the top, one step at a time, and Back / Continue at the bottom. Everything is saved on the server, so it can be left and continued, also by somebody else. */
type LookPart = 'cookies' | 'forms' | 'google' | 'ads'
const LOOKS: LookPart[] = ['cookies', 'forms', 'google', 'ads'], WHAT: Record<LookPart, string> = { cookies: 'Reading which tools are on the website…', forms: 'Opening every page to find the forms. This takes up to a minute.', google: 'Reading every page the way Google does. This takes about a minute.', ads: 'Asking Google Ads…' }

export default function SetupFlow({ eventId }: { eventId: string }) {
  const setup = useSetup(eventId)
  if (setup.fatal) return <div style={{ padding: 24, maxWidth: 1000 }}><Card padded><Dim role="alert">{setup.fatal}</Dim><div style={{ marginTop: 12 }}><Button variant="ghost" href="/admin/websites/new">Back to the list</Button></div></Card></div>
  if (!setup.view) return <div style={{ padding: 24 }}><Card padded><Dim role="status">Loading…</Dim></Card></div>
  return <Flow setup={setup} first={setup.view} />
}

function Flow({ setup, first }: { setup: Setup; first: View }) {
  const router = useRouter(), view = setup.view!, { state, now } = view, { send, choose, settle, note, setNote } = setup, choices = setup.choices!
  const [at, setAt] = useState(first.state?.step ?? 1), [busy, setBusy] = useState(''), [errors, setErrors] = useState<Partial<Record<LookPart, string>>>({}), [agree, setAgree] = useState(''), [stopping, setStopping] = useState(false), [sent, setSent] = useState(false)
  const [form, setForm] = useState<WebsiteForm>({ link: first.first.link, place: first.first.place, country: first.first.country, googlePlace: first.first.googlePlace || first.first.place_suggested }), [look, setLook] = useState<WebsiteLook | null>(null)
  const reading = useRef(false), top = useRef<HTMLDivElement>(null)
  const launched = !!state?.launch, done = !!state?.done, complete = done && !undone(state?.launch?.jobs ?? []).length, far = launched ? 7 : Math.max(state?.step ?? 1, 1), step = launched ? 7 : Math.min(at, far), locked = !view.canEdit || launched, part = step >= 2 && step <= 6 ? PARTS[step - 2] : null

  // EventPilot reads ahead, one thing after the other, so that most steps are ready when the person gets there.
  const missing = state && !launched && view.canEdit ? LOOKS.find(p => (!state.looks[p] || view.old.includes(p)) && !errors[p]) : undefined
  const read = async (p: LookPart) => { const r = await send({ action: 'look', part: p }); setErrors(e => ({ ...e, [p]: r.ok ? '' : r.data.error ?? 'The website could not be read.' })) }
  useEffect(() => {
    if (!missing || reading.current) return
    reading.current = true
    void read(missing).finally(() => { reading.current = false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, state?.looks])
  const again = async (p: LookPart) => { setBusy('look'); setErrors(e => ({ ...e, [p]: '' })); await read(p); setBusy('') }

  useEffect(() => { if (launched) window.scrollTo({ top: 0 }) }, [launched, done])
  const go = (n: number) => { setAt(n); setAgree(''); setNote(''); window.scrollTo({ top: 0 }); setTimeout(() => top.current?.querySelector<HTMLElement>('[data-step-title]')?.focus({ preventScroll: true }), 50) }
  const own = { looks: state?.looks ?? {}, choices }, firstBlock = PARTS.map(p => blocker(p, own, now)).find(Boolean) ?? ''
  // The tick belongs to exactly this list. Whatever changes it, here or by somebody else, takes the tick away.
  const list = state && step === 7 ? ticket({ ...own, stamps: state.stamps, tasks: state.tasks, doers: state.doers }, now, view.me.name) : '', agreed = !!agree && agree === list
  // Everything chosen is live already: the button only looks at the website once more, and says so.
  const checkOnly = !!state && step === 7 && !launched && plan({ ...own, tasks: state.tasks, doers: state.doers }, now, view.me.name).every(l => !l.changes.length)
  const rereading = step === 7 && !launched ? LOOKS.filter(p => !state?.looks[p] || view.old.includes(p)) : []
  const why = rereading.length ? 'EventPilot is still reading the website.' : step === 1 ? ready(form, look, view.event.venue) : part ? blocker(part, own, now) : firstBlock || (agreed ? '' : agree ? 'The list has changed since you ticked the box. Look at it again.' : 'Tick the box when you have checked the list.')

  async function next() {
    setNote('')
    if (step === 1) {
      if (!view.canEdit && state) return go(2)
      setBusy('next')
      if (!view.canEdit) {      // an editor asks; an approver continues from here
        const r = await fetch('/api/events/website-admin/new-website', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series: view.series.key, action: 'submit', event_id: view.event.id, link: form.link, place: form.place, country: form.country, google_place: form.googlePlace }) }).catch(() => null), d = await r?.json().catch(() => null)
        setBusy(''); if (r?.ok) setSent(true); else setNote(d?.error ?? 'That did not work. Try again.'); return
      }
      const r = await send({ action: 'website', link: form.link, place: form.place, country: form.country, google_place: form.googlePlace }); setBusy('')
      if (r.ok) go(2); else setNote(r.data.error ?? 'That did not work. Try again.')
      return
    }
    if (locked) { if (step < far) go(step + 1); return }
    setBusy('next')
    if (part) {
      const ok = await settle(part, choices[part]), r = ok ? await send({ action: 'step', step: step + 1 }) : null; setBusy('')
      if (r?.ok) go(step + 1); else if (r) setNote(r.data.error ?? 'That did not work. Try again.')
      return
    }
    const r = await send({ action: 'launch', seen: list }); setBusy('')
    if (r.ok) { window.scrollTo({ top: 0 }); return }
    setAgree(''); if (r.data.moved) await setup.load()
    if (r.data.step) go(r.data.step)
    setNote(r.data.error ?? 'That did not work. Try again.')
  }
  /** Ticking: what is shown is saved first, so that the list that was ticked is the one that goes live. */
  async function tick(on: boolean) {
    setNote(''); if (!on) return setAgree('')
    if (setup.unsaved || PARTS.some(p => !state!.choices[p])) { setBusy('next'); for (const p of PARTS) if (!(await settle(p, choices[p]))) { setBusy(''); return } setBusy(''); setNote('Saved. Now tick the box.'); return }
    setAgree(list)
  }
  async function saveOnly() { setNote(''); setBusy('next'); const r = await send({ action: 'website', only: true, link: form.link, place: form.place, country: form.country, google_place: form.googlePlace }); setBusy(''); if (r.ok) router.push('/admin/websites/all'); else setNote(r.data.error ?? 'That did not work. Try again.') }
  async function stop() { setStopping(false); setBusy('stop'); const r = await send({ action: 'cancel' }); setBusy(''); if (r.ok) router.push('/admin/websites/new'); else setNote(r.data.error ?? 'That did not work. Try again.') }

  const jobs = state?.launch?.jobs ?? [], open = undone(jobs).length, pct = complete ? 100 : Math.round((100 * (far - 1 + (jobs.length ? (jobs.filter(j => SETTLED.includes(j.state)).length - open) / jobs.length : 0))) / 7)
  const waiting = (p: PartKey) => (p !== 'people' && !state?.looks[p] ? <Reading what={view.canEdit ? WHAT[p] : 'This has not been read yet.'} error={errors[p]} again={() => void again(p)} /> : null)
  const body = () => {
    if (sent) return <Card padded><h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>Your request is sent</h2><Dim>An approver of {view.series.name} ({now.approvers.map(p => p.name).join(', ') || 'an administrator'}) opens it under Set up a website and continues from here.</Dim><div style={{ marginTop: 12 }}><Button variant="ghost" href="/admin/websites/new">Back to the list</Button></div></Card>
    if (done) return <Finish setup={setup} />
    if (launched) return <Progress setup={setup} />
    if (step === 1) return <StepWebsite setup={setup} form={form} setForm={setForm} look={look} setLook={setLook} locked={!view.canEdit && !!state} />
    if (step === 7) return <Summary setup={setup} choices={choices} go={go} agree={agreed} setAgree={x => void tick(x)} locked={locked || !!busy} reading={rereading} errors={errors} again={p => void again(p)} />
    const l = state!.looks
    if (part === 'cookies') return <><StepCookies view={view} look={l.cookies} value={choices.cookies} choose={c => choose('cookies', c)} locked={locked} />{waiting('cookies')}</>
    if (part === 'forms') return l.forms ? <StepForms view={view} look={l.forms} value={choices.forms} choose={c => choose('forms', c)} again={() => void again('forms')} locked={locked || !!busy} /> : waiting('forms')
    if (part === 'google') return l.google ? <StepGoogle view={view} look={l.google} value={choices.google} choose={c => choose('google', c)} again={() => void again('google')} locked={locked || !!busy} /> : waiting('google')
    if (part === 'ads') return l.ads ? <StepAds view={view} look={l.ads} value={choices.ads} choose={c => choose('ads', c)} locked={locked} /> : waiting('ads')
    return <StepPeople view={view} value={choices.people} choose={c => choose('people', c)} locked={locked} />
  }
  const wide: React.CSSProperties = { maxWidth: 1000, margin: '0 auto', width: '100%' }, place = now.details?.place ?? form.place
  return (
    <div ref={top} style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 54px)' }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 30, background: 'var(--sidebar-bg)', borderBottom: '1px solid var(--border)', padding: '14px 24px 12px' }}><div style={{ ...wide, display: 'grid', gap: 9 }}>
        <div style={{ display: 'flex', gap: '4px 14px', alignItems: 'center', flexWrap: 'wrap' }}><h1 style={{ margin: 0, fontSize: 17, fontWeight: 800, flex: '1 1 260px' }}>{complete ? '' : 'Setting up '}{view.series.name} {place}</h1>
          {!done && setup.others.length > 0 && <span role="status" style={{ fontSize: 13, color: 'var(--amber)' }}>{setup.others.join(' and ')} {setup.others.length > 1 ? 'are' : 'is'} also working on this setup</span>}
          {(state || now.inSetup) && !launched && view.canEdit && <button type="button" onClick={() => setStopping(true)} disabled={!!busy} style={{ background: 'none', border: 0, color: 'var(--ink3)', textDecoration: 'underline', fontSize: 13, cursor: 'pointer', padding: 4 }}>Stop this setup</button>}</div>
        <div role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} style={{ height: 8, borderRadius: 4, background: 'var(--border)', overflow: 'hidden' }}><div style={{ height: 8, width: `${pct}%`, background: 'var(--teal-mid)', transition: 'width .3s' }} /></div>
        <nav aria-label="Steps" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{STEPS.map((s, i) => { const n = i + 1, here = n === step && !complete, past = launched ? n < 7 || complete : n < far && !here; return <button key={s.key} type="button" disabled={launched || n > far || !!busy} aria-current={here ? 'step' : undefined} onClick={() => go(n)} className={`tbtn tbtn-${here ? 'teal' : 'ghost'}`} style={{ fontSize: 12.5, padding: '8px 10px', flex: '1 1 auto', justifyContent: 'center', ...(here ? { borderColor: 'var(--teal-mid)', color: 'var(--ink)' } : {}), ...(past || here ? { opacity: 1 } : {}) }}>{past ? '✓' : `${n}.`} {s.name}</button> })}</nav>
      </div></div>
      <div style={{ flex: 1, padding: '22px 24px 32px' }}><div style={{ ...wide, display: 'grid', gap: 14 }}>{body()}</div></div>
      {!launched && !sent && <div style={{ position: 'sticky', bottom: 0, zIndex: 30, background: 'var(--sidebar-bg)', borderTop: '1px solid var(--border)', padding: '12px 24px' }}><div style={{ ...wide, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        {step === 1 ? <Button variant="ghost" href="/admin/websites/new">Back</Button> : <Button variant="ghost" disabled={!!busy} onClick={() => go(step - 1)}>Back</Button>}
        <span aria-live="polite" style={{ flex: '1 1 200px', fontSize: 13.5, color: note ? 'var(--amber)' : 'var(--ink2)' }}>{note || (busy === 'next' ? step === 1 ? 'Checking and saving…' : 'Saving…' : !view.canEdit ? state ? 'You can look at every step. An approver does the setup.' : why || 'An approver gets your request and continues.' : why || (setup.saving ? 'Saving…' : state ? 'Saved as you go. You can leave and come back.' : 'Nothing is saved yet.'))}</span>
        {step === 1 && view.canEdit && view.registered && !now.inSetup && !state && <Button variant="ghost" disabled={!!busy || !!why} onClick={() => void saveOnly()}>Save and close</Button>}
        {!(locked && state && step >= far) && <Button variant="solid" disabled={!!busy || (!!why && !(locked && state))} onClick={() => void next()}>{step === 7 ? checkOnly && !rereading.length ? 'Check again' : 'Put it live' : !view.canEdit && !state ? 'Send to an approver' : `Continue to ${STEPS[step].name}`}</Button>}
      </div></div>}
      {stopping && <ConfirmDialog title={`Stop the setup of ${view.series.name} ${place}?`} effects={state?.prior ? ['The new choices in these steps are dropped.', 'The result of the last setup stays, with everything that is live now.'] : now.inSetup ? ['Your choices in these steps are deleted.', 'The website leaves EventPilot. You can set it up again at any time.', 'Nothing changes on the website itself.'] : ['Your choices in these steps are deleted.', 'The website stays in EventPilot, with everything that is live now.']} action="Stop the setup" onConfirm={() => void stop()} onCancel={() => setStopping(false)} />}
    </div>)
}
