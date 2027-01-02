import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { siteUrl } from '@/app/lib/badges/client-approval'
import { logWebsiteAudit } from './audit'
import { bothWays } from './google-suggest'
import { plainError } from './plain-error'
import { homeUrl, inScope, type SiteScope } from './scope'
import { mergeSeo, type SeoPatch } from './seo-merge'
import { EMPTY_OVERRIDES, validateOverrides, type SeoOverrides } from './seo-overrides'
import { parsePage } from './seo-audit-parse'
import { formItems, googleItems, newTools, PROOFS, remover, sameAddress, targetOf, titleOf, toolKey, tooLate, toRemove, type Choices, type GoogleKey, type GoogleLook, type Job, type JobKey, type Now, type SetupState } from './setup-flow'
import type { Ctx } from './setup-store'
import { checkChanges, forgetStart, reader } from './site-changes-store'
import { leaveSetup } from './site-in-setup'
import { SHARED_DOMAINS } from './site-setup'
import { BANNER_KIND, SEO_KIND } from './site-setup-store'
import { siteByAnchor, siteScope } from './sites'
import { compare, scanWebsite, TAG_TYPES, validateRegister } from './tracking'
import { asRegister, TRACKING_KIND } from './tracking-register'
import { liveVersion, publishSetting } from './versions'
import { ALERTS_KIND } from './visit-alerts-store'
import { DEFAULT_ALERTS, validateAlerts } from './visit-alerts'

/* The guided setup, launch part. The open page asks for one piece of work after the other; each can be asked for again after a failure, and finds out by itself what is already done. "Seen on the website" is
   only ever said after reading the live pages. */
export type Outcome = Pick<Job, 'state' | 'detail'> & { block?: Job['block']; fix?: Job['fix'] }
const READ_MS = 55_000, TARGETS_MS = 40_000, MAX_PAGES = 80
const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`
const siteScopeOf = async (eventId: string): Promise<SiteScope> => { const x = await siteScope((await siteByAnchor(eventId))?.siteUrl); if (!x) throw new Error('The website is not registered.'); return x }

/* ---- Google: what the person chose, put onto whatever is live at that moment ---- */
const wants = (g: GoogleLook, p: Choices['google'], now: Now, k: GoogleKey) => p.items[k] === 'use' && googleItems(g, now).includes(k)
function googleSettings(g: GoogleLook, p: Choices['google'], now: Now, scope: SiteScope): (live: unknown) => SeoOverrides {
  const patch: SeoPatch = {}
  if (wants(g, p, now, 'event')) patch.event = true
  if (wants(g, p, now, 'org') && now.org) patch.organization = now.org
  if (wants(g, p, now, 'titles')) patch.pages = Object.fromEntries(g.titles.map(t => [t.path, { title: titleOf(t, p) }]))
  if (wants(g, p, now, 'old')) patch.redirects = g.old.flatMap(o => bothWays(o.from).map(from => ({ from, to: targetOf(o, p), code: 301 as const })))
  return live => { const v = validateOverrides(mergeSeo({ ...EMPTY_OVERRIDES, ...(live as object | null) } as SeoOverrides, patch), x => inScope(scope, x)); if (!v.ok) throw new Error(v.error); return v.value }
}
/** The chosen pages for old addresses that do not open. */
async function shutTargets(g: GoogleLook, p: Choices['google'], scope: SiteScope): Promise<string[]> {
  const visit = reader(scope, Date.now() + TARGETS_MS), to = [...new Set(g.old.map(o => targetOf(o, p)))], shut: string[] = []; let k = 0
  await Promise.all(Array.from({ length: 8 }, async () => { while (k < to.length) { const path = to[k++], r = await visit(path); if (r.status !== 200 || r.outside || !inScope(scope, r.path)) shut.push(path) } }))
  return shut.sort()
}
const shutText = (shut: string[]) => `${shut.join(', ')} ${shut.length === 1 ? 'does' : 'do'} not open, so visitors would be sent to nowhere.`
/** Everything that can be known before the first change: a mistake is found while the steps can still be changed. Who gets a task is checked by blocker(). */
export async function beforeLaunch(c: Pick<Ctx, 'event'>, s: Pick<SetupState, 'looks' | 'choices'>, now: Now): Promise<{ error: string; step: number } | null> {
  const g = s.looks.google, p = s.choices.google; if (!g || !p) return null
  const scope = await siteScopeOf(c.event.id)
  if (wants(g, p, now, 'old')) { const shut = await shutTargets(g, p, scope); if (shut.length) return { error: `${shutText(shut)} Choose another page for the old address.`, step: 4 } }
  try { googleSettings(g, p, now, scope)((await liveVersion(c.event.id, SEO_KIND))?.snapshot ?? null) } catch (e) { return { error: plainError(e, 'The settings for Google could not be checked. Try again.'), step: 4 } }
  return null
}

const series = (c: Ctx) => c.series.key
/** The same task always gets the same number, so a second attempt finds the first one instead of making another. */
const taskId = (...of: string[]) => { const h = createHash('sha256').update(of.join('|')).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}` }

/** `keep` saves the number of a task the moment the task exists. */
export async function runJob(req: NextRequest, c: Ctx, s: SetupState, job: Job, now: Now, keep: (key: string, id: string, who: string) => Promise<void>): Promise<Outcome> {
  const eventId = c.event.id, { looks, choices } = s
  const publish = async (kind: string, what: string, snapshot: unknown | ((live: unknown) => unknown), done: string): Promise<Outcome> => {
    const r = await publishSetting({ eventId, kind, snapshot, sid: c.sid, audit: (id, before, after) => logWebsiteAudit(req, { eventId, action: `setup_${what}_published`, targetType: 'website_version', targetId: id, before, after }) })
    if (r.state === 'failed') return { state: 'failed', detail: `${r.error} Nothing is lost.` }
    if (r.state !== 'blocked') return { state: r.state === 'already' ? 'same' : 'done', detail: done }
    const { data } = r.by ? await supabaseAdmin.from('staff_members').select('name').eq('id', r.by).maybeSingle() : { data: null }, by = (data?.name as string | undefined) ?? 'Somebody'
    return { state: 'blocked', detail: `${by} has a change waiting for approval here. Decide about it first, so that nobody’s work is lost.`, block: { id: r.id, by, at: r.at } }
  }
  /** Not there yet is normal for a few minutes. After the time limit it becomes an open point instead of a wait without an end. */
  const notYet = (detail: string, check: string): Outcome => (tooLate(job.since, Date.now()) ? { state: 'late', detail: `${detail} That is not normal after 20 minutes. ${check}` } : { state: 'waiting', detail })
  const host = series(c), router = `the router of ${host} (“${SHARED_DOMAINS[host]?.router ?? host}” in Cloudflare) runs without errors: it puts the settings into the pages`
  const scopeNow = () => siteScopeOf(eventId)

  const run: Record<JobKey, () => Promise<Outcome>> = {
    catchUp: async () => {
      const r = await checkChanges(eventId)      // like the daily check: what it finds is kept under Changes
      if (!('error' in r)) return { state: 'done', detail: r.changed ? `${many(r.changed, 'change')} found and kept under Changes.` : 'Nothing has changed since then.' }
      return r.broken ? { state: 'failed', detail: `${many(r.lost ?? 0, 'page')} of the website no longer open. Check whether the last publish of its code failed, then try again.` } : tooLate(job.since, Date.now()) ? { state: 'failed', detail: r.error } : { state: 'waiting', detail: r.error }
    },
    banner: () => publish(BANNER_KIND, 'banner', { on: true }, 'Switched on for every page.'),
    tools: async () => publish(TRACKING_KIND, 'tools', (live: unknown) => {
      const tags = [...asRegister(live).tags]
      for (const t of newTools(s, { ...now, tools: live ? tags : null })) tags.push({ type: t.type, id: t.id, label: t.type === 'other' ? t.label.slice(0, 60) : t.label, consent: t.consent })
      const v = validateRegister({ tags }); if (!v.ok) throw new Error(v.error)
      return v.value
    }, 'The daily check compares the website with this list.'),
    google: async () => {
      const g = looks.google, p = choices.google; if (!g || !p) return { state: 'same', detail: '' }
      const scope = await scopeNow()
      // The pages are visited first. What is live is read afterwards, so a colleague's change made in the meantime stays.
      if (wants(g, p, now, 'old')) { const shut = await shutTargets(g, p, scope); if (shut.length) return { state: 'failed', detail: shutText(shut), fix: { part: 'google', keys: shut } } }
      return publish(SEO_KIND, 'google', googleSettings(g, p, now, scope), 'Saved as one change.')
    },
    ads: () => publish('ads_settings', 'ads', { prefixes: [choices.ads!.prefix], customerId: now.ads.account }, `Campaigns that start with ${choices.ads!.prefix} are counted for this website.`),
    alerts: async () => {
      const on = !!choices.people?.alerts
      return publish(ALERTS_KIND, 'alerts', (live: unknown) => { const v = validateAlerts(live); return { ...(v.ok ? v.value : DEFAULT_ALERTS), enabled: on } }, on ? 'On.' : 'Off, and nobody is reminded.')
    },
    tasks: async () => {
      const made: Record<string, string> = { ...s.tasks }, name = now.details ? `${c.series.name} ${now.details.place}` : c.event.name, link = `${siteUrl()}/admin/websites/${eventId}`
      const { data: type } = await supabaseAdmin.from('task_manager_task_types').select('id').eq('label', 'Web Dev').maybeSingle(); if (!type?.id) return { state: 'failed', detail: 'The Task Manager has no task type “Web Dev”, so no task could be created.' }
      const add = async (key: string, who: { id: string; name: string }, title: string, todo: string, at: string) => {
        const id = taskId(eventId, s.startedAt, key), { error } = await supabaseAdmin.from('task_manager_tasks').insert({ id, description: `${name}: ${title}`.slice(0, 300), assigned_by: c.sid ?? who.id, assigned_to: who.id, task_type_id: type.id, deadline: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), status: 'Not-Started', priority: 'Medium', remarks: `${todo}\n\nWhen it is done, look again here: ${link}/${at}` })
        if (error && error.code !== '23505') return false      // duplicate key = an earlier attempt created it and could not note it down
        await keep(key, id, who.name); made[key] = id; return true
      }
      const nobody = looks.forms ? formItems(looks.forms).filter(i => { const x = choices.forms?.items[i.key]; return x?.do === 'team' && !made[i.key] && !now.team.some(p => p.id === x.who) }) : []
      if (nobody.length) return { state: 'failed', detail: `The person who should get the task for “${nobody[0].title}” no longer looks after this website.`, fix: { part: 'forms', keys: nobody.map(i => i.key) } }
      for (const t of toRemove(s)) {
        if (made[toolKey(t.key)]) continue
        const who = remover(now, s.launch?.by ?? c.me.name); if (!who) return { state: 'failed', detail: 'Nobody looks after this website yet, so there is no one to give the task to. Add an approver under Access.' }
        if (!(await add(toolKey(t.key), who, `remove ${t.label} from the website`, `${t.label} (${t.id}) is on the website, but it is not approved for ${c.series.name}.\n\nRemove it from the code of the website or from Tag Manager.`, 'tracking'))) return { state: 'failed', detail: `The task for ${who.name} could not be created. The ones before it are not created twice.` }
      }
      for (const i of looks.forms ? formItems(looks.forms) : []) {
        const x = choices.forms?.items[i.key]; if (x?.do !== 'team' || made[i.key]) continue
        const who = now.team.find(p => p.id === x.who)!
        const f = looks.forms!.forms.find(y => `form:${y.id}` === i.key), p = looks.forms!.hidden.find(y => `page:${y.path}` === i.key)
        const todo = p ? `No page of the website links to ${now.details?.link.split('/')[0] ?? ''}${p.path}, so visitors cannot find it.\n\nAdd a link to it, for example in the menu or the footer.` : `Correct this form:\n${(f?.problems ?? []).map((q, n) => `${n + 1}. ${q.title}: ${q.todo}`).join('\n')}`
        if (!(await add(i.key, who, p ? `add a link to “${i.title}”` : `correct the form “${i.title}”`, todo, 'forms'))) return { state: 'failed', detail: `The task for ${who.name} could not be created. The ones before it are not created twice.` }
      }
      return { state: 'done', detail: `${many(Object.keys(made).length, 'task')} in the Task Manager.` }
    },
    join: async () => {
      if (!(await logWebsiteAudit(req, { eventId, action: 'website_setup_live', targetType: 'website', targetId: eventId }))) return { state: 'failed', detail: 'The change could not be written to the activity log. Try again.' }
      return (await leaveSetup(eventId)) ? { state: 'done', detail: `They start tomorrow.${now.email.on ? ` The website has its own section in the next ${c.series.name} daily email.` : ''}` } : { state: 'failed', detail: 'This could not be saved. Try again.' }
    },

    seeBanner: async () => {
      const scope = await scopeNow(), visit = reader(scope, Date.now() + READ_MS), all = [...new Set([scope.base, ...(looks.forms?.hidden ?? []).map(p => p.path), ...(looks.google?.paths ?? [])])], list = all.slice(0, MAX_PAGES), without: string[] = [], silent: string[] = []; let seen = 0, k = 0
      await Promise.all(Array.from({ length: 8 }, async () => { while (k < list.length) { const path = list[k++], r = await visit(path); if (r.status !== 200 || r.outside) silent.push(path); else if (hasBanner(r.body, scope.base)) seen++; else without.push(path) } }))
      const so = `The code of the banner is on ${seen} of ${many(list.length, 'page')} checked.`
      const check = `Open the website in a private window. If the banner appears there, press “Check again”. If not, check that ${router}.`
      if (without.length) return notYet(seen ? `${so} Missing on ${without.sort().slice(0, 3).join(', ')}${without.length > 3 ? ` and ${without.length - 3} more` : ''}.` : so, check)
      return silent.length ? notYet(`${so} ${silent.sort().slice(0, 3).join(', ')} did not open.`, 'Open these pages in a browser. If they work, press “Check again”.') : { state: 'done', detail: `The code of the banner is on ${list.length === 1 ? 'the one page' : `all ${list.length} pages`} checked${all.length > list.length ? ` (the website has ${all.length})` : ''}. To see the banner itself, open the website in a private window.` }
    },
    seeTools: async () => {
      const scope = await scopeNow(), live = await liveVersion(eventId, TRACKING_KIND), scan = await scanWebsite(homeUrl(scope))
      const check = 'Check first that the cookie banner is on the home page, because it brings the tools. Then check in Tag Manager that the container is published.'
      if (scan.error) return notYet('The tools on the home page could not be read yet.', check)
      const all = compare(asRegister(live?.snapshot), scan), known = new Map((looks.cookies?.tools ?? []).map(t => [t.key, t.label])), name = (v: { key: string; type: string; id: string }) => known.get(v.key) ?? `${TAG_TYPES.find(t => t.type === v.type)?.label} ${v.id}`, names = (vs: typeof all) => vs.map(name).join(', ')
      const extra = all.filter(v => v.status === 'unapproved'), planned = extra.filter(v => choices.cookies?.tools[v.key] === 'remove'), surprise = extra.filter(v => !planned.includes(v)), found = all.filter(v => v.status === 'approved'), absent = all.filter(v => v.status === 'not_seen')
      if (!all.length) return { state: 'open', detail: 'No tool was found on the home page and none is approved, so visits are not counted.' }
      // The container of Tag Manager comes with the banner and brings the others, so without it there is nothing to confirm yet.
      if (!found.length || absent.some(v => v.type === 'gtm')) return notYet(found.length ? `Not found yet: ${names(absent)}.` : 'No approved tool was found yet.', check)
      const say = [surprise.length ? `${names(surprise)} ${surprise.length === 1 ? 'is' : 'are'} on the home page but not approved.` : '', absent.length ? `${names(absent)} ${absent.length === 1 ? 'is' : 'are'} approved but not there.` : '', planned.length ? `${names(planned)} stays until it is removed.` : ''].filter(Boolean)
      return { state: surprise.length || absent.length ? 'open' : 'done', detail: [`${many(found.length, 'approved tool')} found${say.length ? '.' : ', nothing else.'}`, ...say].join(' ') }
    },
    seeGoogle: async () => {
      const scope = await scopeNow(), visit = reader(scope, Date.now() + READ_MS), live = { ...EMPTY_OVERRIDES, ...((await liveVersion(eventId, SEO_KIND))?.snapshot as object | undefined) } as SeoOverrides, home = await visit(scope.base), missing: string[] = []
      if (home.status !== 200) return notYet('The home page did not open.', 'Open it in a browser. If it works, press “Check again”.')
      const facts = parsePage(home.body, null)
      if (live.event && now.facts && !facts.ldEvents.some(e => e.start === now.facts!.start)) missing.push('the event details')
      if (live.organization && !facts.ldTypes.some(t => /Organization$/.test(t))) missing.push('the brand behind the website')
      // Everything that is live is looked at. What this setup put there is counted as offered in the steps; what was there before, or came from a colleague, is named separately.
      const g = looks.google, p = choices.google, mine = new Set(g && p?.items.titles === 'use' ? g.titles.map(t => t.path) : []), moved = new Set(g && p?.items.old === 'use' ? g.old.map(o => sameAddress(o.from)) : [])
      const titles = Object.entries(live.pages).filter(([, v]) => v.title).sort(([a], [b]) => Number(mine.has(b)) - Number(mine.has(a))).slice(0, 40), olds = [...live.redirects].sort((a, b) => Number(moved.has(sameAddress(b.from))) - Number(moved.has(sameAddress(a.from)))).slice(0, 60), addresses = [...new Set(olds.map(o => sameAddress(o.from)))], badOld = new Set<string>(); let k = 0, badTitles = 0
      const work = [...titles.map(([path, v]) => async () => { const r = await visit(path); if (r.status !== 200 || parsePage(r.body, null).title.trim() !== v.title) badTitles++ }), ...olds.map(o => async () => { const r = await visit(o.from), to = o.to.startsWith('http') ? null : o.to; if (r.status !== 200 || (to ? !samePath(r.path, to) : !r.outside)) badOld.add(sameAddress(o.from)) })]
      await Promise.all(Array.from({ length: 8 }, async () => { while (k < work.length) await work[k++]() }))
      if (badTitles) missing.push(many(badTitles, 'page title')); if (badOld.size) missing.push(many(badOld.size, 'old address', 'old addresses'))
      const list = (t: number, a: number) => [t ? many(t, 'page title') : '', a ? many(a, 'old address', 'old addresses') : ''], ownTitles = titles.filter(([path]) => mine.has(path)).length, ownOld = addresses.filter(a => moved.has(a)).length
      const all = [live.event && now.facts ? 'event details' : '', live.organization ? 'the brand behind the website' : '', ...list(ownTitles, ownOld)].filter(Boolean), others = list(titles.length - ownTitles, addresses.length - ownOld).filter(Boolean)
      if (missing.length) return notYet(`Not seen yet: ${missing.join(', ')}.`, `Check that ${router}.`)
      return { state: 'done', detail: [all.length ? `Seen: ${all.join(', ')}.` : '', others.length ? `Also there, set outside this setup run: ${others.join(', ')}.` : ''].filter(Boolean).join(' ') }
    },
    start: async () => {
      // Taken before the website shows everything, EventPilot would report its own changes the next day. Then the first daily check takes it, which reports nothing.
      const early = (s.launch?.jobs ?? []).some(j => PROOFS.includes(j.key) && ['late', 'skipped'].includes(j.state))
      // A daily check may have taken a new one since the settings went live (after a late proof). That one is kept and compared, so that no change disappears.
      const saved = (s.launch?.jobs ?? []).filter(j => ['banner', 'google'].includes(j.key) && j.at).map(j => Date.parse(j.at!)), newer = !!now.baseline && !!saved.length && Date.parse(now.baseline) > Math.max(...saved)
      if (newer && early) return { state: 'auto', detail: 'The daily check has taken it.' }
      if (!newer && !(await forgetStart(eventId))) return { state: 'failed', detail: 'The old starting point could not be replaced.' }
      if (early) return { state: 'auto', detail: 'The next daily check takes it, because not everything is visible on the website yet.' }
      const r = await checkChanges(eventId, newer ? {} : { by: c.sid })
      if ('error' in r) return r.broken ? { state: 'failed', detail: r.error } : notYet(r.error, 'Press “Do it now” on the last page to try once more.')
      return { state: 'done', detail: `${many(r.pages, 'page')} remembered. From now on EventPilot notices every change.` }
    },
  }
  try { return await run[job.key]() } catch (e) { console.error('[website-setup]', job.key, e instanceof Error ? e.message : e); return { state: 'failed', detail: plainError(e, 'EventPilot could not finish this point.') } }
}

/** The router adds this tag to every page of a website that is switched on, with the folder of that website. */
export const hasBanner = (html: string, base: string) => [...html.matchAll(/<script\b[^>]*\bid="site-setup"[^>]*>/gi)].some(m => m[0].includes(`data-site="${base}"`))
const samePath = (a: string, b: string) => sameAddress(a) === sameAddress(b)
