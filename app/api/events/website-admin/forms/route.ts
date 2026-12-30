import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { siteByAnchor } from '@/app/lib/website-admin/sites'
import { isMagure } from '@/app/lib/website-admin/site-forms'
import { allForms, lastForms, runForms, saveForms } from '@/app/lib/website-admin/site-forms-store'

/* The forms of a website. Reads the website and HubSpot; changes neither.
   GET  ?event_id=X            -> the last result, or {report: null}
   GET  ?event_id=X&q=text     -> forms in HubSpot whose name contains every word (at most 20)
   POST {event_id, action: 'run'}                  -> checks now (up to about a minute)
   POST {event_id, action: 'link'|'unlink', form}  -> notes in EventPilot that a form belongs to this website although no page shows it (for example one sent as a link) */
export const maxDuration = 120
const ID = /^[0-9a-f-]{36}$/i
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const NO_LIST = 'EventPilot could not read the names of the forms in HubSpot. Try again in a few minutes.'

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? '', q = (req.nextUrl.searchParams.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!ID.test(eventId)) return bad('event_id required')
  if (!(await websiteRole(getSession(req), eventId))) return bad('Not authorized.', 403)
  if (q.length) {
    try { const all = await allForms(); return NextResponse.json({ forms: all.filter(f => !isMagure(f.name) && q.every(w => f.name.toLowerCase().includes(w))).sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')).slice(0, 20).map(f => ({ id: f.id, name: f.name })) }) } catch { return bad(NO_LIST, 502) }
  }
  try { const site = await siteByAnchor(eventId); return NextResponse.json({ report: site ? await lastForms(site.anchorId) : null }) } catch { return bad('The last check could not be loaded.', 500) }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; action?: string; form?: string } | null, eventId = b?.event_id ?? ''
  if (!ID.test(eventId)) return bad('event_id required')
  if (!(await websiteRole(getSession(req), eventId))) return bad('Not authorized.', 403)
  try {
    if (b!.action === 'link' || b!.action === 'unlink') {
      const site = await siteByAnchor(eventId), last = site && await lastForms(site.anchorId), form = String(b!.form ?? '').toLowerCase()
      if (!site || !last) return bad('Check the website first.', 409)
      if (!ID.test(form)) return bad('Choose a form.')
      if (b!.action === 'link') {
        const all = await allForms().catch(() => null), listed = all?.find(f => f.id === form)
        if (!all) return bad(NO_LIST, 502)
        if (!listed) return bad('This form does not exist in HubSpot any more.', 404)
        if (isMagure(listed.name)) return bad('This form belongs to Magure.', 403)
        if (last.linked.length >= 40) return bad('That is too many forms for one website.')
      }
      const linked = b!.action === 'link' ? [...new Set([...last.linked, form])] : last.linked.filter(x => x !== form)
      await saveForms(site.anchorId, { ...last, linked, forms: b!.action === 'unlink' ? last.forms.filter(f => !(f.id === form && f.linked)) : last.forms })
      void logWebsiteAudit(req, { eventId, action: b!.action === 'link' ? 'form_added' : 'form_removed', targetType: 'form', targetId: form })
      if (b!.action === 'unlink') return NextResponse.json({ report: await lastForms(site.anchorId) })
    } else if (b!.action !== 'run') return bad('Unknown action.')
    const r = await runForms(eventId)
    if ('error' in r) return NextResponse.json(r, { status: 409 })
    if (b!.action === 'run') void logWebsiteAudit(req, { eventId, action: 'forms_checked', note: `${r.forms.length} forms on ${r.pages} pages, ${r.forms.reduce((n, f) => n + f.findings.filter(x => x.level === 'fix').length, 0)} to fix` })
    return NextResponse.json({ report: r })
  } catch (e) { console.error('[site-forms]', e instanceof Error ? e.message : e); return bad('The check failed. Nothing was changed; try again.', 500) }
}
