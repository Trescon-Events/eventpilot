import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canManageCodeAccess } from '@/app/lib/website-admin/access'
import { siteProfile, type SiteProfile } from '@/app/lib/website-admin/profiles'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { listAccess, setAccess, removeAccess, githubUserExists, USERNAME_RE, repoLabel, type AccessLevel } from '@/app/lib/website-admin/github-access'

/* GET    /api/events/website-admin/code-access?event_id=X                         — people who can edit the site's code (admins + approvers of this site)
   POST   /api/events/website-admin/code-access?event_id=X {github_username, level:'edit'|'view', note?} — invite, or change the level
   DELETE /api/events/website-admin/code-access?event_id=X&github_username=Y        — remove access / cancel a pending invitation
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

export async function GET(req: NextRequest) {
  const g = await gate(req); if (g.err) return g.err
  return NextResponse.json({ repo: repoLabel(g.site.repo), ...(await listAccess(g.site.repo)) })
}

export async function POST(req: NextRequest) {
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
  const g = await gate(req); if (g.err) return g.err
  const login = (req.nextUrl.searchParams.get('github_username') ?? '').trim()
  if (!USERNAME_RE.test(login)) return NextResponse.json({ error: 'github_username required' }, { status: 400 })
  const r = await removeAccess(g.site.repo, login)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 })
  await logWebsiteAudit(req, { eventId: g.eventId, action: 'code_access_removed', targetType: 'github_user', targetId: login, before: { repo: repoLabel(g.site.repo) } })
  return NextResponse.json({ ok: true })
}
