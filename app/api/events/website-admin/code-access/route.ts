import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canManageCodeAccess } from '@/app/lib/website-admin/access'
import { siteProfile, type SiteProfile } from '@/app/lib/website-admin/profiles'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { setupContext } from '@/app/lib/website-admin/setup-store'
import { websitesInSetup } from '@/app/lib/website-admin/site-in-setup'
import { siteByAnchor } from '@/app/lib/website-admin/sites'
import { codeSeries } from '@/app/lib/website-admin/website-code'
import { changeAccess, codeView } from '@/app/lib/website-admin/website-code-store'
import { listAccess, setAccess, removeAccess, githubUserExists, USERNAME_RE, repoLabel, type AccessLevel } from '@/app/lib/website-admin/github-access'

/* GET    /api/events/website-admin/code-access?event_id=X                         — people who can edit the site's code (admins + approvers of this site)
   POST   /api/events/website-admin/code-access?event_id=X {github_username, level:'edit'|'view', note?} — invite, or change the level
   DELETE /api/events/website-admin/code-access?event_id=X&github_username=Y        — remove access / cancel a pending invitation
   World AI Show websites (website-code.ts) answer differently: everybody who can open the website sees who has access; approvers and admins give or take it, and only for the one shared account:
   POST {level:'edit'|'view'}, DELETE. A GitHub username is refused there: every new person takes a paid seat.
   Only this website's own repository is ever touched; admin-level GitHub accounts are read-only here. Every change is audited. */

const EVENT_ID_RE = /^[0-9a-f-]{36}$/i

async function gate(req: NextRequest): Promise<{ err: NextResponse; eventId?: undefined; site?: undefined } | { err?: undefined; eventId: string; site: { repo: NonNullable<SiteProfile['repo']> } }> {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!EVENT_ID_RE.test(eventId)) return { err: NextResponse.json({ error: 'event_id required' }, { status: 400 }) }
  const role = await websiteRole(getSession(req), eventId)
  if (!canManageCodeAccess(role)) return { err: NextResponse.json({ error: 'Only admins and approvers of this site can manage code access.' }, { status: 403 }) }
  const site = await siteProfile(eventId)
  if (!site?.repo) return { err: NextResponse.json({ error: 'Code access is not set up for this website.' }, { status: 404 }) }
  return { eventId, site: { repo: site.repo } }
}

/** A website of a series, with what this person may do there. While a website is being set up, the approvers of its series look after it. */
async function ofSeries(req: NextRequest): Promise<{ eventId: string; url: string; can: boolean } | NextResponse | null> {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''; if (!EVENT_ID_RE.test(eventId)) return null
  const url = (await siteByAnchor(eventId))?.siteUrl; if (!url || !codeSeries(url)) return null
  let role = await websiteRole(getSession(req), eventId)
  if (!canManageCodeAccess(role) && (await websitesInSetup()).has(eventId)) { const c = await setupContext(req, eventId); if (!('error' in c)) role = c.role }
  return role ? { eventId, url, can: canManageCodeAccess(role) } : NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
}
const broken = (e: unknown) => { console.error('[code-access]', e instanceof Error ? e.message : e); return NextResponse.json({ error: 'This could not be read. Try again in a minute.' }, { status: 503 }) }
async function change(req: NextRequest, s: { eventId: string; can: boolean }, want: 'edit' | 'view' | 'none') {
  if (!s.can) return NextResponse.json({ error: 'Only approvers of this website and administrators can change who may edit the code.' }, { status: 403 })
  const r = await changeAccess(req, s.eventId, want)
  return 'error' in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true, message: r.message })
}

export async function GET(req: NextRequest) {
  try { const s = await ofSeries(req); if (s) return s instanceof NextResponse ? s : NextResponse.json(await codeView(s.eventId, s.url, s.can, req.nextUrl.searchParams.has('again'))) } catch (e) { return broken(e) }
  const g = await gate(req); if (g.err) return g.err
  return NextResponse.json({ repo: repoLabel(g.site.repo), ...(await listAccess(g.site.repo)) })
}

export async function POST(req: NextRequest) {
  try {
    const s = await ofSeries(req); if (s instanceof NextResponse) return s
    if (s) {
      const b = await req.json().catch(() => null) as Record<string, unknown> | null
      if (!b || Object.keys(b).some(k => k !== 'level')) return NextResponse.json({ error: 'Only the shared account can be given access here.' }, { status: 400 })
      return b.level === 'edit' || b.level === 'view' ? await change(req, s, b.level) : NextResponse.json({ error: "level must be 'edit' or 'view'." }, { status: 400 })
    }
  } catch (e) { return broken(e) }
  const g = await gate(req); if (g.err) return g.err
  const b = await req.json().catch(() => null) as { github_username?: string; level?: string; note?: string } | null
  const login = (b?.github_username ?? '').trim().replace(/^@/, '')
  if (!USERNAME_RE.test(login)) return NextResponse.json({ error: 'Enter a valid GitHub username (letters, numbers, hyphens), not an email.' }, { status: 400 })
  if (b?.level !== 'edit' && b?.level !== 'view') return NextResponse.json({ error: "level must be 'edit' or 'view'." }, { status: 400 })
  if (!(await githubUserExists(login))) return NextResponse.json({ error: `GitHub has no user called "${login}".` }, { status: 400 })
  const r = await setAccess(g.site.repo, login, b.level as AccessLevel)
  if (!r.ok) return NextResponse.json({ error: r.error, needsPermission: !!r.needsPermission }, { status: r.needsPermission ? 409 : 502 })
  await logWebsiteAudit(req, { eventId: g.eventId, action: 'code_access_set', targetType: 'github_user', targetId: login, after: { level: b.level, result: r.status, repo: repoLabel(g.site.repo) }, note: b.note?.slice(0, 200) })
  return NextResponse.json({ ok: true, result: r.status })
}

export async function DELETE(req: NextRequest) {
  try {
    const s = await ofSeries(req); if (s instanceof NextResponse) return s
    if (s) return req.nextUrl.searchParams.has('github_username') ? NextResponse.json({ error: 'Only the shared account can lose access here.' }, { status: 400 }) : await change(req, s, 'none')
  } catch (e) { return broken(e) }
  const g = await gate(req); if (g.err) return g.err
  const login = (req.nextUrl.searchParams.get('github_username') ?? '').trim()
  if (!USERNAME_RE.test(login)) return NextResponse.json({ error: 'github_username required' }, { status: 400 })
  const r = await removeAccess(g.site.repo, login)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 })
  await logWebsiteAudit(req, { eventId: g.eventId, action: 'code_access_removed', targetType: 'github_user', targetId: login, before: { repo: repoLabel(g.site.repo) } })
  return NextResponse.json({ ok: true })
}
