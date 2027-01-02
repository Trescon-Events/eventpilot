'use client'
import { Badge, Button, Card, Select } from '@/app/components/ui'
import { formKey, goodForms, pageKey, type Choices, type FormChoice, type FormsLook } from '@/app/lib/website-admin/setup-flow'
import { Choice, Dim, Head, Line, Link2, Row, Title, count } from './parts'
import type { View } from './useSetup'

/* Step 3: the forms visitors use. Correct ones need nothing; for every other one the person says who takes care of it. */
export default function StepForms({ view, look, value, choose, again, locked }: { view: View; look: FormsLook; value: Choices['forms']; choose: (c: Choices['forms']) => void; again: () => void; locked: boolean }) {
  const { now, series } = view, others = now.team.filter(p => p.id !== view.me.id), good = goodForms(look)
  const faulty = look.forms.filter(f => f.problems.length)
  const set = (key: string, c: FormChoice) => choose({ items: { ...value.items, [key]: c } })
  const answer = (key: string, hidden: boolean, suggestHidden: boolean) => {
    const c = value.items[key], who = others.find(p => p.id === c?.who) ?? others[0], other = c?.do === 'self' && c.who && c.who !== view.me.id ? c.name ?? 'Somebody else' : '', mine = (c?.do === 'self' && !other) || (c?.do === 'team' && c.who === view.me.id)
    return <><Row>
      <Choice disabled={locked} on={mine} onClick={() => set(key, { do: 'self', who: view.me.id, name: view.me.name })}>I’ll do it</Choice>
      {other && <Choice disabled={locked} on onClick={() => undefined}>{other} does it</Choice>}
      {who && <Choice disabled={locked} on={c?.do === 'team' && !mine} onClick={() => set(key, { do: 'team', who: who.id })}>Give it to {who.name}</Choice>}
      {hidden && <Choice disabled={locked} suggested={suggestHidden} on={c?.do === 'hidden'} onClick={() => set(key, { do: 'hidden' })}>It is meant to be hidden</Choice>}</Row>
      {c?.do === 'team' && !mine && who && <Row>{others.length > 1 && <label style={{ fontSize: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>Who gets the task?<Select disabled={locked} value={who.id} onChange={e => set(key, { do: 'team', who: e.target.value })} style={{ width: 'auto', minWidth: 200 }}>{others.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></label>}<Dim>{who.name} gets a task when you put the website live.</Dim></Row>}
      {mine && <Dim>It stays on the list of open points at the end.</Dim>}</>
  }
  const mark = (key: string) => (value.items[key] ? <Badge color="teal">Chosen</Badge> : <Badge color="amber">Needs your choice</Badge>)
  return <>
    <Title sub={`EventPilot opened ${count(look.pages, 'page')} and compared every form with what ${series.name} needs. Visitors see no change from this step.`}>Forms on this website</Title>
    {look.note && <Card padded color="amber"><Dim>{look.note}</Dim></Card>}
    {good.length > 0 && <Card padded>{good.map((f, n) => <Line key={f.id} first={!n} name={f.name} state={<Badge color="teal">Correct</Badge>}>{f.pages.slice(0, 3).join(', ')}{f.pages.length > 3 ? ` and ${f.pages.length - 3} more` : ''}</Line>)}</Card>}
    {!look.forms.length && <Card padded><Dim>No HubSpot form of ours was found on this website.</Dim></Card>}
    {faulty.map(f => <Card key={f.id} padded color="amber"><Head title={f.name} state={mark(formKey(f))} /><Dim>On {f.pages.slice(0, 3).join(', ')}{f.pages.length > 3 ? ` and ${f.pages.length - 3} more pages` : ''}</Dim>
      <ul style={{ margin: '8px 0 0', paddingLeft: 20, listStyle: 'disc', fontSize: 14, lineHeight: 1.6 }}>{f.problems.map((p, n) => <li key={n}><b>{p.title.replace(/[.]$/, '')}.</b> {p.todo}</li>)}</ul>{answer(formKey(f), false, false)}</Card>)}
    {look.hidden.map(p => <Card key={p.path} padded color="amber"><Head title={p.title} state={mark(pageKey(p))} />
      <Dim>{p.form ? 'The form works, but no' : 'This page opens, but no'} page of the website links to it, so visitors can’t find it. {p.expected && 'Pages like this are often sent to people as a link. '}<Link2 href={`https://${series.key}${p.path}`}>Open the page</Link2></Dim>{answer(pageKey(p), true, p.expected)}</Card>)}
    {look.missing.length > 0 && <Card padded><Dim>Not on this website: {look.missing.join(', ')}. That is fine if the event does not need {look.missing.length === 1 ? 'it' : 'them'}.</Dim></Card>}
    <Row><Button variant="ghost" disabled={locked} onClick={again}>Look again</Button><Dim>Use this after something was corrected.</Dim></Row>
  </>
}
