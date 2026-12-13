import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { scanSite } from '@/app/lib/website-admin/content-scan'
import { notifyWebsiteAdmins } from '@/app/lib/website-admin/notify'

/* GET /api/cron/website-content-check   Auth: Authorization: Bearer <CRON_SECRET>   Scheduled daily by .github/workflows/website-content-check.yml.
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
