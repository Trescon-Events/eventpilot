import type { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { logWebsiteAudit } from './audit'
import { getUrl } from './crawl'
import { notifyWebsiteAdmins } from './notify'
import type { Stop } from './direct'
import { isFrozen, pageSignature } from './site-archive'
import { projects } from './site-archive-store'
import { siteByAnchor } from './sites'
import { CODE_ORG, codeSeries, isWebsiteRepo, openDoor, personOf, readChanges, readShow, rowsOf, sameLogin, SHARED_ACCOUNT, SHARED_MAIL, type Changed, type CodeView, type Level, type Show } from './website-code'
import { codeLink } from './website-code-link'

/* ---- the Worker ---- */
type Answer = { state: 'ok'; data: Record<string, unknown> } | { state: 'refused'; code: string; text: string } | { state: 'off' | 'key' | 'unread' }
async function ask(body: object): Promise<Answer> {
  const { url, key } = codeLink(); if (!url || !key) return { state: 'off' }
  try {
    const r = await fetch(url, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (r.status === 401 || r.status === 403) { const d = await r.json().catch(() => null); return d?.ok === false && typeof d.code === 'string' ? { state: 'refused', code: d.code, text: String(d.text ?? '') } : { state: 'key' } }
    const d = await r.json().catch(() => null) as Record<string, unknown> | null
    if (d?.ok === true && r.ok) return { state: 'ok', data: d }
    if (d?.ok === false && typeof d.code === 'string') return { state: 'refused', code: d.code, text: String(d.text ?? '') }
  } catch (e) { console.error('[website-code] no answer:', e instanceof Error ? e.message : e) }
  return { state: 'unread' }
}
/** branch = the one the website is published from. A lock on another branch protects nothing. */
async function show({ repo, branch }: Code): Promise<{ s: Show } | { why: NonNullable<CodeView['why']> }> {
  const a = await ask({ op: 'show', repo }), s = a.state === 'ok' ? readShow(a.data) : null
  return s ? { s: { ...s, locked: s.locked && s.branch === branch } } : { why: a.state === 'off' || a.state === 'key' ? a.state : a.state === 'refused' && (a.code === 'not_allowed' || a.code === 'setup') ? a.code : 'unread' }
}

/* ---- where the code is ---- */
const PATH = '__code__', DAY = 86_400_000
type Code = { repo: string; branch: string }
type Where = { state: 'found'; code: Code } | { state: 'unknown' | 'unread' } | { state: 'name'; named: string }
const files = (html: string) => pageSignature(html).split('\n').slice(1).join('\n')      // without the title, which can be changed in EventPilot

/** Cloudflare knows from which repository it publishes each website. The website is found by comparing pages, not by name, so there is nothing to choose and nothing to type: exactly one match, or not known. */
async function look(eventId: string, liveUrl: string): Promise<Where> {
  const series = codeSeries(liveUrl); if (!series) return { state: 'unknown' }
  let list: Awaited<ReturnType<typeof projects>>, want = ''
  try {
    const token = await getGlobalSecret(GLOBAL_SECRET_IDS.cloudflarePagesReadTrescon); if (!token) return { state: 'unread' }
    const [l, r] = await Promise.all([projects(series.cloudflareAccount, token), getUrl(liveUrl)]); if (!r.ok) return { state: 'unread' }
    if (r.url.replace(/\/$/, '') !== liveUrl.replace(/\/$/, '')) return { state: 'unknown' }      // the address leads to another website: its code is not this one's
    list = l; want = files(await r.text())
  } catch (e) { console.error('[website-code] where:', e instanceof Error ? e.message : e); return { state: 'unread' } }
  if (!want) return { state: 'unknown' }
  // Every website of the account is compared, also those that are not allowed here: two that look the same are "not certain".
  const todo = list.filter(p => isFrozen(p.canonical_deployment?.url ?? '')), same: typeof list = []; let missed = false
  await Promise.all(Array.from({ length: 8 }, async () => { for (let p = todo.shift(); p; p = todo.shift()) { try { const r = await getUrl(`${p.canonical_deployment!.url}/`, 8_000); if (r.ok && files(await r.text()) === want) same.push(p) } catch { if (isWebsiteRepo(p.source?.config?.repo_name ?? '')) missed = true } } }))
  if (!same.length) return { state: missed ? 'unread' : 'unknown' }
  const c = same[0].source?.config
  if (same.length > 1 || same[0].source?.type !== 'github' || !c?.owner || !c.repo_name || !c.production_branch || !sameLogin(c.owner, CODE_ORG)) return { state: 'unknown' }
  if (!isWebsiteRepo(c.repo_name)) return { state: 'name', named: c.repo_name }
  const { data: others, error } = await supabaseAdmin.from('website_content_state').select('event_id, content_hash').eq('path', PATH).eq('content_hash', c.repo_name).neq('event_id', eventId)
  return error ? { state: 'unread' } : others?.length ? { state: 'unknown' } : { state: 'found', code: { repo: c.repo_name, branch: c.production_branch } }
}
/** Kept with the website, and looked up again once a day. fresh = before anything is changed. */
export const MISSED = new Map<string, { until: number; w: Where }>()      // a search without a result is not started again with every look at the page
export async function whereIsCode(eventId: string, liveUrl: string, fresh = false, again = fresh): Promise<Where> {
  const { data: kept, error } = await supabaseAdmin.from('website_content_state').select('findings, checked_at').eq('event_id', eventId).eq('path', PATH).maybeSingle()
  const old = !error && kept ? kept.findings as Code & { at: string } : null, mine = old?.at === liveUrl && isWebsiteRepo(old.repo) ? { repo: old.repo, branch: old.branch } : null
  if (mine && !fresh && Date.now() - Date.parse(String(kept!.checked_at)) < DAY) return { state: 'found', code: mine }
  const id = `${eventId} ${liveUrl}`, missed = again ? undefined : MISSED.get(id), recent = missed && missed.until > Date.now() ? missed.w : null
  const w = recent ?? await look(eventId, liveUrl), age = mine ? Date.now() - Date.parse(String(kept!.checked_at)) : 0
  if (w.state === 'found') MISSED.delete(id); else if (!recent) MISSED.set(id, { until: Date.now() + 5 * 60_000, w })
  if (w.state === 'found') await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path: PATH, content_hash: w.code.repo, findings: { ...w.code, at: liveUrl }, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  else if (w.state !== 'unread' && kept && (!mine || age > 7 * DAY)) await supabaseAdmin.from('website_content_state').delete().eq('event_id', eventId).eq('path', PATH)
  // While a new version is being published the pages differ for a few minutes. What was certain in the last week is still shown then; nothing is changed on that basis.
  return w.state !== 'found' && mine && !fresh && (w.state === 'unread' || age <= 7 * DAY) ? { state: 'found', code: mine } : w
}

/* ---- what the card shows ---- */
async function ownerName(): Promise<string> {
  const { data } = await supabaseAdmin.from('staff_members').select('name').eq('email', SUPER_ADMIN_EMAIL).maybeSingle()
  return String(data?.name ?? '').trim() || 'an administrator'
}
export async function codeView(eventId: string, liveUrl: string, can: boolean, again = false): Promise<CodeView> {
  const [w, owner] = await Promise.all([whereIsCode(eventId, liveUrl, false, again), ownerName()]), base = { can, give: codeLink().give, owner, account: SHARED_ACCOUNT, mail: SHARED_MAIL }
  if (w.state !== 'found') return { ...base, repo: null, where: w.state, ...(w.state === 'name' ? { named: w.named } : {}), access: null, why: null }
  const r = await show(w.code), repo = { name: w.code.repo, url: `https://github.com/${CODE_ORG}/${w.code.repo}`, branch: w.code.branch }
  return { ...base, repo, where: 'found', ...('s' in r ? { access: { private: r.s.private, locked: r.s.locked, passSeen: r.s.passSeen, rows: rowsOf(r.s), open: openDoor(r.s) }, why: null } : { access: null, why: r.why }) }
}

/* ---- giving and taking ---- */
const NOT_SURE: Stop = { status: 502, error: 'GitHub did not answer in time, so it is not known whether this worked. Press “Look again” before you try once more.' }
/** Only ever the shared account, only the repository this website is published from, and editing only behind the lock. Looked up again right before, and read back right after. */
export async function changeAccess(req: NextRequest, eventId: string, want: Level | 'none'): Promise<Stop | { message: string }> {
  if (!codeLink().give) return { status: 403, error: 'Giving access is not switched on in EventPilot yet. Nothing was changed.' }
  const site = await siteByAnchor(eventId), w = site?.siteUrl ? await whereIsCode(eventId, site.siteUrl, true) : { state: 'unknown' as const }
  if (w.state !== 'found') return { status: 503, error: `${w.state === 'unread' ? 'EventPilot could not check where the code of this website is' : 'EventPilot is not certain where the code of this website is'}, so nothing was changed. Try again in a few minutes.` }
  const repo = w.code.repo, now = await show(w.code); if (!('s' in now)) return { status: 503, error: 'Who has access could not be read, so nothing was changed. Try again in a minute.' }
  const mine = now.s.accounts.find(a => sameLogin(a.login, SHARED_ACCOUNT)), asked = now.s.invited.find(i => sameLogin(i.login, SHARED_ACCOUNT) && !i.expired)
  if (mine?.level === 'full') return { status: 409, error: 'The shared account has full access in GitHub. That can only be changed in GitHub, by the owner.' }
  if (want === 'edit' && !now.s.private) return { status: 409, error: PUBLIC }
  if (want === 'none' ? !mine && !now.s.invited.some(i => sameLogin(i.login, SHARED_ACCOUNT)) : mine ? mine.level === want && (want !== 'edit' || now.s.locked) : asked?.level === want) return { status: 409, error: 'That is already so. Nothing was changed.' }
  const log = (action: string, after: object) => logWebsiteAudit(req, { eventId, action, targetType: 'github_user', targetId: SHARED_ACCOUNT, before: { access: mine?.level ?? (asked ? 'invited' : 'none') }, after: { repo, ...after } })
  if (!(await log('code_access_started', { access: want }))) return { status: 500, error: 'This could not be written to the activity log, so nothing was changed.' }
  const a = await ask(want === 'none' ? { op: 'take', repo } : { op: 'give', repo, level: want })
  if (a.state === 'refused') {
    await log('code_access_refused', { access: want, code: a.code })
    return { status: 409, error: a.code === 'not_locked' ? 'The protected parts could not be locked, so no access was given.' : a.code === 'public' ? PUBLIC : a.code === 'not_allowed' ? 'This website’s code is not on the list of websites where access can be given. Nothing was changed.' : 'GitHub refused. Nothing was changed. Try again in a few minutes.' }
  }
  if (a.state === 'off' || a.state === 'key') { await log('code_access_refused', { access: want, code: a.state }); return { status: 503, error: 'The connection to GitHub does not work at the moment. Nothing was changed.' } }
  const after = await show(w.code); if (!('s' in after)) { await log('code_access_unknown', { access: want }); return NOT_SURE }
  const s = after.s, has = s.accounts.find(x => sameLogin(x.login, SHARED_ACCOUNT))?.level, invited = s.invited.find(i => sameLogin(i.login, SHARED_ACCOUNT) && !i.expired)?.level
  const ok = want === 'none' ? !has && !invited : has === want || invited === want
  await log(ok ? 'code_access_set' : 'code_access_unknown', { access: want, state: has ?? (invited ? 'invited' : 'none'), locked: s.locked })
  if (!ok) return a.state === 'unread' ? NOT_SURE : { status: 502, error: 'GitHub answered, but the access is not as expected. Press “Look again” to see what it is now.' }
  if (openDoor(s)) return { status: 409, error: `The shared account can edit, but the protected parts are not locked. Press “Take the access away” now and tell ${await ownerName()}.` }
  return { message: want === 'none' ? 'The shared account no longer has access.' : has === want ? `The shared account can ${want === 'edit' ? 'edit' : 'only view'} the code now.` : `Invitation sent to ${SHARED_MAIL}. Somebody has to accept it from that mailbox.` }
}
const PUBLIC = 'This code is public on the internet, and GitHub can lock parts of it only when it is private. So nobody is given the right to edit here.'

/* ---- the daily check ---- */
/** The shared account can edit and nothing is locked: the people of the website are told, and again every week until it is solved. An answer that cannot be read is never an alarm. */
export async function checkCodeLock(eventId: string, websiteUrl: string): Promise<string> {
  const site = await siteByAnchor(eventId); if (!site?.siteUrl || !codeSeries(site.siteUrl)) return 'not checked here'
  const w = await whereIsCode(eventId, site.siteUrl); if (w.state !== 'found') return `where the code is: ${w.state}`
  const r = await show(w.code); if (!('s' in r)) return `skipped: ${r.why}`
  const row = { event_id: eventId, path: '__code_lock__' }, table = () => supabaseAdmin.from('website_content_state')
  if (!openDoor(r.s)) { await table().delete().eq('event_id', eventId).eq('path', row.path); return r.s.locked ? 'locked' : 'not locked, and the shared account cannot edit' }
  const { data: told } = await table().select('checked_at').eq('event_id', eventId).eq('path', row.path).maybeSingle()
  if (told && Date.now() - Date.parse(String(told.checked_at)) < 7 * DAY - DAY / 2) return 'open door, already told'
  const open = `/admin/websites/${eventId}/code-access`, name = site.siteUrl.replace(/^https?:\/\/|\/$/g, '')
  const n = await notifyWebsiteAdmins(eventId, {
    subject: `${name}: protected parts of the website are not locked`,
    html: `<p>The shared GitHub account of the marketing managers can edit the code of <b>${name}</b>, but the protected parts (how the website is built, the frame around every page, the HubSpot form) are <b>not locked</b>. A mistake there changes the live website at once.</p><p><b>What to do:</b> <a href="${websiteUrl}${open}">open Code access for this website</a>${codeLink().give ? ` and press “Take the access away”. ${r.s.private ? 'Give it again afterwards: EventPilot then locks the parts first' : 'The code is public on the internet, and then GitHub cannot lock anything'}` : ` and tell ${await ownerName()}, who can lock them in GitHub`}.</p>`,
    bellTitle: 'Website code: parts are not locked', bellBody: `${name}: the shared account can edit, but the protected parts are not locked.`, link: open,
  })
  if (n) await table().upsert({ ...row, content_hash: w.code.repo, findings: [], checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  return `open door, ${n} told`
}
const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
/** Protected files on the live website that changed without an administrator. GitHub refuses that in normal work, but direct commands can go around it. Everybody is told once about each change; what cannot be read is never "nothing found". */
export async function checkCodeChanges(eventId: string, websiteUrl: string): Promise<string> {
  const site = await siteByAnchor(eventId); if (!site?.siteUrl || !codeSeries(site.siteUrl)) return 'not checked here'
  const w = await whereIsCode(eventId, site.siteUrl); if (w.state !== 'found') return `where the code is: ${w.state}`
  const key = { event_id: eventId, path: '__code_changes__' }, table = () => supabaseAdmin.from('website_content_state')
  const { data: kept, error } = await table().select('content_hash, findings').eq('event_id', eventId).eq('path', key.path).maybeSingle(); if (error) return 'skipped: the last check could not be read'
  const before = kept?.content_hash === w.code.repo ? (kept.findings as { head?: string } | null)?.head : undefined      // the live version of the last check: only what came after it is new
  const a = await ask({ op: 'changes', repo: w.code.repo, ...(before ? { since: before } : {}) }), r = a.state === 'ok' ? readChanges(a.data) : null
  if (!r) return `skipped: ${a.state === 'refused' ? a.code : a.state === 'ok' ? 'unread' : a.state}`
  const keep = () => table().upsert({ ...key, content_hash: w.code.repo, findings: { head: r.head }, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  if (!r.found.length && r.complete) { await keep(); return 'nothing found' }
  const name = site.siteUrl.replace(/^https?:\/\/|\/$/g, ''), open = `/admin/websites/${eventId}/code-access`, owner = await ownerName(), admin = personOf('bclohith').who, when = (at: string | null) => at && !Number.isNaN(Date.parse(at)) ? new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' Dubai time' : 'time not known'
  const line = (c: Changed) => `<li><b>${esc(when(c.at))}</b>, by ${c.by ? esc(personOf(c.by).who) : 'an account GitHub does not name'}: ${c.files.slice(0, 8).map(esc).join(', ')}${c.count > Math.min(c.files.length, 8) ? ` and ${c.count - Math.min(c.files.length, 8)} more` : ''}. <a href="https://github.com/${CODE_ORG}/${w.code.repo}/commit/${encodeURIComponent(c.id)}">See it in GitHub</a></li>`
  const rest = r.complete ? '' : '<p>There were more changes than EventPilot can compare in one day, so the older ones were not checked.</p>'
  const n = await notifyWebsiteAdmins(eventId, !r.found.length ? {
    subject: `${name}: not every change to the code could be checked`, html: `<p>EventPilot checks every day whether locked files of <b>${esc(name)}</b> were changed by somebody who is not an administrator. The newest changes are fine.</p>${rest}<p><b>What to do:</b> ask ${esc(admin)} to look through <a href="https://github.com/${CODE_ORG}/${w.code.repo}/commits">the changes of the last day in GitHub</a>.</p>`,
    bellTitle: 'Website code: not every change was checked', bellBody: `${name}: there were more changes than EventPilot can compare in one day.`, link: open,
  } : {
    subject: `${name}: protected parts of the website were changed`,
    html: `<p>On <b>${esc(name)}</b>, files were changed that only an administrator may change. GitHub normally refuses this, so please look at it today. The change is already live.</p><ul>${r.found.slice(0, 10).map(line).join('')}</ul><p><b>What to do:</b> ask who made the change and why. If nobody can explain it, <a href="${websiteUrl}${open}">open Code access for this website</a>${codeLink().give ? ' and press “Take the access away”' : ` and ask ${esc(owner)} to take the access away`}. Then ask ${esc(admin)} or ${esc(owner)} to put the files back in GitHub.</p>${rest}`,
    bellTitle: 'Website code: protected parts were changed', bellBody: `${name}: files were changed that only an administrator may change.`, link: open,
  })
  if (n) await keep()      // told nobody: look at the same changes again tomorrow
  return `${r.found.length} found, ${n} told${r.complete ? '' : ', not everything was checked'}`
}
