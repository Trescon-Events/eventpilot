import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { BoothError, boothByToken, filesOf, finishUpload, partUrl, readyFiles, startUpload, submitBooth } from '@/app/lib/booths/service'
import { canEdit, slotsFor } from '@/app/lib/booths/spec'

/* The exhibitor's side of booth artwork. No login: the private link (43-character random token) is the key, and it reaches one booth only.
   GET   what this booth has to send, and what has arrived
   POST  { action: 'start' | 'part' | 'finish' | 'submit', … }   files go straight to private storage, never through this server
   Never returns file links: exhibitors can replace a file, only signed-in staff can download one. */

const GONE = () => NextResponse.json({ error: 'This link is not active. Please ask your Trescon contact for a new one.' }, { status: 404 })

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const b = await boothByToken((await params).token)
  if (!b) return GONE()
  const [{ data: event }, { data: settings }, files] = await Promise.all([
    supabaseAdmin.from('events').select('name, public_name').eq('id', b.event_id).maybeSingle(),
    supabaseAdmin.from('booth_artwork_settings').select('*').eq('event_id', b.event_id).maybeSingle(),
    filesOf([b.id]),
  ])
  return NextResponse.json({
    event_name: event?.public_name || event?.name || '', company_name: b.company_name, booth_type: b.booth_type, booth_number: b.booth_number, is_corner: b.is_corner,
    status: b.status, editable: canEdit(b.status), team_note: b.status === 'changes' ? b.team_note : null,
    contact: { first_name: b.first_name ?? '', last_name: b.last_name ?? '', email: b.email ?? '', mobile: b.mobile ?? '' },
    deadline: settings?.deadline ?? null, guide_url: settings?.[`guide_${b.booth_type}_url`] ?? null, floor_plan_url: settings?.floor_plan_url ?? null,
    slots: slotsFor(b.booth_type, b.is_corner),
    files: readyFiles(b, files).map(f => ({ slot: f.slot, name: f.file_name, size: Number(f.size_bytes) })),
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const b = await boothByToken((await params).token)
  if (!b) return GONE()
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  try {
    switch (body?.action) {
      case 'start': return NextResponse.json(await startUpload(b, body.slot, body.name, body.size))
      case 'part': return NextResponse.json({ url: await partUrl(b, body.file_id, body.part) })
      case 'finish': await finishUpload(b, body.file_id); return NextResponse.json({ ok: true })
      case 'submit': await submitBooth(b, body); return NextResponse.json({ ok: true })
      default: return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }
  } catch (e) {
    if (e instanceof BoothError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('[booth-artwork] exhibitor request failed:', e)
    return NextResponse.json({ error: 'Something went wrong on our side. Please try again.' }, { status: 500 })
  }
}
