import { supabaseAdmin } from '@/app/lib/supabase'
import { isSuperAdminEmail } from '@/app/lib/access/super-admin'
import { eventEnded, strictEventDays } from '@/app/lib/events/event-days'
import { checkWith, loadGuard } from './content-guard'
import { loadAccepted } from './content-scan'
import { isArchivePath, sitemapUrls } from './crawl'
import { siteProfile } from './profiles'
import { homeUrl, ownPage, relPath, type SiteScope } from './scope'
import { formIdsIn, scriptsIn } from './site-forms'
import { lastForms, runForms } from './site-forms-store'
import { siteByAnchor, siteScope } from './sites'
import { amountsIn, cardDone, closest, findChanges, joinCards, keyOf, leftTo, needsTask, sameAmount, secretsIn, snapOf, stepsFor, unreadable, type Card, type Ctx, type Draft, type EventNow, type Gone, type PageSnap, type Snaps, VIDEO } from './site-changes'

/* "Changes", network and storage part. It reads the website, compares it with the last snapshot and keeps one card per change until everything on it is settled.
   Stored in website_content_state under reserved paths, so no table was added: '__pages__' = the snapshot, '__change__:<id>' = one card. Read-only towards the website: only the registered hostname is
   requested, redirects to other sites are noted and not followed. The proxy in front of the app gives up at 100 seconds, so reading stops at READ_MS and testing links and pictures gets PARTS_MS of its own; a page not reached keeps its old snapshot and is
   simply compared next time. Shared by the "Check my change" button and the daily job. */

const PAGES = '__pages__', CARD = '__change__:'
const READ_MS = 45_000, PARTS_MS = 15_000, FORMS_BEFORE_MS = 15_000, MAX_PAGES = 300, MAX_SCRIPTS = 120, HEAVY_KB = 1024, VIDEO_KB = 20 * 1024
const table = () => supabaseAdmin.from('website_content_state')

type Script = { forms: string[]; danger: string[] }
type Snapshot = { at: string; pages: Snaps; scripts: Record<string, Script>; thin?: boolean; unread?: string[]; unseen?: string[] }      // unseen = pages that existed at the first look but did not answer
type Facts = Pick<Ctx, 'dead' | 'heavy' | 'lost' | 'unsure' | 'wording' | 'numbers' | 'guard' | 'forms' | 'formRules' | 'unread' | 'redirect'>
type Stored = { card: Card; facts: Facts }
export type ChangesView = { at: string | null; pages: number; thin: boolean; unread: string[]; origin: string; base: string; series: boolean; console: string | null; open: Card[]; done: Card[]; texts: Record<string, { title: string; description: string }>; paths: string[]; suggest: Record<string, string> }

const running = new Set<string>()
export const checkRunning = (anchorId: string) => running.has(anchorId)
const bare = (h: string) => h.replace(/^www\./, '')
const NO_FACTS: Facts = { dead: {}, heavy: {}, lost: [], unsure: 0, wording: {}, numbers: [], guard: false, forms: {}, formRules: false, unread: [], redirect: null }

async function each<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const res: R[] = new Array(items.length); let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; res[k] = await fn(items[k]) } }))
  return res
}

/* ---- reading ---- */
type Hop = { status: number; path: string; outside: string | null; body: string; robots: string | null; size: number }
export function reader(scope: SiteScope, stop: number) {
  /** Follows redirects by hand, on this website only. Status 0 = no answer or out of time. */
  return async (start: string, method: 'GET' | 'HEAD' = 'GET'): Promise<Hop> => {
    let url = new URL(start, scope.origin), tries = 0
    const out = (status: number, x: Partial<Hop> = {}): Hop => ({ status, path: url.pathname, outside: null, body: '', robots: null, size: 0, ...x })
    for (let hops = 0; hops <= 6;) {
      const left = stop - Date.now(); if (left < 500) return out(0)
      try {
        const r = await fetch(url, { method, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(Math.min(10_000, left)), headers: { 'User-Agent': 'EventPilot-Website-Admin', 'Cache-Control': 'no-cache' } })
        const loc = r.headers.get('location')
        if (r.status >= 300 && r.status < 400 && loc) { await r.body?.cancel().catch(() => {}); const next = new URL(loc, url); if (!/^https?:$/.test(next.protocol) || bare(next.hostname) !== scope.host) return out(200, { outside: next.origin + next.pathname }); url = next; hops++; continue }
        const read = method === 'GET' && r.ok && /html|text|xml|javascript/i.test(r.headers.get('content-type') ?? 'text/html'), body = read ? (await r.text()).slice(0, 4_000_000) : ''
        if (!read) await r.body?.cancel().catch(() => {})
        return out(r.status, { body, robots: r.headers.get('x-robots-tag'), size: Number(r.headers.get('content-length') ?? 0) || 0 })
      } catch { if (++tries > 1) return out(0) }
    }
    return out(508)
  }
}
type Visit = ReturnType<typeof reader>
const isGone = (s: number) => s === 404 || s === 410

type Read = { pages: Snaps; scripts: Record<string, Script>; gone: Gone[]; unread: string[] }
export async function readSite(scope: SiteScope, visit: Visit, old: Snapshot | null, extra: string[]): Promise<Read | { error: string; broken?: true }> {
  const { origin, base } = scope, home = homeUrl(scope)
  const wanted = (p: string) => ownPage(scope, p) && !isArchivePath(relPath(base, p)) && !/\.[a-z0-9]{2,5}$/i.test(p) && !p.startsWith('/cdn-cgi/')
  const first = await visit(home)
  if (first.status !== 200 || first.outside) return { broken: true, error: `The website's home page did not open (${first.status || 'no answer'}), so nothing was checked. Try again in a few minutes.` }
  const listed = (await sitemapUrls(scope)).map(u => new URL(u).pathname).filter(wanted), map = new Set(listed.map(keyOf))
  const pages: Snaps = {}, scripts: Record<string, Script> = {}, gone: Gone[] = [], unread: string[] = [], asked = new Set<string>(), js = new Set<string>()
  const keep = (key: string, h: Hop) => {
    if (h.outside) { if (old?.pages[key]) gone.push({ key, movedTo: h.outside }); return }
    const now = keyOf(h.path)
    if (now !== key && old?.pages[key]) gone.push({ key, movedTo: h.path })
    if (!wanted(h.path) || pages[now]) return
    pages[now] = snapOf(h.body, { url: origin + h.path, xRobots: h.robots, inSitemap: map.has(now), whole: now === base })
    scriptsIn(h.body, origin + h.path, base).forEach(s => js.add(s))
  }
  asked.add(base); keep(base, first)
  // The sitemap, the pages known from last time, an address somebody typed, then whatever those pages link to (two steps).
  let next = [...extra, ...listed, ...Object.values(old?.pages ?? {}).map(p => p.path)]
  for (let step = 0; step < 3; step++) {
    const todo = [...new Map(next.filter(wanted).map(p => [keyOf(p), p])).entries()].filter(([k]) => !asked.has(k)).slice(0, MAX_PAGES - asked.size); if (!todo.length) break
    todo.forEach(([k]) => asked.add(k))
    await each(todo, 10, async ([k, p]) => {
      let h = await visit(p)
      if (isGone(h.status) && old?.pages[k]) { await new Promise(r => setTimeout(r, 1500)); h = await visit(p) }      // asked twice before a page is called removed
      if (h.status === 200) { if (h.body || h.outside) keep(k, h); else unread.push(p) }
      else if (isGone(h.status)) { if (old?.pages[k]) gone.push({ key: k, movedTo: null }) }
      else unread.push(p)
    })
    next = Object.values(pages).flatMap(p => p.links)
  }
  // Some websites answer every wrong address with the home page: a page that now shows exactly that is gone.
  const front = pages[base], like = (p: PageSnap | undefined) => !!front && !!p && p.title === front.title && p.h2.join() === front.h2.join()
  for (const k of Object.keys(pages)) if (k !== base && like(pages[k]) && old?.pages[k] && !like(old.pages[k])) { delete pages[k]; gone.push({ key: k, movedTo: null }) }
  for (const p of unread) { const k = keyOf(p); if (old?.pages[k] && !pages[k]) pages[k] = old.pages[k] }
  for (const k of Object.keys(old?.pages ?? {})) if (!pages[k] && !gone.some(g => g.key === k)) pages[k] = old!.pages[k]        // not reached this time
  // Scripts can hold forms too. A script whose name carries a fingerprint never changes, so it is read once.
  const known = old?.scripts ?? {}
  await each([...js].filter(s => s.startsWith(base)).slice(0, MAX_SCRIPTS), 10, async s => {
    if (known[s] && /[-.~][\w-]*\d[\w-]{6,}\.m?js$|[0-9a-f]{12,}/.test(s)) { scripts[s] = known[s]; return }
    const h = await visit(s); if (h.status === 200 && h.body) scripts[s] = { forms: formIdsIn(h.body), danger: secretsIn(h.body) }; else if (known[s]) scripts[s] = known[s]
  })
  return { pages, scripts, gone, unread: [...new Set(unread)] }
}

/* ---- storage ---- */
async function loadSnapshot(anchorId: string): Promise<Snapshot | null> {
  const { data, error } = await table().select('findings').eq('event_id', anchorId).eq('path', PAGES).maybeSingle()
  if (error) throw new Error('The last check could not be loaded.')
  return (data?.findings as Snapshot | undefined)?.pages ? data!.findings as Snapshot : null
}
/** Forgets how the website looked, so the next check only remembers it again and reports nothing. Open cards stay. */
export async function forgetStart(anchorId: string): Promise<boolean> { return !(await table().delete().eq('event_id', anchorId).eq('path', PAGES)).error }
async function loadCards(anchorId: string): Promise<Stored[]> {
  const { data, error } = await table().select('findings').eq('event_id', anchorId).like('path', `\\_\\_change\\_\\_:%`).order('checked_at', { ascending: false }).limit(60)
  if (error) throw new Error('The changes could not be loaded.')
  return (data ?? []).map(r => r.findings as Stored).filter(s => s?.card?.id)
}
async function save(anchorId: string, path: string, hash: string, findings: unknown): Promise<boolean> {
  const { error } = await table().upsert({ event_id: anchorId, path, content_hash: hash, findings, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  if (error) console.error('[site-changes] save:', error.message)
  return !error
}
const saveCard = (anchorId: string, s: Stored) => save(anchorId, CARD + s.card.id, s.card.status, s)

/* ---- what the rules need to know ---- */
type Site = { anchorId: string; scope: SiteScope; series: boolean; seriesHome: boolean; event: EventNow | null; name: string; console: string | null }
async function siteOf(anchorId: string): Promise<Site | null> {
  const site = await siteByAnchor(anchorId), scope = await siteScope(site?.siteUrl); if (!site || !scope) return null
  const [profile, { data: e }, { data: c }] = await Promise.all([siteProfile(anchorId).catch(() => null), supabaseAdmin.from('events').select('name, actual_start_date, actual_end_date, public_venue_display, timezone').eq('id', site.currentEventId).maybeSingle(), supabaseAdmin.from('site_connections').select('property_ref').eq('site_id', site.id).eq('provider', 'search_console').maybeSingle()])
  const d = strictEventDays(e ?? {})
  // The page of a series is registered under one of its events but is not about that event.
  const event = profile?.seriesHome || !e || eventEnded(d.end, new Date(), e.timezone) ? null : { name: String(e.name ?? ''), place: (e.public_venue_display as string | null)?.trim() || null, start: d.start, end: d.end }
  return { anchorId, scope, series: !!profile?.series, seriesHome: !!profile?.seriesHome, event, name: profile?.name ?? String(e?.name ?? 'Website'), console: (c?.property_ref as string | undefined) ?? null }
}
const ctxOf = (site: Site, snaps: Snaps, f: Facts): Ctx => ({ base: site.scope.base, origin: site.scope.origin, snaps, now: new Date().toISOString(), event: site.event, console: site.console, ...f })
function judge(s: Stored, site: Site, snaps: Snaps, by: string | null) {
  s.card.steps = stepsFor(s.card, ctxOf(site, snaps, s.facts))
  if (s.card.status === 'open' && cardDone(s.card.steps)) { s.card.status = 'done'; s.card.doneAt = new Date().toISOString(); s.card.doneBy = by ?? 'EventPilot' }
}

type Guard = Awaited<ReturnType<typeof loadGuard>>
async function factsFor(card: Card, site: Site, snaps: Snaps, unread: string[], visit: Visit, guard: Guard, accepted: Set<string>, forms: Ctx['forms']): Promise<Facts> {
  const pages = card.pages.map(p => snaps[keyOf(p)]).filter((p): p is PageSnap => !!p), whole = card.kind === 'new' || card.kind === 'big', facts: Facts = { ...NO_FACTS, dead: {}, heavy: {}, lost: [], wording: {}, numbers: [], formRules: site.series, unread: unread.filter(p => card.pages.some(x => keyOf(x) === keyOf(p))), forms }
  if (card.kind === 'gone') { const h = await visit(card.pages[0]); facts.redirect = h.status === 200 && (h.outside || keyOf(h.path) !== keyOf(card.pages[0])) ? 'works' : 'missing'; return facts }
  if (card.kind === 'fact' || card.kind === 'added') return facts
  const only = whole ? null : new Set(card.parts ?? [])
  const links = [...new Set(pages.flatMap(p => p.links))].filter(l => (!only || only.has(l)) && !snaps[keyOf(l)]).slice(0, 120), pics = [...new Set(pages.flatMap(p => p.imgs))].filter(i => !only || only.has(i)).slice(0, 200)
  await Promise.all([
    each(links, 8, async l => { const h = await visit(l); if (isGone(h.status)) facts.dead[l] = h.status; else if (h.status !== 200) facts.unsure++ }),
    each(pics, 8, async i => { const h = await visit(i, 'HEAD'), kb = Math.round(h.size / 1024); if (isGone(h.status)) facts.lost.push(i); else if (h.status !== 200) facts.unsure++; else if (kb > (VIDEO.test(i) ? VIDEO_KB : HEAVY_KB)) facts.heavy[i] = kb }),
  ])
  if (guard) {
    facts.guard = guard.rules.long_form.length + guard.rules.social.length > 0
    const mine = new Set(card.lines ?? []), numbers = new Set<string>()
    for (const p of pages) {
      // Only what was added is judged on an existing page; its older text belongs to the Content check.
      const text = (card.kind === 'new' || (whole && !card.lines?.some(l => p.lines.includes(l))) ? p.lines : p.lines.filter(l => mine.has(l))).join('\n'); if (!text) continue
      const r = checkWith(guard, text, 'long_form')
      const list = r.findings.filter(f => !accepted.has(`${p.path}|${f.rule_key}|${f.match}`) && !accepted.has(`*|${f.rule_key}|${f.match}`)).map(f => ({ rule: f.rule_key, message: f.message, match: f.match, fix: f.suggested_fix }))
      if (list.length) facts.wording[keyOf(p.path)] = list.slice(0, 20)
      const money = new Set([...amountsIn([text]).keys()].map(k => k.replace(/^\D+/, '')))      // prices are looked after by the key-fact card
      if (guard.figures.figures.length) r.unapprovedNumbers.filter(n => !money.has(sameAmount(n))).forEach(n => numbers.add(n))
    }
    facts.numbers = [...numbers].slice(0, 20)
  }
  return facts
}

/* ---- the check ---- */
export type CheckResult = { first: boolean; changed: number; found: number; finished: number; open: number; pages: number; thin: boolean; unread: number; cards: Card[] }
export async function checkChanges(anchorId: string, o: { by?: string | null; extra?: string; sure?: boolean } = {}): Promise<CheckResult | { error: string; broken?: true; lost?: number }> {
  if (running.has(anchorId)) return { error: 'This website is being checked right now. Give it a minute.' }
  running.add(anchorId)
  try {
    const site = await siteOf(anchorId); if (!site) return { error: 'No live address is registered for this website.' }
    const [old, stored] = await Promise.all([loadSnapshot(anchorId), loadCards(anchorId)]), began = Date.now(), visit = reader(site.scope, began + READ_MS)
    const extra: string[] = []
    if (o.extra) {
      let u: URL | null = null; try { u = new URL(o.extra, site.scope.origin) } catch { /* below */ }
      if (!u || bare(u.hostname) !== site.scope.host || !ownPage(site.scope, u.pathname)) return { error: `This address is not part of this website. It should start with ${homeUrl(site.scope)}` }
      const h = await visit(u.pathname); if (h.status !== 200 || h.outside) return { error: `This page does not open yet (${h.outside ? 'it leads to another website' : h.status || 'no answer'}). A new page needs a few minutes after publishing.` }
      extra.push(u.pathname)
    }
    const got = await readSite(site.scope, visit, old, extra); if ('error' in got) return got
    const lost = got.gone.filter(g => !g.movedTo).length, before = Object.keys(old?.pages ?? {}).length
    if (!o.sure && lost > 5 && lost > before * 0.3) return { broken: true, lost, error: `${lost} of ${before} pages do not open. This looks like a failed publish, so EventPilot kept its last look. Open the website in a private window. If pages are missing there too, undo the last publish of its code, then check again.` }
    const unseen = new Set(old ? old.unseen ?? [] : got.unread.map(keyOf))
    if (old) for (const k of [...unseen]) if (got.pages[k]) { old.pages[k] ??= got.pages[k]; unseen.delete(k) }       // it was there from the start, only unread: not a new page

    const thin = unreadable(got.pages), now = new Date().toISOString(), make = (d: Draft): Card => ({ ...d, id: crypto.randomUUID(), at: now, status: 'open', steps: [], said: {}, by: o.by ?? null })
    const knownForms = new Set([...Object.values(old?.scripts ?? {}).flatMap(s => s.forms), ...Object.values(old?.pages ?? {}).flatMap(p => p.forms)]), knownDanger = new Set(Object.values(old?.scripts ?? {}).flatMap(s => s.danger)), now_ = Object.values(got.scripts)
    const inScripts = { forms: old ? [...new Set(now_.flatMap(s => s.forms))].filter(f => !knownForms.has(f)) : [], danger: [...new Set(now_.flatMap(s => s.danger))].filter(d => !knownDanger.has(d)) }
    // The first look only remembers the website. Something risky that is already there is reported all the same.
    const drafts = old ? findChanges(old.pages, got.pages, got.gone, site.event, site.scope.base, inScripts) : findChanges({}, got.pages, [], null, site.scope.base, inScripts).flatMap((d): Draft[] => { const adds = (d.adds ?? []).filter(a => a.type === 'danger'); return adds.length ? [{ ...d, kind: 'added', title: 'Something risky was already on the website', adds, pages: [...new Set(adds.map(a => a.page).filter(Boolean))], what: ['Found at the first look'] }] : [] })
    const open = stored.filter(s => s.card.status === 'open'), { cards, fresh } = joinCards(open.map(s => s.card), drafts, got.gone, make)

    if (cards.length) {
      const [guard, accepted, forms] = await Promise.all([loadGuard(anchorId).catch(() => null), loadAccepted(anchorId), checkedForms(site, cards, now, Date.now() - began < FORMS_BEFORE_MS)]), parts = reader(site.scope, Date.now() + PARTS_MS)
      const ready = await each(cards.map(card => ({ card, facts: NO_FACTS }) as Stored), 2, async s => { if (s.card.status === 'open') s.facts = await factsFor(s.card, site, got.pages, got.unread, parts, guard, accepted, forms); judge(s, site, got.pages, null); return s })
      for (const s of ready) if (!(await saveCard(anchorId, s))) return { error: 'The check ran, but its result could not be saved. Try again.' }
      await closeTasks(ready.map(s => s.card))
    }
    // Last, so a check that failed half-way finds the same changes again.
    if (!(await save(anchorId, PAGES, now, { at: now, pages: got.pages, scripts: got.scripts, ...(thin ? { thin } : {}), unread: got.unread.slice(0, 50), unseen: [...unseen] } satisfies Snapshot))) return { error: 'The check ran, but its result could not be saved. Try again.' }
    await prune(anchorId, stored)
    return { first: !old, changed: drafts.length, found: fresh.length, finished: fresh.filter(c => c.status === 'done').length, open: cards.filter(c => c.status === 'open').length, pages: Object.keys(got.pages).length, thin, unread: got.unread.length, cards }
  } finally { running.delete(anchorId) }
}

/** A website of a series has an approved setup for forms: a new form is compared with it right away. Other websites get the test enquiry only. */
async function checkedForms(site: Site, cards: Card[], now: string, time: boolean): Promise<Ctx['forms']> {
  const ids = new Set(cards.filter(c => c.status === 'open').flatMap(c => c.adds ?? []).filter(a => a.type === 'form').map(a => a.id)); if (!ids.size || !site.series) return {}
  const last = await lastForms(site.anchorId).catch(() => null), fresh = last && Date.parse(now) - Date.parse(last.at) < 5 * 60_000 ? last : time ? await runForms(site.anchorId).catch(() => null) : null
  return fresh && 'forms' in fresh ? Object.fromEntries(fresh.forms.filter(f => ids.has(f.id) && f.ours).map(f => [f.id, { name: f.name, problems: [...(f.problem ? [f.problem] : []), ...f.findings.filter(x => x.level === 'fix').map(x => x.title)] }])) : {}
}
async function prune(anchorId: string, stored: Stored[]) {
  const old = stored.filter(s => s.card.status === 'done').slice(30).map(s => CARD + s.card.id)
  if (old.length) await table().delete().eq('event_id', anchorId).in('path', old)
}

/* ---- the screen ---- */
export async function changesView(anchorId: string): Promise<ChangesView | { error: string }> {
  const [site, snap, stored] = await Promise.all([siteOf(anchorId), loadSnapshot(anchorId), loadCards(anchorId)])
  if (!site) return { error: 'No live address is registered for this website.' }
  const cards = stored.map(s => s.card), open = cards.filter(c => c.status === 'open').sort((a, b) => a.at.localeCompare(b.at)), texts: ChangesView['texts'] = {}
  for (const c of open) for (const p of c.pages) { const s = snap?.pages[keyOf(p)]; if (s) texts[p] = { title: s.title, description: s.description } }
  const suggest = Object.fromEntries(open.filter(c => c.kind === 'gone' && snap).map(c => [c.id, closest(c.lines ?? [], c.pages[0], snap!.pages)]).filter(([, p]) => p)) as Record<string, string>
  return { suggest, at: snap?.at ?? null, pages: Object.keys(snap?.pages ?? {}).length, thin: !!snap?.thin, unread: snap?.unread ?? [], origin: site.scope.origin, base: site.scope.base, series: site.series, console: site.console, open, done: cards.filter(c => c.status === 'done').slice(0, 12), texts, paths: Object.values(snap?.pages ?? {}).filter(p => !p.noindex).map(p => p.path).sort() }
}

/** One writer per card at a time, always on the stored copy, so an answer given while the daily job runs is never lost. */
const queue = new Map<string, Promise<unknown>>()
async function onCard<T>(anchorId: string, cardId: string, fn: (s: Stored | undefined) => Promise<T>): Promise<T> {
  const k = anchorId + cardId, mine = (queue.get(k) ?? Promise.resolve()).catch(() => {}).then(async () => { const { data } = await table().select('findings').eq('event_id', anchorId).eq('path', CARD + cardId).maybeSingle(); return fn(data?.findings as Stored | undefined) })
  queue.set(k, mine); try { return await mine } finally { if (queue.get(k) === mine) queue.delete(k) }
}

/** A person's answer: to a question of a step, or "Fine as it is" for one item (key 'fine:<item>'). value null takes it back. */
export async function sayOn(anchorId: string, cardId: string, a: { key: string; value: string | null; to?: string; meta?: { title: string; description: string } }, who: { name: string; approver: boolean }): Promise<{ card: Card } | { error: string; status?: number }> {
  if (running.has(anchorId)) return { error: 'The website is being checked right now. Try again in a minute.', status: 409 }
  const [site, snap] = await Promise.all([siteOf(anchorId), loadSnapshot(anchorId)])
  return onCard(anchorId, cardId, async s => {
  if (running.has(anchorId)) return { error: 'The website is being checked right now. Try again in a minute.', status: 409 }
  if (!site || !snap || !s?.card) return { error: 'This change was not found. Reload the page.', status: 404 }
  if (s.card.status === 'done') return { error: 'This change is already finished.', status: 409 }
  const now = new Date().toISOString(), entry = { by: who.name, at: now }
  if (a.key.startsWith('fine:')) {
    const item = s.card.steps.flatMap(x => x.items).find(i => `fine:${i.id}` === a.key); if (!item) return { error: 'This point is no longer on the list. Reload the page.', status: 404 }
    if (item.fixed) return { error: 'This one has to be corrected. It cannot be marked as fine.', status: 400 }
    if (item.approver && !who.approver) return { error: 'Only an approver of this website can confirm this. The approvers are listed under Access.', status: 403 }
  } else {
    const ask = s.card.steps.find(x => x.ask?.id === a.key)?.ask; if (!ask || (a.value !== null && !ask.options.some(x => x.value === a.value))) return { error: 'This question is no longer open. Reload the page.', status: 404 }
  }
  if (a.value === null) { delete s.card.said[a.key]; if (a.key === 'gone') delete s.card.said.to } else s.card.said[a.key] = { value: a.value.slice(0, 40), ...entry }
  if (a.to && a.key === 'gone') s.card.said.to = { value: a.to.slice(0, 200), ...entry }
  if (a.meta && a.key === 'meta') s.card.meta = { title: a.meta.title.slice(0, 120), description: a.meta.description.slice(0, 320), at: now }
  judge(s, site, snap.pages, who.name)
  if (!(await saveCard(anchorId, s))) return { error: 'Your answer could not be saved. Try again.', status: 500 }
  await closeTasks([s.card])
  return { card: s.card }
  })
}

/* ---- telling people (daily job) ---- */
export async function openCount(anchorId: string): Promise<number> {
  const { count } = await table().select('path', { count: 'exact', head: true }).eq('event_id', anchorId).like('path', `\\_\\_change\\_\\_:%`).eq('content_hash', 'open')
  return count ?? 0
}
/** Cards nobody has been told about yet, and cards open for three days that become a task. */
export async function dueCards(anchorId: string): Promise<{ name: string; untold: Card[]; late: Card[]; markTold: () => Promise<void>; markTask: (id: string, taskId: string) => Promise<void> }> {
  const [site, stored] = await Promise.all([siteOf(anchorId), loadCards(anchorId)]), open = stored.filter(s => s.card.status === 'open'), untold = open.filter(s => !s.card.told)
  return {
    name: site?.name ?? 'Website', untold: untold.map(s => s.card), late: open.map(s => s.card).filter(c => needsTask(c, Date.now())),
    markTold: async () => { for (const { card } of untold) await onCard(anchorId, card.id, async s => { if (s) { s.card.told = new Date().toISOString(); await saveCard(anchorId, s) } }) },
    markTask: async (id, taskId) => { await onCard(anchorId, id, async s => { if (s) { s.card.taskId = taskId; await saveCard(anchorId, s); await closeTasks([s.card]) } }) },
  }
}
export const stepsLeft = (c: Card) => leftTo(c.steps)
/** One task per late change, for the person who pressed the button, otherwise the first person told about this website. In that person's own name, so nobody is reminded as the one who
    assigned it; the Task Manager's usual overdue rules apply. Never the Super Admin: this is the team's work (Madhu, 1 Jan 2027). */
export async function makeTask(anchorId: string, siteName: string, c: Card, link: string): Promise<string | null> {
  const [{ data: type }, { data: told }] = await Promise.all([supabaseAdmin.from('task_manager_task_types').select('id').eq('label', 'Web Dev').maybeSingle(), supabaseAdmin.from('website_admin_recipients').select('staff_id').eq('event_id', anchorId)])
  const ids = [c.by, ...(told ?? []).map(r => r.staff_id as string)].filter((x): x is string => !!x), { data: staff } = ids.length ? await supabaseAdmin.from('staff_members').select('id, email, access_enabled').in('id', ids) : { data: [] }
  const who = ids.find(i => (staff ?? []).some(p => p.id === i && p.access_enabled !== false && !isSuperAdminEmail(p.email as string))); if (!type?.id || !who) return null
  const todo = c.steps.filter(s => s.state === 'todo').map((s, i) => `${i + 1}. ${s.title}`).join('\n')
  const { data, error } = await supabaseAdmin.from('task_manager_tasks').insert({ description: `${siteName}: finish the website change “${c.title}”`.slice(0, 300), assigned_by: who, assigned_to: who, task_type_id: type.id, deadline: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), status: 'Not-Started', priority: 'Medium', remarks: `This change went live more than three days ago and has open steps.\n\nOpen it here: ${link}\n\nStill to do:\n${todo}\n\nThe task closes by itself when the last step is done.` }).select('id').single()
  if (error) console.error('[site-changes] task:', error.message)
  return (data?.id as string | undefined) ?? null
}
async function closeTasks(cards: Card[]) {
  const ids = cards.filter(c => c.status === 'done' && c.taskId).map(c => c.taskId as string)
  if (ids.length) await supabaseAdmin.from('task_manager_tasks').update({ status: 'Completed' }).in('id', ids)
}
