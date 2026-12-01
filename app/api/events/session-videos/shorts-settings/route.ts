import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { supabaseAdmin } from '@/app/lib/supabase'
import { uploadPublicAsset } from '@/app/lib/events/storage'
import { requireVideos } from '@/app/lib/session-videos/service'
import { mergeShortsConfig, SHORTS_DEFAULTS, withGuidanceHistory } from '@/app/lib/session-videos/shorts-logic'
import { senderFor } from '@/app/lib/badges/client-approval'

/* The Shorts template (Admin Console → Creative Templates → Shorts), per event. Permission sae.videos.manage, like the other video templates.
   GET ?event_id                         → { config, defaults }
   PUT { event_id, config }              → save (event_thumbnail_settings.shorts_config)
   POST multipart { event_id, kind, file } kind = mark | cover_logo | music → { url } (kept as an unsaved draft until Save) */

const UUID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!UUID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const a = await requireVideos(req, eventId); if ('error' in a) return a.error
  const { data } = await supabaseAdmin.from('event_thumbnail_settings').select('shorts_config').eq('event_id', eventId).maybeSingle()
  return NextResponse.json({ config: mergeShortsConfig(data?.shorts_config), defaults: SHORTS_DEFAULTS, saved: !!data?.shorts_config })
}

export async function PUT(req: NextRequest) {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const eventId = typeof b.event_id === 'string' ? b.event_id : ''
  if (!UUID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const a = await requireVideos(req, eventId); if ('error' in a) return a.error
  // the guidance a save replaces is kept in its history (restorable from the template page)
  const { data: cur } = await supabaseAdmin.from('event_thumbnail_settings').select('shorts_config').eq('event_id', eventId).maybeSingle()
  const prev = cur?.shorts_config ? mergeShortsConfig(cur.shorts_config) : null
  const incoming = mergeShortsConfig(b.config)
  const config = withGuidanceHistory(prev, { ...incoming, guidance_history: prev?.guidance_history ?? [] }, (await senderFor(a.session.sid)).name)
  const { error } = await supabaseAdmin.from('event_thumbnail_settings').upsert({ event_id: eventId, shorts_config: config, updated_at: new Date().toISOString() }, { onConflict: 'event_id' })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, config })
}

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null)
  const eventId = String(form?.get('event_id') ?? ''), kind = String(form?.get('kind') ?? ''), file = form?.get('file')
  if (!UUID.test(eventId) || !(file instanceof File) || !['mark', 'cover_logo', 'music'].includes(kind)) return NextResponse.json({ error: 'event_id, kind and file required' }, { status: 400 })
  const a = await requireVideos(req, eventId); if ('error' in a) return a.error
  const buf = Buffer.from(await file.arrayBuffer())
  if (kind === 'music') {
    const ext = (file.name.match(/\.(mp3|m4a|aac|wav)$/i)?.[1] ?? '').toLowerCase()
    if (!ext) return NextResponse.json({ error: 'Please upload the music as MP3, M4A, AAC or WAV.' }, { status: 400 })
    if (buf.length > 30 * 1024 * 1024) return NextResponse.json({ error: 'That music file is over 30 MB.' }, { status: 400 })
    const type = ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : 'audio/mp4'
    const url = await uploadPublicAsset(`events/${eventId}/shorts/music-${Date.now()}.${ext}`, buf, type)
    return NextResponse.json({ url })
  }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return NextResponse.json({ error: 'Please upload a PNG, JPG or WebP image.' }, { status: 400 })
  if (buf.length > 20 * 1024 * 1024) return NextResponse.json({ error: 'That image is over 20 MB.' }, { status: 400 })
  const meta = await sharp(buf, { limitInputPixels: 200_000_000 }).metadata().catch(() => null)
  if (!meta?.width || !meta.height) return NextResponse.json({ error: 'That file could not be read as an image.' }, { status: 400 })
  // Any shape: a transparent logo is trimmed to what is drawn; a logo on its own background (e.g. a sponsor's box) is kept whole.
  const base = sharp(buf, { limitInputPixels: 200_000_000 })
  const png = await (meta.hasAlpha ? base.trim() : base).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer()
  const url = await uploadPublicAsset(`events/${eventId}/shorts/${kind}-${Date.now()}.png`, png, 'image/png')
  const out = await sharp(png).metadata()
  return NextResponse.json({ url, width: out.width, height: out.height, transparent: !!meta.hasAlpha })
}
