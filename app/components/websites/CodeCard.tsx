'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import { PROTECTED, STATE_WORDS, type CodeView, type Row as Account } from '@/app/lib/website-admin/website-code'
import ConfirmDialog from './ConfirmDialog'
import { Dim, Head, Line, Link2, Row } from './setup/parts'

/* Who may edit the code of a World AI Show website: where the code is, which accounts have access, and whether the protected parts are locked. Shown in the guided setup and under Code access.
   It never holds up the setup. What could not be read is said as such and never shown as "no access". */
const TONE: Record<Account['state'], 'teal' | 'amber' | 'grey'> = { full: 'teal', edit: 'teal', view: 'grey', invited: 'amber', expired: 'amber', none: 'grey' }
type Want = 'edit' | 'view' | 'none'
const parts = PROTECTED.map(p => p.what).join(', ')

export default function CodeCard({ eventId }: { eventId: string }) {
  const [v, setV] = useState<CodeView | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(''), [note, setNote] = useState<{ text: string; good: boolean } | null>(null), [asking, setAsking] = useState<Want | null>(null)
  const url = `/api/events/website-admin/code-access?event_id=${eventId}`
  const load = useCallback(async (again = false) => {
    const r = await fetch(again ? `${url}&again=1` : url).catch(() => null), d = await r?.json().catch(() => null)
    if (r?.ok && d?.where) { setV(d as CodeView); setError('') } else setError(d?.error ?? 'EventPilot did not answer. Try again in a minute.')
  }, [url])
  const mine = v?.access?.rows.find(r => r.shared), invited = mine?.state === 'invited'
  // Also when the person comes back from GitHub or from the mailbox, and now and then while an invitation is open.
  useEffect(() => {
    const t = setTimeout(() => void load(), 0), back = () => { if (document.visibilityState === 'visible') void load() }, every = invited ? setInterval(back, 30_000) : undefined
    document.addEventListener('visibilitychange', back); return () => { clearTimeout(t); clearInterval(every); document.removeEventListener('visibilitychange', back) }
  }, [load, invited])
  async function change(want: Want) {
    setAsking(null); setNote(null); setBusy('change')
    const r = await fetch(url, want === 'none' ? { method: 'DELETE' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: want }) }).catch(() => null), d = await r?.json().catch(() => null)
    setNote({ text: d?.message ?? d?.error ?? 'EventPilot did not answer, so it is not known whether this worked. Press “Look again”.', good: !!r?.ok }); await load(); setBusy('')
  }
  const again = async () => { setBusy('look'); setNote(null); await load(true); setBusy('') }

  const title = 'Who may edit the website’s code', look = <Button variant="ghost" disabled={!!busy} onClick={() => void again()}>{busy === 'look' ? 'Looking…' : 'Look again'}</Button>
  if (!v) return <Card padded><Head title={title} state={error ? <Badge color="amber">Could not be read</Badge> : undefined} />{error ? <><Dim role="alert">{error}</Dim><Row>{look}</Row></> : <Dim role="status">Finding out where the code is and who has access…</Dim>}</Card>

  const a = v.access, state = mine?.state, change_ = v.give && v.can && !!a && state !== 'full'
  const why = v.why === 'off' ? `EventPilot can’t show yet who has access, because its connection to GitHub is missing. ${v.owner} sets it up once, for all websites.` : v.why === 'key' ? `The connection to GitHub no longer accepts EventPilot’s key. ${v.owner} has to paste a new one.` : v.why === 'setup' ? `The connection to GitHub is not set up completely. ${v.owner} has to check it.` : v.why === 'not_allowed' ? `This code is not on the list of websites EventPilot may look at. Ask ${v.owner}.` : v.why ? 'Who has access could not be read just now. That does not mean that nobody has access. Try again in a minute.' : ''
  return (
    <Card padded>
      <Head title={title} state={v.why === 'off' || v.why === 'setup' ? <Badge color="amber">Not connected yet</Badge> : v.where === 'name' ? <Badge color="amber">Name does not fit</Badge> : v.why || v.where !== 'found' ? <Badge color="amber">Could not be read</Badge> : undefined} />
      <Line first name="Where the code is">{v.repo ? <><Link2 href={v.repo.url}>{v.repo.name}</Link2> in GitHub<Dim>What is saved there in “{v.repo.branch}” goes live at once.</Dim></> : v.where === 'unread' ? <>Could not be checked just now.<Dim>Try again in a minute. If it stays like this, ask {v.owner}.</Dim></> : v.where === 'name' ? <>{v.named} in GitHub<Dim>EventPilot does not look after code with this name, so it can’t show who has access. Please don’t rename it: that could disconnect the website. Ask {v.owner}.</Dim></> : <>Could not be found.<Dim>EventPilot is not certain from which place in GitHub this website is published. If a new version was published in the last few minutes, look again. Otherwise ask {v.owner}.</Dim></>}</Line>
      {why && <Dim role="status">{why}</Dim>}
      {a && <>
        {a.rows.map(r => <Line key={r.login} name={r.who} state={<Badge color={TONE[r.state]}>{STATE_WORDS[r.state]}</Badge>}>
          {r.note || (r.who === r.login ? 'A GitHub account. EventPilot does not know whose it is.' : `GitHub account ${r.login}`)}
          {r.shared && r.state === 'invited' && <Dim>Open the mailbox {v.mail} and accept the invitation from GitHub, or sign in to GitHub with that account and <Link2 href={`${v.repo!.url}/invitations`}>accept it here</Link2>. It is valid for 7 days. Until then the account {r.wanted === 'edit' ? 'can’t edit' : 'can’t see'} this website.</Dim>}
          {r.shared && r.state === 'expired' && <Dim>Nobody accepted it within 7 days.{change_ ? ' Send it again.' : ''}</Dim>}
        </Line>)}
        <Line name="Protected parts" state={a.locked ? <Badge color="teal">Locked</Badge> : <Badge color={a.open ? 'red' : 'grey'}>Not locked yet</Badge>}>
          {a.locked ? 'Protected parts are locked.' : a.open ? `The shared account can edit, and nothing is locked. ${!a.private ? `The code is public on the internet, and then GitHub locks nothing. ${v.give && v.can ? 'Take the access away.' : `Tell ${v.owner}.`}` : v.give && v.can ? 'Take the access away, then give it again: the parts are locked first.' : `Tell ${v.owner}.`}` : a.private ? 'They are locked before the shared account may edit.' : 'This code is public on the internet, and GitHub can lock parts of it only when it is private. So the shared account can’t get the right to edit.'}
          {a.locked && !a.passSeen && <Dim>EventPilot can’t see here whether somebody is allowed to pass this lock.</Dim>}
          <Dim>{a.locked ? 'Only accounts with full access can change' : 'These are'}: {parts}. Normal pages are not locked and can still load a tool, so the daily check keeps looking at the tools on the website.</Dim>
        </Line>
        {change_ && <Row>
          {state !== 'edit' && !(invited && mine?.wanted === 'edit') && a.private && <Button variant="teal" disabled={!!busy} onClick={() => setAsking('edit')}>{state === 'expired' ? 'Invite the shared account again' : 'Let the shared account edit'}</Button>}
          {(state === 'none' || state === 'edit') && <Button variant="ghost" disabled={!!busy} onClick={() => setAsking('view')}>Only let it view</Button>}
          {state !== 'none' && <Button variant="ghost" disabled={!!busy} onClick={() => setAsking('none')}>{state === 'invited' || state === 'expired' ? 'Take the invitation back' : 'Take the access away'}</Button>}
        </Row>}
        {v.give && !v.can && <Dim>An approver of this website can change this.</Dim>}
        {!v.give && state !== 'edit' && state !== 'full' && <Dim>The shared account can’t edit this website yet. {v.owner} gives access for now; later it is done here.</Dim>}
      </>}
      <Row>{look}{busy === 'change' && <Dim role="status">Asking GitHub…</Dim>}</Row>
      {note && <p role={note.good ? 'status' : 'alert'} style={{ margin: '10px 0 0', fontSize: 13.5, lineHeight: 1.55, color: note.good ? 'var(--teal-mid)' : 'var(--amber)' }}>{note.text}</p>}
      {error && <Dim role="alert">{error}</Dim>}
      {asking && <ConfirmDialog calm={asking === 'none' ? undefined : 'live'} title={asking === 'edit' ? 'Let the shared account edit this website?' : asking === 'view' ? 'Let the shared account only view this code?' : state === 'invited' || state === 'expired' ? 'Take the invitation back?' : 'Take the access of the shared account away?'}
        effects={asking === 'edit' ? ['First the protected parts are locked. If that does not work, no access is given.', `Then ${v.account} (${v.mail}) can edit the other files of ${v.repo?.name}. What it saves in “${v.repo?.branch}” goes live at once. It can’t make separate copies (branches) or merge.`, ...(state === 'view' ? [] : ['If GitHub sends an invitation, somebody accepts it from that mailbox.'])] : asking === 'view' ? [`${v.account} (${v.mail}) can read the code of ${v.repo?.name}, and change nothing.`] : [`${v.account} (${v.mail}) can no longer open the code of ${v.repo?.name}. That concerns everybody who uses this account.`, 'The website itself stays as it is.']}
        action={asking === 'edit' ? 'Lock, then let it edit' : asking === 'view' ? 'Only let it view' : 'Take it away'} onConfirm={() => void change(asking)} onCancel={() => setAsking(null)} />}
    </Card>)
}
