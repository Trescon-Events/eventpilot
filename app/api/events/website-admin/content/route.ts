import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { checkWith, generateOptions, loadGuard, type FieldKind } from '@/app/lib/website-admin/content-guard'
import { getUrl, visibleText } from '@/app/lib/website-admin/crawl'

/* Content guard API for website text.
   POST {event_id, action:'status'}                                        -> which guidelines are in force (own / fallback / none), for the banner.
   POST {event_id, action:'check', items:[{key, text, surface?}]}          -> rule findings per item (warnings only; nothing is blocked).
   POST {event_id, action:'generate', kind, path, current, instruction?}   -> three options written from the reference docs, each already checked.
   Anyone with Website Admin access for the event may use it. */

const PATH_RE = /^\/[A-Za-z0-9\-_./]*$/

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; action?: string; items?: { key: string; text: string; surface?: 'social' | 'long_form' }[]; kind?: FieldKind; path?: string; current?: string; instruction?: string } | null
  const eventId = body?.event_id ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const guard = await loadGuard(eventId)
  if (!guard) return NextResponse.json({ error: 'Event not found.' }, { status: 404 })
  const meta = { usedFallback: guard.usedFallback, sourceEventName: guard.sourceEventName, noDocs: guard.noDocs, guidelinesVersion: guard.guidelinesVersion }

  if (body?.action === 'status') return NextResponse.json(meta)

  if (body?.action === 'check') {
    const items = (body.items ?? []).slice(0, 60)
    return NextResponse.json({ ...meta, results: items.map(i => ({ key: i.key, ...checkWith(guard, String(i.text ?? '').slice(0, 20000), i.surface === 'long_form' ? 'long_form' : 'social') })) })
  }

  if (body?.action === 'generate') {
    const kind = body.kind === 'page_description' ? 'page_description' : body.kind === 'page_title' ? 'page_title' : null
    if (!kind || !body.path || !PATH_RE.test(body.path)) return NextResponse.json({ error: 'kind and a valid page path are required.' }, { status: 400 })
    if (!process.env.GEMINI_API_KEY) return NextResponse.json({ error: 'Text generation is not configured on the server.' }, { status: 503 })
    const { data: site } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
    let pageText = ''
    try { if (site?.live_url) { const r = await getUrl(new URL(body.path, site.live_url as string).toString()); if (r.ok) pageText = visibleText(await r.text()) } } catch { /* generate without page text */ }
    const current = String(body.current ?? '').slice(0, 400)
    const brandSuffix = body.path !== '/' && current.includes(' | ') ? ` | ${current.split(' | ').pop()}` : ''
    try {
      const options = await generateOptions(guard, { kind, path: body.path, current, pageText, brandSuffix, instruction: String(body.instruction ?? '').slice(0, 400) || undefined })
      void logWebsiteAudit(req, { eventId, action: 'content_generated', targetType: kind, targetId: body.path, note: guard.usedFallback ? `guidelines from ${guard.sourceEventName}` : `guidelines v${guard.guidelinesVersion}` })
      return NextResponse.json({ ...meta, options })
    } catch (e) {
      const { isQuotaError, QUOTA_ERROR_MESSAGE } = await import('@/app/lib/gemini-error')
      if (isQuotaError(e)) return NextResponse.json({ error: QUOTA_ERROR_MESSAGE }, { status: 429 })
      console.error('[website-content] generate failed:', e instanceof Error ? e.message : e)
      return NextResponse.json({ error: 'Generation failed. Try again.' }, { status: 500 })
    }
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}
