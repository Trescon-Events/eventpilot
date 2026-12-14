import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { scanSite } from '@/app/lib/website-admin/content-scan'
import { notifyWebsiteAdmins } from '@/app/lib/website-admin/notify'
import { compare, scanTracking } from '@/app/lib/website-admin/tracking'
import { liveRegister } from '@/app/lib/website-admin/tracking-register'

/* GET /api/cron/website-content-check   Auth: Authorization: Bearer <CRON_SECRET>   Scheduled daily by .github/workflows/website-content-check.yml.
   It also compares each site's live tracking with its approved register (Tracking tab) and tells the same people about tags that are NEW and not approved.
   For every registered, non-archived site that has people chosen to be told: re-check pages whose text changed and tell them ONLY about findings that are new since the last scan. */
export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const { data: recips } = await supabaseAdmin.from('website_admin_recipients').select('event_id')
  const eventIds = [...new Set((recips ?? []).map(r => r.event_id as string))]
  const out: Record<string, string> = {}
  for (const eventId of eventIds) {
    const { data: site } = await supabaseAdmin.from('event_sites').select('commissioning_state').eq('event_id', eventId).maybeSingle()
    if (!site || site.commissioning_state === 'archived') continue
    try { out[eventId + ':tracking'] = await trackingDrift(eventId) } catch (e) { out[eventId + ':tracking'] = `failed: ${e instanceof Error ? e.message : 'unknown'}` }
    const r = await scanSite(eventId)
    if (r.error) { out[eventId] = `skipped: ${r.error}`; continue }
    const fresh = (r.results ?? []).filter(p => p.isNew.length)
    out[eventId] = `${r.pages} pages, ${r.rechecked} re-checked, ${r.newCount} new`
    if (!fresh.length) continue
    const lines = fresh.slice(0, 12).map(p => `${p.path}: ${p.isNew.slice(0, 3).map(f => `${f.message} ("${f.match}")`).join('; ')}`)
    const link = `/admin/events/${eventId}/website-admin`
    await notifyWebsiteAdmins(eventId, {
      subject: `Website content: ${r.newCount} new guideline issue(s)`,
      html: `<p>The daily website check found <b>${r.newCount}</b> new guideline issue(s) on ${fresh.length} page(s). These are warnings; nothing was changed on the site.</p><ul>${lines.map(l => `<li>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('')}</ul><p>Open Website Admin &gt; Content check to see everything.</p>`,
      bellTitle: 'Website content: new guideline issues', bellBody: `${r.newCount} new issue(s) on ${fresh.length} page(s). Open Content check.`, link,
    })
  }
  return NextResponse.json({ ok: true, sites: out })
}

/* Tracking drift: only when an approved register exists. "New" = not approved now and not already reported (last reported set kept in website_content_state under the reserved path '__tracking__'). */
async function trackingDrift(eventId: string): Promise<string> {
  const reg = await liveRegister(eventId)
  if (!reg) return 'no approved list: skipped'
  const { data: site } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
  let origin = ''; try { origin = new URL(site?.live_url as string).origin } catch { return 'no website' }
  const scan = await scanTracking(origin)
  if (scan.error || !scan.found.length) return `scan problem: ${scan.error ?? 'nothing found'}`   // never alert on a scan that failed
  const bad = compare(reg.register, scan).filter(v => v.status === 'unapproved')
  const keys = bad.map(v => v.key).sort()
  const { data: prev } = await supabaseAdmin.from('website_content_state').select('findings').eq('event_id', eventId).eq('path', '__tracking__').maybeSingle()
  const before = new Set(((prev?.findings ?? []) as { key: string }[]).map(f => f.key))
  const fresh = bad.filter(v => !before.has(v.key))
  await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path: '__tracking__', content_hash: keys.join(','), findings: keys.map(key => ({ key })), checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  if (fresh.length) {
    const list = fresh.map(v => `${v.type} ${v.id} (${v.detail})`)
    await notifyWebsiteAdmins(eventId, {
      subject: `Website tracking: ${fresh.length} tag(s) not on the approved list`,
      html: `<p>The daily check found tracking on the website that is <b>not on the approved list</b>:</p><ul>${list.map(l => `<li>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('')}</ul><p>If it is legitimate, add it under Website &gt; Tracking; if not, it should be removed from Tag Manager. Nothing was changed on the site.</p>`,
      bellTitle: 'Website tracking: unapproved tag', bellBody: `${fresh.length} tag(s) are not on the approved list. Open Tracking.`, link: `/admin/events/${eventId}/website-admin`,
    })
  }
  return `${scan.found.length} found, ${bad.length} not approved, ${fresh.length} new`
}
