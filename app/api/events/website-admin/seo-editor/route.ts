import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canApprove } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { recordVersion, markPublished, listVersions, restoreSnapshot } from '@/app/lib/website-admin/versions'
import { EMPTY_OVERRIDES, OVERRIDES_FILE, needsApproval, validateOverrides, type SeoOverrides } from '@/app/lib/website-admin/seo-overrides'
import { githubAppConfigured, commitRepoFile } from '@/app/lib/website-admin/github-app'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import { siteByAnchor } from '@/app/lib/website-admin/sites'
import { eventFactsFor, sharedPages, SEO_KIND } from '@/app/lib/website-admin/site-setup-store'
import { checkLinks } from '@/app/lib/website-admin/featured-check'

/* SEO editor: titles/descriptions, redirects, Organization data.
   GET  ?event_id=X                         -> the live settings, the pending change (if any) and recent versions of kind 'seo'.
   POST {event_id, action:'submit', settings, note}   -> validates; text-only changes by an editor publish straight away, anything else becomes a pending change for an approver.
   POST {event_id, action:'publish', version_id}      -> approver/admin publishes a pending version (also used for a restored version).
   POST {event_id, action:'reject' | 'restore', version_id}
   Publishing = audit entry FIRST (strict), then commit website-admin-overrides.json to that website's own repo main as the GitHub app; a GitHub Action applies it to the site.
   A website on a shared domain (worldaishow.com) needs no repo: its router reads the published version from /api/public/site-setup every few minutes and puts it into the pages. */

const KIND = SEO_KIND
const UNREAD = 'The list of websites could not be read, so nothing was changed. Try again in a minute.'
const asOverrides = (x: unknown): SeoOverrides => (x && typeof x === 'object' ? { ...EMPTY_OVERRIDES, ...(x as object) } as SeoOverrides : EMPTY_OVERRIDES)

async function live(eventId: string): Promise<{ id: string | null; settings: SeoOverrides }> {
  const { data } = await supabaseAdmin.from('website_versions').select('id, snapshot').eq('event_id', eventId).eq('kind', KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  return data ? { id: data.id as string, settings: asOverrides(data.snapshot) } : { id: null, settings: EMPTY_OVERRIDES }
}

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const shared = !!(await sharedPages((await siteByAnchor(eventId))?.siteUrl))
  const [l, versions, profile, event] = await Promise.all([live(eventId), listVersions(eventId, KIND, 20), siteProfile(eventId), shared ? eventFactsFor(eventId) : null])
  const pending = versions.find(v => v.status === 'pending') ?? null
  return NextResponse.json({ role, canApprove: canApprove(role), publishReady: shared || (githubAppConfigured() && !!profile?.repo), shared: shared ? { event, seriesHome: !!profile?.seriesHome } : null, live: l.settings, pending: pending ? { id: pending.id, note: pending.note, created_at: pending.created_at, settings: asOverrides(pending.snapshot), restored_from: pending.restored_from } : null,
    versions: versions.map(v => ({ id: v.id, status: v.status, note: v.note, created_at: v.created_at, published_at: v.published_at, restored_from: v.restored_from })) })
}

async function publishVersion(req: NextRequest, eventId: string, versionId: string, approverId: string | null, via: string) {
  const { data: v } = await supabaseAdmin.from('website_versions').select('id, snapshot, status, kind').eq('id', versionId).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
  if (!v || v.status !== 'pending') return NextResponse.json({ error: 'That change is no longer pending.' }, { status: 409 })
  const mine = await sharedPages((await siteByAnchor(eventId))?.siteUrl)
  if (mine === 'unknown') return NextResponse.json({ error: UNREAD }, { status: 503 })
  if (mine) return publishShared(req, eventId, versionId, v.snapshot, mine, approverId, via)
  if (!githubAppConfigured()) return NextResponse.json({ error: 'Publishing to the website is not switched on yet (GitHub connection not set on the server). The change stays pending.' }, { status: 503 })
  const site = await siteProfile(eventId)
  if (!site?.repo) return NextResponse.json({ error: 'Publishing is not set up for this website. The change stays pending.' }, { status: 503 })
  const checked = validateOverrides(v.snapshot)
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
  const before = (await live(eventId)).settings
  const audited = await logWebsiteAudit(req, { eventId, action: 'seo_publish_started', targetType: 'website_version', targetId: versionId, before, after: checked.value, note: via })
  if (!audited) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was published.' }, { status: 500 })
  try {
    const sha = await commitRepoFile(site.repo, { path: OVERRIDES_FILE, text: JSON.stringify(checked.value, null, 2) + '\n', message: `Website Admin: SEO settings (${via})`, branch: 'main' })
    await markPublished(versionId, approverId)
    await logWebsiteAudit(req, { eventId, action: 'seo_published', targetType: 'website_version', targetId: versionId, note: `commit ${sha.slice(0, 7)}` })
    return NextResponse.json({ ok: true, commit: sha.slice(0, 7), message: 'Published. The site updates in about 2–3 minutes.' })
  } catch (e) {
    await logWebsiteAudit(req, { eventId, action: 'seo_publish_failed', targetType: 'website_version', targetId: versionId, note: e instanceof Error ? e.message : 'unknown' })
    return NextResponse.json({ error: 'Publishing failed. The change stays pending; try again.' }, { status: 502 })
  }
}

/** A website on a shared domain: marking the version as published IS the publishing. */
async function publishShared(req: NextRequest, eventId: string, versionId: string, snapshot: unknown, mine: (p: string) => boolean, approverId: string | null, via: string) {
  const checked = validateOverrides(snapshot, mine)
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
  const before = (await live(eventId)).settings
  if (!(await logWebsiteAudit(req, { eventId, action: 'seo_publish_started', targetType: 'website_version', targetId: versionId, before, after: checked.value, note: via }))) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was published.' }, { status: 500 })
  if (!(await markPublished(versionId, approverId))) return NextResponse.json({ error: 'Publishing failed. The change stays pending; try again.' }, { status: 502 })
  await logWebsiteAudit(req, { eventId, action: 'seo_published', targetType: 'website_version', targetId: versionId, note: 'shared domain' })
  return NextResponse.json({ ok: true, message: 'Published. The website shows it within about 10 minutes.' })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; action?: string; settings?: unknown; note?: string; version_id?: string } | null
  const eventId = body?.event_id ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  const role = await websiteRole(session, eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const sid = session?.sid ?? null

  if (body?.action === 'submit') {
    const mine = await sharedPages((await siteByAnchor(eventId))?.siteUrl)
    if (mine === 'unknown') return NextResponse.json({ error: UNREAD }, { status: 503 })
    const checked = validateOverrides(body.settings, mine ?? undefined)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const before = (await live(eventId)).settings
    if (JSON.stringify(before) === JSON.stringify(checked.value)) return NextResponse.json({ error: 'Nothing has changed.' }, { status: 400 })
    // One settings file holds SEO, links and banners. If a change is waiting for approval, saving another now could be silently overwritten when it is approved (or overwrite it), so settle that one first.
    const waiting = (await listVersions(eventId, KIND, 5)).find(v => v.status === 'pending')
    if (waiting) return NextResponse.json({ error: 'A change is waiting for approval (see the banner at the top of the SEO tab). An approver needs to approve or reject it before another change can be saved.' }, { status: 409 })
    // A menu/footer link to a page that has been deleted would put a dead link on every page: refuse newly added ones that are definitely gone.
    const had = new Set(Object.values(before.featured ?? {}).flat().map(i => i.path ?? i.url))
    const fresh = Object.values(checked.value.featured).flat().filter(i => i.path && !had.has(i.path))
    if (fresh.length) {
      const { data: site } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
      try {
        const res = await checkLinks(new URL(site?.live_url as string).origin, fresh)
        const gone = fresh.filter(i => res[i.path as string]?.status === 'missing')
        if (gone.length) return NextResponse.json({ error: `These pages no longer exist on the site: ${gone.map(i => i.path).join(', ')}. Pick another page or remove the link.` }, { status: 400 })
      } catch { /* site not reachable from here: do not block on a check we could not make */ }
    }
    const direct = !needsApproval(before, checked.value)
    const ver = await recordVersion({ eventId, kind: KIND, snapshot: checked.value, note: (body.note ?? '').slice(0, 300) || undefined, createdBy: sid, status: 'pending' })
    if (!ver) return NextResponse.json({ error: 'Could not save the change.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'seo_submitted', targetType: 'website_version', targetId: ver.id, before, after: checked.value, note: direct ? 'text only' : 'needs approval' })
    if (direct) return publishVersion(req, eventId, ver.id, sid, 'text-only change by an editor')
    return NextResponse.json({ ok: true, pending: true, message: 'Saved. Redirects, Organization data, event details and menu/footer links need an approver before they go live.' })
  }

  if (!body?.version_id) return NextResponse.json({ error: 'version_id required' }, { status: 400 })
  if (body.action === 'publish') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can publish this change.' }, { status: 403 })
    return publishVersion(req, eventId, body.version_id, sid, 'approved')
  }
  if (body.action === 'reject') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can reject a change.' }, { status: 403 })
    await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).eq('status', 'pending')
    await logWebsiteAudit(req, { eventId, action: 'seo_rejected', targetType: 'website_version', targetId: body.version_id })
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'restore') {
    const { data: old } = await supabaseAdmin.from('website_versions').select('id').eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
    if (!old) return NextResponse.json({ error: 'Version not found.' }, { status: 404 })
    const ver = await restoreSnapshot(body.version_id, sid)
    if (!ver) return NextResponse.json({ error: 'Could not create the restore.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'seo_restore_requested', targetType: 'website_version', targetId: ver.id, note: `from ${body.version_id}` })
    return NextResponse.json({ ok: true, pending: true, message: 'Restore saved as a pending change. An approver publishes it.' })
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}
