import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { scanSite } from '@/app/lib/website-admin/content-scan'
import { notifyWebsiteAdmins } from '@/app/lib/website-admin/notify'
import { quietWebsites } from '@/app/lib/website-admin/site-in-setup'
import { knownTools, setupTools } from '@/app/lib/website-admin/setup-store'
import { compare, scanTracking, scanWebsite } from '@/app/lib/website-admin/tracking'
import { liveRegister } from '@/app/lib/website-admin/tracking-register'
import { DEFAULT_ALERTS, evaluate, fetchDaily, REMIND, reminderDue, TODO } from '@/app/lib/website-admin/visit-alerts'
import { alertsStart, liveAlerts } from '@/app/lib/website-admin/visit-alerts-store'
import { dubaiNow } from '@/app/lib/website-admin/daily-summary-time'
import { checkCodeChanges, checkCodeLock } from '@/app/lib/website-admin/website-code-store'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import { siteUrl } from '@/app/lib/badges/client-approval'
import { homeUrl, scopeOf } from '@/app/lib/website-admin/scope'

/* GET /api/cron/website-content-check   Auth: Authorization: Bearer <CRON_SECRET>   Scheduled daily by .github/workflows/website-content-check.yml.
   It also compares each site's live tracking with its approved register (Tracking tab) and tells the same people about tags that are NEW and not approved.
   For a World AI Show website it also tells them when the shared GitHub account can edit the code while its protected parts are not locked, and when protected files changed without an administrator.
   For every registered, non-archived site that has people chosen to be told: re-check pages whose text changed and tell them ONLY about findings that are new since the last scan. */
export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const { data: recips } = await supabaseAdmin.from('website_admin_recipients').select('event_id')
  const inSetup = await quietWebsites(), eventIds = [...new Set((recips ?? []).map(r => r.event_id as string))].filter(id => !inSetup.has(id))      // a website that is still being set up is not checked yet
  const out: Record<string, string> = {}
  for (const eventId of eventIds) {
    const { data: site } = await supabaseAdmin.from('event_sites').select('commissioning_state').eq('event_id', eventId).maybeSingle()
    if (!site || site.commissioning_state === 'archived') continue
    try { out[eventId + ':tracking'] = await trackingDrift(eventId) } catch (e) { out[eventId + ':tracking'] = `failed: ${e instanceof Error ? e.message : 'unknown'}` }
    try { out[eventId + ':visits'] = await visitCheck(eventId) } catch (e) { out[eventId + ':visits'] = `failed: ${e instanceof Error ? e.message : 'unknown'}` }
    try { out[eventId + ':code'] = await checkCodeLock(eventId, siteUrl()) } catch (e) { out[eventId + ':code'] = `failed: ${e instanceof Error ? e.message : 'unknown'}` }
    try { out[eventId + ':code-changes'] = await checkCodeChanges(eventId, siteUrl()) } catch (e) { out[eventId + ':code-changes'] = `failed: ${e instanceof Error ? e.message : 'unknown'}` }
    const r = await scanSite(eventId)
    if (r.error) { out[eventId] = `skipped: ${r.error}`; continue }
    const fresh = (r.results ?? []).filter(p => p.isNew.length)
    out[eventId] = `${r.pages} pages, ${r.rechecked} re-checked, ${r.newCount} new`
    if (!fresh.length) continue
    const lines = fresh.slice(0, 12).map(p => `${p.path}: ${p.isNew.slice(0, 3).map(f => `${f.message} ("${f.match}")`).join('; ')}`)
    const link = `/admin/websites/${eventId}`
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
  const scope = scopeOf(site?.live_url as string | undefined)
  if (!scope) return 'no website'
  const full = await setupTools(eventId).catch(() => null), scan = await (full ? scanWebsite : scanTracking)(homeUrl(scope))
  if (scan.error || !scan.found.length) return `scan problem: ${scan.error ?? 'nothing found'}`   // never alert on a scan that failed
  const bad = compare(reg.register, scan).filter(v => v.status === 'unapproved')
  const keys = bad.map(v => v.key).sort()
  const { data: prev } = await supabaseAdmin.from('website_content_state').select('findings, checked_at').eq('event_id', eventId).eq('path', '__tracking__').maybeSingle()
  const before = knownTools(prev ? { keys: ((prev.findings ?? []) as { key: string }[]).map(f => f.key), at: String(prev.checked_at) } : null, full)
  const fresh = bad.filter(v => !before.has(v.key))
  await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path: '__tracking__', content_hash: keys.join(','), findings: keys.map(key => ({ key })), checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  if (fresh.length) {
    const list = fresh.map(v => `${v.type} ${v.id} (${v.detail})`)
    await notifyWebsiteAdmins(eventId, {
      subject: `Website tracking: ${fresh.length} tag(s) not on the approved list`,
      html: `<p>The daily check found tracking on the website that is <b>not on the approved list</b>:</p><ul>${list.map(l => `<li>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('')}</ul><p>If it is legitimate, add it under Website &gt; Tracking; if not, it should be removed from Tag Manager. Nothing was changed on the site.</p>`,
      bellTitle: 'Website tracking: unapproved tag', bellBody: `${fresh.length} tag(s) are not on the approved list. Open Tracking.`, link: `/admin/websites/${eventId}`,
    })
  }
  return `${scan.found.length} found, ${bad.length} not approved, ${fresh.length} new`
}

/* Web-visit alerts: yesterday vs the same weekday over the previous 4 weeks, against the thresholds the team saved (Traffic alerts tab). Once per day per site (last alerted date kept under the reserved path '__visits__'). */
async function visitCheck(eventId: string): Promise<string> {
  const [a, { from }] = await Promise.all([liveAlerts(eventId), alertsStart(eventId)]), { today } = dubaiNow()
  if (!a) return remindToSwitchOn(eventId, from, today)
  if (!a.enabled) return 'switched off'
  if (from && today < from) return `starts on ${from}: the cookie banner went on less than 30 days ago`
  const d = await fetchDaily(eventId, a.leads.event_name)
  if ('error' in d) return `skipped: ${d.error}`      // a failed read never raises an alert
  const ev = evaluate(a, d.days)
  if (!ev.yesterday) return 'not enough days'
  const day = ev.yesterday.date
  const { data: prev } = await supabaseAdmin.from('website_content_state').select('content_hash').eq('event_id', eventId).eq('path', '__visits__').maybeSingle()
  if (prev?.content_hash === day) return `already checked ${day}`
  await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path: '__visits__', content_hash: day, findings: ev.alerts, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  if (!ev.alerts.length) return `${day}: ${ev.yesterday.sessions} visits, no alert`
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  await notifyWebsiteAdmins(eventId, {
    subject: `Website visits: ${ev.alerts.length} alert(s) for ${d.host}`,
    html: `<p>Yesterday's figures for <b>${esc(d.host)}</b> crossed a threshold set in Website &gt; Traffic alerts:</p><ul>${ev.alerts.map(x => `<li>${esc(x.text)}<br><b>What to do:</b> ${esc(TODO[x.key] ?? '')}</li>`).join('')}</ul><p><a href="${siteUrl()}/admin/websites/${eventId}">Open this website in EventPilot</a></p><p>Figures come from Google Analytics and only count visitors who accepted cookies. Nothing was changed on the site.</p>`,
    bellTitle: 'Website visits: alert', bellBody: ev.alerts[0].text, link: `/admin/websites/${eventId}`,
  })
  return `${day}: ${ev.alerts.length} alert(s) sent`
}

/* Nobody has decided about the alerts yet, and there are now four weeks of comparable visits: tell the people of this website, with the two buttons they can press. Weekly, three times at most
   (kept under the reserved path '__visits_reminder__'); the to-do on the website's overview stays until somebody decides. */
async function remindToSwitchOn(eventId: string, from: string | null, today: string): Promise<string> {
  if (!from || today < from) return 'not set up'
  const { data: prev, error } = await supabaseAdmin.from('website_content_state').select('content_hash, checked_at').eq('event_id', eventId).eq('path', '__visits_reminder__').maybeSingle()
  if (error) return `skipped: ${error.message}`
  const sent = Number(prev?.content_hash ?? 0) || 0
  if (!reminderDue({ decided: false, from, today, sent, lastSent: (prev?.checked_at as string | null) ?? null })) return `not set up, reminded ${sent}x`
  const d = await fetchDaily(eventId, DEFAULT_ALERTS.leads.event_name)
  if ('error' in d) return `reminder skipped: ${d.error}`     // no figures to compare: asking people to switch it on would be pointless
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const name = (await siteProfile(eventId).catch(() => null))?.name ?? d.host, link = `/admin/websites/${eventId}/traffic-alerts`
  const reached = await notifyWebsiteAdmins(eventId, {
    subject: `${name}: please switch on the traffic alerts`,
    html: `<p>EventPilot now has four full weeks of visits for <b>${esc(name)}</b>, so it can warn you when visits or enquiries change sharply.</p><p><b>What to do (one minute):</b></p><ol><li><a href="${siteUrl()}${link}">Open Traffic alerts for this website</a>.</li><li>Press <b>Switch on</b>. The suggested settings are fine to start with.</li><li>If this website does not need alerts, press <b>Not needed</b> instead.</li></ol><p>Either way the reminder stops${sent + 1 < REMIND.times ? '; otherwise it comes again in a week' : '. This is the last one'}.</p>`,
    bellTitle: 'Switch on the traffic alerts', bellBody: `${name}: EventPilot now has enough visits to compare with. Open Traffic alerts and press Switch on.`, link,
  })
  if (!reached) return 'reminder: nobody to tell'
  await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path: '__visits_reminder__', content_hash: String(sent + 1), findings: [], checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  return `reminder ${sent + 1} sent`
}
