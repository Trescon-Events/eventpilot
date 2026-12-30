import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canManageSectionForEvent, hasSectionAccessForEvent } from '@/app/lib/ops/section-access'
import { clientIp, logOpsAccess } from '@/app/lib/ops/audit'
import { knownStaffId } from '@/app/lib/badges/service'
import { boothLink, deleteBooth, downloadLink, filesOf, newToken, readyFiles, type BoothRow } from '@/app/lib/booths/service'
import { BOOTH_TYPES, missingSlots, slotsFor, type NewBooth } from '@/app/lib/booths/spec'

/* The team's side of booth artwork.
   GET  ?event_id=                     every booth, its files and what is missing (view)
   GET  ?event_id=&download=<file id>  a 5-minute download link; every download is logged (view)
   POST { event_id, action, … }        add | settings | update | changes | approve | new_link | link_off | delete (manage)
   Gate: admin, ops.booths.view / ops.booths.manage, or assigned to Booth Artwork. */

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id')
  if (!eventId) return bad('event_id required')
  const session = getSession(req)
  if (!(await hasSectionAccessForEvent(session, eventId, 'booths'))) return bad('Not authorized.', 403)

  const [{ data: event }, { data: rows, error }, { data: settings }, canManage] = await Promise.all([
    supabaseAdmin.from('events').select('name').eq('id', eventId).maybeSingle(),
    supabaseAdmin.from('booth_artwork').select('*').eq('event_id', eventId).order('company_name'),
    supabaseAdmin.from('booth_artwork_settings').select('*').eq('event_id', eventId).maybeSingle(),
    canManageSectionForEvent(session, eventId, 'booths'),
  ])
  if (error) return bad('Could not load the booths.', 500)
  const booths = (rows ?? []) as BoothRow[]
  const files = await filesOf(booths.map(b => b.id))

  const wanted = req.nextUrl.searchParams.get('download')
  if (wanted) {
    const file = files.find(f => f.id === wanted && f.ready_at), booth = booths.find(b => b.id === file?.booth_id)
    if (!file || !booth) return bad('File not found.', 404)
    await logOpsAccess({ eventId, actorType: 'staff', actorId: await knownStaffId(session?.sid), action: 'booth_artwork_downloaded', targetType: 'booth_artwork_file', targetId: file.id, meta: { booth_id: booth.id, slot: file.slot }, ip: clientIp(req) })
    return NextResponse.json({ url: await downloadLink(booth, file) })
  }

  return NextResponse.json({
    event_name: event?.name ?? '', can_manage: canManage, settings: settings ?? null,
    booths: booths.map(b => {
      const ready = readyFiles(b, files.filter(f => f.booth_id === b.id))
      const labels = new Map(slotsFor(b.booth_type, b.is_corner).map(s => [s.key, s.label]))
      return {
        id: b.id, company_name: b.company_name, booth_type: b.booth_type, booth_number: b.booth_number, is_corner: b.is_corner, status: b.status, link_off: b.link_off,
        first_name: b.first_name, last_name: b.last_name, email: b.email, mobile: b.mobile, submitted_at: b.submitted_at, team_note: b.team_note,
        link: canManage ? boothLink(b.token) : null, missing: missingSlots(b.booth_type, b.is_corner, ready.map(f => f.slot)),
        files: ready.map(f => ({ id: f.id, slot: f.slot, label: labels.get(f.slot) ?? f.slot, name: f.file_name, size: Number(f.size_bytes) })),
      }
    }),
  }, { headers: { 'Cache-Control': 'no-store' } })
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const httpsUrl = (v: unknown): string | null | false => {
  const s = text(v, 1000); if (!s) return null
  try { return new URL(s).protocol === 'https:' ? s : false } catch { return false }
}
const validBooth = (v: unknown): NewBooth | null => {
  const b = v as Partial<NewBooth> | null, company = text(b?.company_name, 200)
  if (!company || !BOOTH_TYPES.includes(b!.booth_type!)) return null
  return { company_name: company, booth_type: b!.booth_type!, booth_number: text(b!.booth_number, 40), is_corner: b!.is_corner === true && b!.booth_type !== '1x2' }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const eventId = typeof body?.event_id === 'string' ? body.event_id : null
  if (!body || !eventId) return bad('event_id required')
  const session = getSession(req)
  if (!(await canManageSectionForEvent(session, eventId, 'booths'))) return bad('Not authorized.', 403)
  const by = await knownStaffId(session?.sid)
  const audit = (action: string, targetId?: string, meta?: Record<string, unknown>) =>
    logOpsAccess({ eventId, actorType: 'staff', actorId: by, action: `booth_artwork_${action}`, targetType: 'booth_artwork', targetId, meta, ip: clientIp(req) })

  if (body.action === 'add') {
    const items = Array.isArray(body.booths) ? body.booths.map(validBooth) : []
    if (!items.length || items.length > 300 || items.some(i => !i)) return bad('Add between 1 and 300 booths, each with a company and a booth type.')
    const { data, error } = await supabaseAdmin.from('booth_artwork').insert(items.map(i => ({ ...i!, event_id: eventId, token: newToken(), created_by: by }))).select('id')
    if (error) return bad('Could not add the booths.', 500)
    await audit('added', undefined, { count: data.length })
    return NextResponse.json({ ok: true, added: data.length })
  }
  if (body.action === 'settings') {
    const urls = { guide_1x2_url: httpsUrl(body.guide_1x2_url), guide_2x2_url: httpsUrl(body.guide_2x2_url), guide_3x3_url: httpsUrl(body.guide_3x3_url), floor_plan_url: httpsUrl(body.floor_plan_url) }
    if (Object.values(urls).includes(false)) return bad('Links must start with https://')
    const deadline = text(body.deadline, 10)
    if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return bad('Please pick a valid date.')
    const { error } = await supabaseAdmin.from('booth_artwork_settings').upsert({ event_id: eventId, ...urls, deadline, updated_by: by, updated_at: new Date().toISOString() })
    if (error) return bad('Could not save.', 500)
    await audit('settings_saved')
    return NextResponse.json({ ok: true })
  }

  const { data: row } = await supabaseAdmin.from('booth_artwork').select('*').eq('id', String(body.id ?? '')).eq('event_id', eventId).maybeSingle()
  if (!row) return bad('Booth not found.', 404)
  const booth = row as BoothRow
  const reviewed = { reviewed_by: by, reviewed_at: new Date().toISOString() }
  let patch: Record<string, unknown>
  switch (body.action) {
    case 'update': {
      const b = validBooth(body); if (!b) return bad('Add a company and a booth type.')
      // A different size or corner changes which panels are needed, so submitted artwork can't silently become incomplete.
      if ((b.booth_type !== booth.booth_type || b.is_corner !== booth.is_corner) && (booth.status === 'submitted' || booth.status === 'approved')) return bad('Ask for changes first: a different booth type needs different artwork.', 409)
      patch = b; break
    }
    case 'changes': {
      const note = text(body.note, 2000); if (!note) return bad('Write what needs to change. The exhibitor sees this note.')
      if (booth.status !== 'submitted' && booth.status !== 'approved') return bad('This artwork has not been submitted yet.', 409)
      patch = { status: 'changes', team_note: note, ...reviewed }; break
    }
    case 'approve':
      if (booth.status !== 'submitted') return bad('Only submitted artwork can be approved.', 409)
      patch = { status: 'approved', team_note: null, ...reviewed }; break
    case 'new_link': patch = { token: newToken(), link_off: false }; break
    case 'link_off': patch = { link_off: true }; break
    case 'delete':
      await deleteBooth(booth); await audit('deleted', booth.id, { company: booth.company_name })
      return NextResponse.json({ ok: true })
    default: return bad('Unknown action.')
  }
  const { data: saved, error } = await supabaseAdmin.from('booth_artwork').update(patch).eq('id', booth.id).eq('status', booth.status).select('id')
  if (error) return bad('Could not save.', 500)
  if (!saved?.length) return bad('This booth has just changed. Please reload the page.', 409)
  await audit(String(body.action), booth.id)
  return NextResponse.json({ ok: true })
}
