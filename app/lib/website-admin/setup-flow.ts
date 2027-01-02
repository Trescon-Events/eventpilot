import type { Consent, TagType } from './tracking'
import type { SeoOverrides } from './seo-overrides'
import type { EventFacts } from './site-setup'

/* The guided setup of a website ("Set up a website"): seven steps, one at a time, saved on the server as the person goes. Pure rules, shared by the screen and the server; storage is setup-store.ts, reading
   the website is setup-look.ts, and putting it live is setup-launch.ts. Nothing on the website changes before the last step. */

export const STEPS = [
  { key: 'website', name: 'Website' }, { key: 'cookies', name: 'Cookies' }, { key: 'forms', name: 'Forms' }, { key: 'google', name: 'Google' }, { key: 'ads', name: 'Ads' }, { key: 'people', name: 'People' }, { key: 'launch', name: 'Go live' },
] as const
export type StepKey = (typeof STEPS)[number]['key']
export type PartKey = 'cookies' | 'forms' | 'google' | 'ads' | 'people'
export const PARTS: PartKey[] = ['cookies', 'forms', 'google', 'ads', 'people']

/* ---- what EventPilot found ---- */
export type Tool = { key: string; type: TagType; id: string; label: string; purpose: string; consent: Consent; status: 'live' | 'series' | 'ask'; direct?: boolean }      // direct = written straight into the page, so it runs before a visitor has agreed
export type CookiesLook = { at: string; tools: Tool[]; note: string }
export type FormLine = { id: string; name: string; pages: string[]; problems: { title: string; todo: string }[] }
export type HiddenPage = { path: string; title: string; form: string | null; expected: boolean }      // expected = the kind of page that is usually sent as a link (onboarding)
export type FormsLook = { at: string; pages: number; forms: FormLine[]; hidden: HiddenPage[]; missing: string[]; note: string }
export type TitleFix = { path: string; now: string; title: string }
export type OldAddress = { from: string; why: string; to: string }
export type GoogleLook = { at: string; pages: number; ownEvent: boolean; ownOrg: boolean; titles: TitleFix[]; old: OldAddress[]; paths: string[]; note: string }
export type AdsLook = { at: string; account: string; readable: boolean; why: string }
export type Looks = { cookies?: CookiesLook; forms?: FormsLook; google?: GoogleLook; ads?: AdsLook }

/* ---- what the person chose ---- */
export type FormChoice = { do: 'self' | 'team' | 'hidden'; who?: string; name?: string }      // who = the person's id; name only for 'self': whoever finishes the setup later must not get it
export type GoogleKey = 'event' | 'org' | 'titles' | 'old'
export type Choices = {
  cookies: { tools: Record<string, 'allow' | 'remove'> }
  forms: { items: Record<string, FormChoice> }
  google: { items: Partial<Record<GoogleKey, 'use' | 'later'>>; titles: Record<string, string>; old: Record<string, string> }
  ads: { use: boolean; prefix: string }
  people: { alerts: boolean }
}
export type Stamp = { rev: number; by: string; byId: string | null; at: string }

/* ---- putting it live ---- */
export const JOBS = {
  catchUp: 'Changes since the last check', banner: 'Cookie banner', tools: 'List of approved tools', google: 'Google details', ads: 'Campaign names', alerts: 'Traffic alerts', tasks: 'Tasks', join: 'Daily checks',
  seeBanner: 'Cookie banner on the pages', seeTools: 'Tools on the home page', seeGoogle: 'Google details on the website', start: 'Starting point for changes',
} as const
export type JobKey = keyof typeof JOBS
/** done = finished now; same = it already was like this; open = looked at, and a person has something to do; late = not seen on the website in time; skipped = left for later by a person; auto = the daily check does it by itself. */
export type JobState = 'todo' | 'running' | 'waiting' | 'done' | 'same' | 'open' | 'late' | 'blocked' | 'failed' | 'skipped' | 'auto'
/** A choice that turned out to be impossible after the launch began: only this choice can then still be corrected. */
export type Fix = { part: 'google'; keys: string[] } | { part: 'forms'; keys: string[] }
export type Job = { key: JobKey; state: JobState; detail: string; at: string | null; since: string | null; block?: { id: string; by: string; at: string }; fix?: Fix }
export const SETTLED: JobState[] = ['done', 'same', 'open', 'late', 'skipped', 'auto']
/** Proofs that read the live website. Everything else is a setting that EventPilot saved. */
export const PROOFS: JobKey[] = ['seeBanner', 'seeTools', 'seeGoogle']
/** Rows under "Checking the live website". */
export const LIVE_ROWS: JobKey[] = [...PROOFS, 'start']
/** What keeps a website from being called "set up": a proof that was not seen, or a setting somebody left for later. */
export const undone = (jobs: Job[]) => jobs.filter(j => (PROOFS.includes(j.key) ? j.state !== 'done' : ['skipped', 'late', 'open'].includes(j.state)))
export function headline(site: string, jobs: Job[]): string {
  const left = undone(jobs), is = (k: JobKey) => left.find(j => j.key === k); if (!left.length) return `${site} is set up`
  return `Almost done: ${is('seeBanner') ? 'the cookie banner is not visible yet' : is('seeTools') ? 'the tools on the home page need a look' : is('seeGoogle') ? 'the Google details are not visible yet' : left.length === 1 ? `“${JOBS[left[0].key]}” was left for later` : `${left.length} points were left for later`}`
}
/** The website follows 5 to 10 minutes after publishing. After this long something is wrong, and waiting longer does not help. */
export const WAIT_LIMIT_MS = 20 * 60_000
/** A step that was started and never finished (the page was closed, the server restarted) may be started again after this. The longest step takes about 90 seconds. */
export const RUNNING_MS = 150_000
export const canStart = (j: Job, now: number) => !SETTLED.includes(j.state) && !(j.state === 'running' && !!j.at && now - Date.parse(j.at) < RUNNING_MS)
export const tooLate = (since: string | null, now: number) => !!since && now - Date.parse(since) >= WAIT_LIMIT_MS
/** The step to work on next. A failed or blocked one stops the rest until a person decides. */
export const nextJob = (jobs: Job[]) => jobs.find(j => !SETTLED.includes(j.state)) ?? null

export type SetupState = {
  v: 1; step: number; startedBy: string; startedAt: string
  looks: Looks; choices: Partial<Choices>; stamps: Partial<Record<PartKey, Stamp>>
  launch: null | { at: string; by: string; jobs: Job[] }; done: null | { at: string; by: string }; tasks: Record<string, string>; doers?: Record<string, string>      // doers = who got each task when it was created
  prior?: Pick<SetupState, 'looks' | 'choices' | 'launch' | 'done'>      // the last finished run, while the steps are gone through again: it stays true until the new one goes live
}
/** Finished = the last page was reached and everything was seen on the live website. */
export const finished = (s: Pick<SetupState, 'done' | 'launch'>) => !!s.done && !undone(s.launch?.jobs ?? []).some(j => PROOFS.includes(j.key))
/** What EventPilot read is used for a day. After that it is read again before anything goes live. */
export const LOOK_LASTS_MS = 86_400_000
export const oldLooks = (l: Looks, now: number) => (['cookies', 'forms', 'google', 'ads'] as const).filter(p => !!l[p] && now - Date.parse(l[p]!.at) >= LOOK_LASTS_MS)

/* ---- what is live now, read fresh every time ---- */
export type Now = {
  details: { link: string; place: string; country: string; googlePlace: string } | null
  banner: { on: boolean; since: string | null }; tools: { type: TagType; id: string; label: string; consent: Consent }[] | null
  seo: { event: boolean; org: boolean; titles: string[]; redirects: string[] }; facts: EventFacts | null; factsWhy: string; org: SeoOverrides['organization']
  ads: { prefix: string; account: string; others: { name: string; prefix: string }[]; suggested: string; connected: boolean }
  alerts: { saved: boolean; on: boolean; from: string | null }
  baseline: string | null; inSetup: boolean; email: { on: boolean; to: string[]; time: string }      // email = the daily email of the series, as it is set now
  approvers: Person[]; told: Person[]; team: Person[]
}
export type Person = { id: string; name: string }

const words = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/* ---- forms ---- */
export const formKey = (f: FormLine) => `form:${f.id}`
export const pageKey = (p: HiddenPage) => `page:${p.path}`
/** Forms that need nothing. One that is only on unlinked pages has its own question, so it is not counted here as well. */
export const goodForms = (l: FormsLook) => { const unlinked = new Set(l.hidden.map(p => p.path)); return l.forms.filter(f => !f.problems.length && !(f.pages.length && f.pages.every(p => unlinked.has(p)))) }
/** Everything under Forms a person has to decide on. */
export const formItems = (l: FormsLook) => [...l.forms.filter(f => f.problems.length).map(f => ({ key: formKey(f), title: f.name, hidden: false, suggest: null as FormChoice['do'] | null })), ...l.hidden.map(p => ({ key: pageKey(p), title: p.title, hidden: true, suggest: p.expected ? 'hidden' as const : null }))]

/** Tools the web team has to take off the website; each becomes a task. */
export const toolKey = (key: string) => `tool:${key}`
export const toRemove = (s: Pick<SetupState, 'looks' | 'choices'>) => (s.looks.cookies?.tools ?? []).filter(t => s.choices.cookies?.tools[t.key] === 'remove')
/** Approved tools that run before a visitor has agreed, because they are written straight into the page. */
export const tooEarly = (s: Pick<SetupState, 'looks' | 'choices'>) => (s.looks.cookies?.tools ?? []).filter(t => t.direct && s.choices.cookies?.tools[t.key] !== 'remove')
/** Who gets that task: the person who puts the website live when they look after it, otherwise the first one who does. */
export const remover = (now: Now, name: string): Person | null => now.team.find(p => p.name === name) ?? now.team[0] ?? null

/* ---- Google ---- */
export const googleItems = (l: GoogleLook, now: Now): GoogleKey[] => [
  ...(!now.seo.event && !l.ownEvent && now.facts ? ['event' as const] : []), ...(!now.seo.org && !l.ownOrg && now.org ? ['org' as const] : []), ...(l.titles.length ? ['titles' as const] : []), ...(l.old.length ? ['old' as const] : []),
]
export const titleOf = (t: TitleFix, c?: Choices['google']) => (c?.titles[t.path] ?? t.title).trim()
export const targetOf = (o: OldAddress, c?: Choices['google']) => (c?.old[o.from] ?? o.to).trim()

/** One address counts once, with or without the last "/". */
export const sameAddress = (p: string) => p.replace(/(.)\/$/, '$1')

/* ---- ads ---- */
export const PREFIX_RE = /^[A-Z0-9][A-Z0-9_-]{2,39}$/
const TWO_LETTERS: Record<string, string> = { UAE: 'AE', UK: 'GB', USA: 'US' }
/** 'Indonesia' -> 'ID', from the browser's and server's own list of country names. */
export function countryCode(country: string): string {
  if (TWO_LETTERS[country]) return TWO_LETTERS[country]
  const names = new Intl.DisplayNames(['en'], { type: 'region' }), A = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], same = country.toLowerCase()
  // Old codes (VD for Vietnam) turn into the current one and are skipped.
  for (const a of A) for (const b of A) { const code = a + b; try { if (names.of(code)?.toLowerCase() === same && new Intl.Locale(`und-${code}`).region === code) return code } catch { /* not a code */ } }
  return ''
}
/** Two websites must never count each other's campaigns, so no start of a name may be the beginning of another one. The start for the whole series (WAIS) is not in `taken`. */
export const clash = (prefix: string, taken: { name: string; prefix: string }[]) => taken.find(t => t.prefix && (t.prefix.toUpperCase().startsWith(prefix.toUpperCase()) || prefix.toUpperCase().startsWith(t.prefix.toUpperCase()))) ?? null
export function suggestPrefix(short: string, place: string, country: string, taken: { name: string; prefix: string }[]): string {
  const word = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  const code = countryCode(country), tries = [code && `${short}_${code}`, `${short}_${word(place)}`, code && `${short}_${word(place)}_${code}`].filter((x): x is string => !!x && PREFIX_RE.test(x))
  return tries.find(t => !clash(t, taken)) ?? ''
}

/* ---- may the person continue? ---- */
/** Why "Continue" is not possible yet, in the person's words; '' = go on. The server checks the same before anything goes live. */
export function blocker(part: PartKey, s: Pick<SetupState, 'looks' | 'choices'>, now: Now): string {
  const c = s.choices, l = s.looks
  if (part === 'cookies') {
    if (!l.cookies) return 'EventPilot is still reading the website.'
    const open = l.cookies.tools.filter(t => t.status === 'ask' && !c.cookies?.tools[t.key])
    if (open.length) return `Choose what to do with ${open.length === 1 ? open[0].label : words(open.length, 'tool')}.`
    return toRemove(s).length && !now.team.length ? 'Nobody looks after this website yet, so nobody can get the task to remove a tool. Add an approver under Access of the series page first.' : ''
  }
  if (part === 'forms') {
    if (!l.forms) return 'EventPilot is still opening every page.'
    const open = formItems(l.forms).filter(i => !c.forms?.items[i.key])
    if (open.length) return open.length === 1 ? `Choose what to do with “${open[0].title}”.` : `${open.length} still need your choice.`
    const nobody = formItems(l.forms).find(i => { const x = c.forms!.items[i.key]; return x.do === 'team' && !now.team.some(p => p.id === x.who) })
    return nobody ? `Choose who gets the task for “${nobody.title}”. The person chosen before no longer looks after this website.` : ''
  }
  if (part === 'google') {
    if (!l.google) return 'EventPilot is still reading what Google sees.'
    const items = googleItems(l.google, now), open = items.filter(i => !c.google?.items[i])
    if (open.length) return open.length === 1 ? 'One suggestion still needs your choice.' : `${open.length} suggestions still need your choice.`
    if (c.google?.items.titles === 'use' && l.google.titles.some(t => titleOf(t, c.google).length < 5)) return 'One of the new titles is empty.'
    const same = l.google.titles.map(t => titleOf(t, c.google).toLowerCase())
    if (c.google?.items.titles === 'use' && new Set(same).size !== same.length) return 'Two of the new titles are the same.'
    return c.google?.items.old === 'use' && l.google.old.some(o => !targetOf(o, c.google)) ? 'Choose a page for every old address.' : ''
  }
  if (part === 'ads') {
    if (!c.ads) return 'Enter how the campaign names start, or leave ads for later.'
    if (!c.ads.use) return ''
    if (!PREFIX_RE.test(c.ads.prefix)) return 'Use 3 to 40 capital letters, numbers or _, for example WAIS_ID.'
    const other = clash(c.ads.prefix, now.ads.others)
    return other ? `${other.name} uses ${other.prefix}, so the campaigns would be mixed up. Choose another start.` : ''
  }
  return c.people ? '' : 'Choose whether traffic alerts are on.'
}

/* ---- the summary: only what will really change ---- */
export type PlanLine = { step: number; name: string; now: string[]; changes: string[]; later: string[] }
export function plan(s: Pick<SetupState, 'looks' | 'choices' | 'tasks' | 'doers'>, now: Now, me = ''): PlanLine[] {
  const { looks: l, choices: c } = s, line = (step: number, name: string): PlanLine => ({ step, name, now: [], changes: [], later: [] }), out: PlanLine[] = []
  const site = line(1, 'Website'); const daily = `the daily checks${now.email.on ? ' and the daily email' : ''}`; if (now.inSetup) site.changes.push(`Joins ${daily}`); else site.now.push(`Already in ${daily}`); out.push(site)
  const ck = line(2, 'Cookie banner and tools'), add = newTools(s, now).length
  if (now.banner.on) ck.now.push('The banner is already on'); else ck.changes.push('The banner appears on every page')
  if (add) ck.changes.push(now.tools ? `${words(add, 'tool')} added to the approved list` : `${words(add, 'tool')} approved`); else ck.now.push('The approved list is already complete')
  for (const t of toRemove(s)) ck[s.tasks[toolKey(t.key)] ? 'now' : 'changes'].push(`Task for ${s.doers?.[toolKey(t.key)] ?? remover(now, me)?.name ?? 'the web team'}: remove ${t.label}`)
  out.push(ck)
  const fm = line(3, 'Forms'); if (l.forms) { const good = goodForms(l.forms).length; if (good) fm.now.push(`${words(good, 'form')} correct`)
    for (const i of formItems(l.forms)) { const x = c.forms?.items[i.key]; if (x?.do === 'team') fm[s.tasks[i.key] ? 'now' : 'changes'].push(`Task for ${s.doers?.[i.key] ?? now.team.find(p => p.id === x.who)?.name ?? 'the web team'}: ${i.title}`); else if (x?.do === 'self') fm.later.push(x.name && x.name !== me ? `${x.name} looks after: ${i.title}` : `You look after: ${i.title}`); else if (x?.do === 'hidden') fm.now.push(`${i.title} stays hidden`) } }
  out.push(fm)
  const g = line(4, 'Google'); if (now.seo.event || l.google?.ownEvent) g.now.push('Google already knows the event'); if (now.seo.org || l.google?.ownOrg) g.now.push('Google already knows the brand behind the website')
  if (l.google) for (const k of googleItems(l.google, now)) { const text = { event: 'Event details for Google', org: 'The brand behind this website, for Google', titles: `New titles for ${words(l.google.titles.length, 'page')}`, old: `${words(l.google.old.length, 'old address leads', 'old addresses lead')} to the right page` }[k]; if (c.google?.items[k] === 'use') g.changes.push(text); else g.later.push(`Left for later: ${text[0].toLowerCase()}${text.slice(1)}`) }
  out.push(g)
  const a = line(5, 'Ads'); if (!c.ads?.use) a[now.ads.prefix ? 'now' : 'later'].push(now.ads.prefix ? `Campaign names start with ${now.ads.prefix}` : 'Campaign names are left for later'); else if (c.ads.prefix === now.ads.prefix) a.now.push(`Campaign names already start with ${now.ads.prefix}`); else a.changes.push(`Campaign names start with ${c.ads.prefix}`)
  out.push(a)
  const p = line(6, 'Alerts and people'), on = !!c.people?.alerts; if (now.alerts.saved && now.alerts.on === on) p.now.push(`Traffic alerts are already ${on ? 'on' : 'off'}`); else p.changes.push(on ? 'Traffic alerts on' : 'Traffic alerts stay off, and nobody is reminded'); out.push(p)
  return out
}
export const newTools = (s: Pick<SetupState, 'looks' | 'choices'>, now: Now) => (s.looks.cookies?.tools ?? []).filter(t => !(now.tools ?? []).some(x => x.type === t.type && x.id === t.id) && (t.status !== 'ask' || s.choices.cookies?.tools[t.key] === 'allow'))

/** Exactly what the person saw when they ticked the box. Anything another person changes, and anything read again, makes it different, and the tick no longer counts. */
export const ticket = (s: Pick<SetupState, 'looks' | 'choices' | 'tasks' | 'doers' | 'stamps'>, now: Now, me: string) => JSON.stringify([PARTS.map(p => s.stamps[p]?.rev ?? 0), (['cookies', 'forms', 'google', 'ads'] as const).map(p => s.looks[p]?.at ?? ''), plan(s, now, me)])

/** The work that is left, in order. Settings first, then the checks of the live website, the starting point last: taken earlier, EventPilot would report its own changes the next day. So it is also taken
    again on a website that had one, when this setup changes what the pages say. */
export function jobsFor(s: Pick<SetupState, 'looks' | 'choices' | 'tasks'>, now: Now): Job[] {
  const c = s.choices, g = Object.values(c.google?.items ?? {}).includes('use') && !!s.looks.google && googleItems(s.looks.google, now).some(k => c.google!.items[k] === 'use')
  // The setup changes the pages itself, so the starting point is taken again. What others changed since the last daily check is looked at first, otherwise nobody would ever hear of it.
  const start = !now.baseline || !now.banner.on || g
  const keys: JobKey[] = [
    ...(start && now.baseline ? ['catchUp' as const] : []),
    ...(!now.banner.on ? ['banner' as const] : []), ...(!now.tools || newTools(s, now).length ? ['tools' as const] : []), ...(g ? ['google' as const] : []), ...(c.ads?.use && c.ads.prefix !== now.ads.prefix ? ['ads' as const] : []),
    ...(!now.alerts.saved || now.alerts.on !== !!c.people?.alerts ? ['alerts' as const] : []), ...(toRemove(s).some(t => !s.tasks[toolKey(t.key)]) || Object.entries(c.forms?.items ?? {}).some(([k, x]) => x.do === 'team' && !s.tasks[k]) ? ['tasks' as const] : []), ...(now.inSetup ? ['join' as const] : []),
    'seeBanner', 'seeTools', ...(g || now.seo.event || now.seo.org || now.seo.titles.length || now.seo.redirects.length ? ['seeGoogle' as const] : []), ...(start ? ['start' as const] : []),
  ]
  return keys.map(key => ({ key, state: 'todo', detail: '', at: null, since: null }))
}

/* ---- the last page ---- */
export type OpenPoint = { what: string; who: string; href?: string; job?: JobKey }      // job = left for later, can be done from the last page
export function openPoints(s: SetupState, now: Now, site: string): OpenPoint[] {
  const { looks: l, choices: c } = s, out: OpenPoint[] = [], me = s.done?.by ?? s.launch?.by ?? '', team = (id?: string) => now.team.find(p => p.id === id)?.name ?? 'The web team'
  for (const j of undone(s.launch?.jobs ?? [])) if (!PROOFS.includes(j.key)) out.push({ what: `${JOBS[j.key]}${j.detail ? `: ${j.detail}` : ''}`, who: `${me}, left for later`, job: j.key })      // proofs have a row of their own on the last page
  for (const t of toRemove(s)) out.push({ what: `Remove ${t.label} from the website`, who: `${s.doers?.[toolKey(t.key)] ?? remover(now, s.launch?.by ?? '')?.name ?? 'The web team'}${s.tasks[toolKey(t.key)] ? ', task created' : ''}`, href: `${site}/tracking` })
  for (const t of tooEarly(s)) out.push({ what: `${t.label} is written straight into the page, so it runs before a visitor has agreed. It should be moved into Tag Manager.`, who: remover(now, s.launch?.by ?? '')?.name ?? 'An administrator', href: `${site}/tracking` })
  if (l.forms) for (const i of formItems(l.forms)) { const x = c.forms?.items[i.key]; if (x && x.do !== 'hidden') out.push({ what: i.hidden ? `Add a link to “${i.title}”` : `Correct the form “${i.title}”`, who: x.do === 'team' ? `${s.doers?.[i.key] ?? team(x.who)}${s.tasks[i.key] ? ', task created' : ''}` : x.name ?? me, href: `${site}/forms` }) }
  if (l.google) for (const k of googleItems(l.google, now)) if (c.google?.items[k] !== 'use') out.push({ what: { event: 'Event details for Google', org: 'Tell Google the brand behind this website', titles: 'Pages with the same title', old: 'Old addresses that no longer work' }[k], who: `${me}, under SEO`, href: `${site}/seo` })
  if (!now.facts && !now.seo.event && !l.google?.ownEvent) out.push({ what: `Event details for Google: ${now.factsWhy}`, who: me, href: `${site}/seo` })
  if (c.ads && !c.ads.use && !now.ads.prefix) out.push({ what: 'Start of the campaign names', who: 'Before the first campaign', href: `${site}/ads` })
  if (!now.told.length) out.push({ what: 'Choose who is told about problems', who: me, href: `${site}/access` })
  return out
}
