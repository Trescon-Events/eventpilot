import { NextRequest, NextResponse } from 'next/server'
import { getSession, type TcsSession } from '@/app/lib/access/session'
import { hasEventPermission } from '@/app/lib/access/event-access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { recordUsage } from '@/app/lib/content/copy-library'
import { resolveEffectiveRules } from '@/app/lib/content/resolve-validation-rules'
import { validateText } from '@/app/lib/content/validate'
import { enqueueJob, PIPELINE_KINDS, type JobKind } from './jobs'
import { checkChapters, cleanTags, eventFigureHits, titleProblems, unresolvedPlaceholders, voiceSummaries, suggestSessions, type Chapter, type Segment, type VoiceRow } from './logic'
import { sessionSpeakers } from './speakers'
import { abortMultipart, completeMultipart, deleteObject, deletePrefix, keysFor, videoPrefix, listParts, presignGet, publicMediaUrl, presignPart, startMultipart, UPLOAD_PART_SIZE, videoStorageConfigured } from './storage'
import { playlistStatus } from './playlists'
import { cuesFingerprint, loadCues } from './cues'
import { getKit } from './kit'
import { deleteVideo, eventChannel, tokenFor } from './youtube'
import { randomBytes } from 'node:crypto'

/* Session videos — access and every action. Nothing here publishes or sends anything. The original is only ever read (removing a video deletes OUR uploaded copy and its derived files). */

export class VideoError extends Error { constructor(message: string, public status = 400) { super(message) } }
const actor = (by: string | null) => (by && /^[0-9a-f-]{36}$/i.test(by) ? by : null)

export async function requireVideos(req: NextRequest, eventId: string): Promise<{ session: TcsSession } | { error: NextResponse }> {
  const session = getSession(req)
  if (!session) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!(session.adm || (await hasEventPermission(session.sid, eventId, 'sae.videos.manage')))) return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  return { session }
}

export async function videoOf(id: string, eventId: string) {
  const { data } = await supabaseAdmin.from('session_videos').select('*').eq('id', id).eq('event_id', eventId).maybeSingle()
  if (!data) throw new VideoError('Video not found.', 404)
  return data as Record<string, unknown> & { id: string; event_id: string; status: string; original_path: string | null; upload_id: string | null; agenda_session_id: string | null; duration_s: number | null }
}

/** The event's speaker sessions with their speakers' names, for the file-name match and the dropdown. */
export async function matchSessions(eventId: string) {
  const { data: ses } = await supabaseAdmin.from('event_agenda_sessions').select('id, title, content_type, start_timestamp, track_id').eq('event_id', eventId).eq('session_type', 'speaker_session').order('start_timestamp')
  const ids = (ses ?? []).map(s => s.id as string)
  const { data: links } = ids.length ? await supabaseAdmin.from('event_agenda_session_speakers').select('session_id, speaker_id').in('session_id', ids) : { data: [] }
  const spIds = [...new Set((links ?? []).map(l => l.speaker_id as string))]
  const { data: sp } = spIds.length ? await supabaseAdmin.from('event_speakers').select('id, name, public_name').in('id', spIds) : { data: [] }
  const nm = new Map((sp ?? []).map(s => [s.id as string, ((s.public_name as string | null) || (s.name as string))]))
  return (ses ?? []).map(s => ({ id: s.id as string, title: s.title as string, content_type: (s.content_type as string | null) ?? null, starts: (s.start_timestamp as string | null) ?? null, speakers: (links ?? []).filter(l => l.session_id === s.id).map(l => nm.get(l.speaker_id as string)).filter((x): x is string => !!x) }))
}

// ── upload ───────────────────────────────────────────────────────────────────

/** A session id from the browser must be one of THIS event's speaker sessions (never another event's: its speakers and thumbnail would follow). */
function checkSession(sessionId: string | null, sessions: Array<{ id: string }>) {
  if (sessionId && !sessions.some(s => s.id === sessionId)) throw new VideoError('That is not a speaker session of this event.')
}

export async function createVideo(eventId: string, b: { file_name?: unknown; size?: unknown; content_type?: unknown; agenda_session_id?: unknown }, by: string | null) {
  if (!videoStorageConfigured()) throw new VideoError('Video storage is not set up yet (VIDEO_R2_* on Railway).', 503)
  const name = typeof b.file_name === 'string' ? b.file_name.trim() : ''
  const size = typeof b.size === 'number' && isFinite(b.size) ? Math.floor(b.size) : 0
  const type = typeof b.content_type === 'string' && /^video\//.test(b.content_type) ? b.content_type : 'video/mp4'
  const sessionId = typeof b.agenda_session_id === 'string' ? b.agenda_session_id : null
  if (!name || size <= 0) throw new VideoError('file_name and size are required.')
  if (!/\.(mp4|mov|m4v)$/i.test(name)) throw new VideoError('Upload an MP4 (or MOV) file.')
  if (size > 30 * 1024 ** 3) throw new VideoError('That file is over 30 GB.')
  const sessions = await matchSessions(eventId)
  checkSession(sessionId, sessions)
  const suggestions = suggestSessions(name, sessions.map(s => ({ id: s.id, title: s.title, speakers: s.speakers })))
  const { data, error } = await supabaseAdmin.from('session_videos').insert({ event_id: eventId, source_ref: name, content_type: type, size_bytes: size, status: 'uploading', match_suggestions: suggestions, created_by: actor(by), ...(sessionId ? { agenda_session_id: sessionId } : {}) }).select('id').single()
  if (error) throw new VideoError(error.message, 500)
  const key = keysFor(eventId, data.id as string, name).original
  try {
    const uploadId = await startMultipart(key, type)
    await supabaseAdmin.from('session_videos').update({ original_path: key, upload_id: uploadId }).eq('id', data.id)
    return { id: data.id as string, part_size: UPLOAD_PART_SIZE, parts: Math.ceil(size / UPLOAD_PART_SIZE), suggestions }
  } catch (e) { await supabaseAdmin.from('session_videos').delete().eq('id', data.id); throw e }
}

export async function presignParts(eventId: string, id: string, nums: unknown) {
  const v = await videoOf(id, eventId)
  if (v.status !== 'uploading' || !v.upload_id || !v.original_path) throw new VideoError('This video is not being uploaded.', 409)
  const parts = Array.isArray(nums) ? nums.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 10000).slice(0, 8) : []
  if (!parts.length) throw new VideoError('part_numbers required.')
  return { urls: await Promise.all(parts.map(async n => ({ part: n, url: await presignPart(v.original_path!, v.upload_id!, n) }))) }
}

export async function uploadedParts(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  if (v.status !== 'uploading' || !v.upload_id || !v.original_path) return { parts: [] as Array<{ PartNumber: number; Size: number }> }
  return { parts: (await listParts(v.original_path, v.upload_id)).map(p => ({ PartNumber: p.PartNumber, Size: p.Size })), part_size: UPLOAD_PART_SIZE }
}

/** The browser has sent every part: finish the upload (the parts are read back from storage, so a lost ETag header cannot lose the file) and queue the ingest. */
export async function completeUpload(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  if (v.status !== 'uploading' || !v.upload_id || !v.original_path) throw new VideoError('This video is not being uploaded.', 409)
  const parts = await listParts(v.original_path, v.upload_id)
  const expected = Math.ceil(Number(v.size_bytes ?? 0) / UPLOAD_PART_SIZE)
  if (!parts.length || parts.length < expected) throw new VideoError(`Only ${parts.length} of ${expected} parts arrived. Resume the upload.`, 409)
  await completeMultipart(v.original_path, v.upload_id, parts)
  await supabaseAdmin.from('session_videos').update({ status: 'uploaded', upload_id: null, error: null, updated_at: new Date().toISOString() }).eq('id', id)
  await enqueueJob(id, 'ingest')
}

/** Import a publicly-shared Drive file without OAuth — uses just the API key, so the file must be shared "Anyone with the link". */
export async function createVideoFromDriveLink(eventId: string, b: { url?: unknown; agenda_session_id?: unknown }, by: string | null) {
  const sessionId = typeof b.agenda_session_id === 'string' ? b.agenda_session_id : null
  if (!videoStorageConfigured()) throw new VideoError('Video storage is not set up yet (VIDEO_R2_* on Railway).', 503)
  const url = typeof b.url === 'string' ? b.url.trim() : ''
  const idMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ?? url.match(/[?&]id=([a-zA-Z0-9_-]+)/)
  const fileId = idMatch?.[1] ?? ''
  if (!fileId) throw new VideoError('Could not find a Drive file ID in that URL. Use the "Share" link from Google Drive.')
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY
  if (!apiKey) throw new VideoError('Google Drive API key is not configured.', 503)
  const metaRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=name%2Csize%2CmimeType&key=${apiKey}`)
  if (!metaRes.ok) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const err = await metaRes.json().catch(() => ({}) as any)
    throw new VideoError(`Could not read that Drive file (${metaRes.status}): ${err?.error?.message ?? 'check the file is shared with "Anyone with the link"'}`, 400)
  }
  const meta = await metaRes.json() as { name?: string; size?: string; mimeType?: string }
  if (!meta.name || !meta.size) throw new VideoError('Drive returned no file info — is the file shared with "Anyone with the link"?', 400)
  const size = Number(meta.size)
  if (!size || size <= 0) throw new VideoError('Could not determine the file size.', 400)
  if (size > 30 * 1024 ** 3) throw new VideoError('That file is over 30 GB.', 400)
  const type = typeof meta.mimeType === 'string' && /^video\//.test(meta.mimeType) ? meta.mimeType : 'video/mp4'
  const name = meta.name
  if (!/\.(mp4|mov|m4v)$/i.test(name) && !/^video\//.test(meta.mimeType ?? '')) throw new VideoError('That Drive file does not appear to be a video.', 400)
  const sessions = await matchSessions(eventId)
  checkSession(sessionId, sessions)
  const suggestions = suggestSessions(name, sessions.map(s => ({ id: s.id, title: s.title, speakers: s.speakers })))
  const { data, error } = await supabaseAdmin.from('session_videos').insert({ event_id: eventId, source_ref: name, drive_file_id: fileId, content_type: type, size_bytes: size, status: 'uploading', match_suggestions: suggestions, created_by: actor(by), ...(sessionId ? { agenda_session_id: sessionId } : {}) }).select('id').single()
  if (error) throw new VideoError(error.message, 500)
  const key = keysFor(eventId, data.id as string, name).original
  try {
    const uploadId = await startMultipart(key, type)
    await supabaseAdmin.from('session_videos').update({ original_path: key, upload_id: uploadId }).eq('id', data.id)
    await enqueueJob(data.id as string, 'drive_import')
    return { id: data.id as string, suggestions }
  } catch (e) { await supabaseAdmin.from('session_videos').delete().eq('id', data.id); throw e }
}

export async function createVideoFromDrive(eventId: string, b: { drive_file_id?: unknown; access_token?: unknown; file_name?: unknown; size?: unknown; content_type?: unknown; agenda_session_id?: unknown }, by: string | null) {
  if (!videoStorageConfigured()) throw new VideoError('Video storage is not set up yet (VIDEO_R2_* on Railway).', 503)
  const fileId = typeof b.drive_file_id === 'string' ? b.drive_file_id.trim() : ''
  const token = typeof b.access_token === 'string' ? b.access_token.trim() : ''
  const name = typeof b.file_name === 'string' ? b.file_name.trim() : ''
  const size = typeof b.size === 'number' && isFinite(b.size) ? Math.floor(b.size) : 0
  const type = typeof b.content_type === 'string' && /^video\//.test(b.content_type) ? b.content_type : 'video/mp4'
  const sessionId = typeof b.agenda_session_id === 'string' ? b.agenda_session_id : null
  if (!fileId || !token || !name || size <= 0) throw new VideoError('drive_file_id, access_token, file_name and size are required.')
  if (!/\.(mp4|mov|m4v)$/i.test(name)) throw new VideoError('Only MP4 (or MOV) files are supported.')
  if (size > 30 * 1024 ** 3) throw new VideoError('That file is over 30 GB.')
  const sessions = await matchSessions(eventId)
  checkSession(sessionId, sessions)
  const suggestions = suggestSessions(name, sessions.map(s => ({ id: s.id, title: s.title, speakers: s.speakers })))
  const { data, error } = await supabaseAdmin.from('session_videos').insert({ event_id: eventId, source_ref: name, drive_file_id: fileId, drive_access_token: token, content_type: type, size_bytes: size, status: 'uploading', match_suggestions: suggestions, created_by: actor(by), ...(sessionId ? { agenda_session_id: sessionId } : {}) }).select('id').single()
  if (error) throw new VideoError(error.message, 500)
  const key = keysFor(eventId, data.id as string, name).original
  try {
    const uploadId = await startMultipart(key, type)
    await supabaseAdmin.from('session_videos').update({ original_path: key, upload_id: uploadId }).eq('id', data.id)
    await enqueueJob(data.id as string, 'drive_import')
    return { id: data.id as string, suggestions }
  } catch (e) { await supabaseAdmin.from('session_videos').delete().eq('id', data.id); throw e }
}

/** Find the sample clips of the Name voices step again (a stretch where only that voice speaks, a close-up when there is one). Only before the voices are named. */
export async function refreshVoiceClips(eventId: string, id: string) {
  await videoOf(id, eventId)
  const { data: tr } = await supabaseAdmin.from('session_video_transcripts').select('voices_named_at').eq('session_video_id', id).maybeSingle()
  if (!tr) throw new VideoError('There is no transcript yet.', 409)
  if (tr.voices_named_at) throw new VideoError('The voices are already named for this video.', 409)
  const { data: busy } = await supabaseAdmin.from('video_jobs').select('id').eq('session_video_id', id).eq('kind', 'identify').in('status', ['queued', 'running']).limit(1).maybeSingle()
  if (busy) throw new VideoError('The sample clips are already being found again.', 409)
  await enqueueJob(id, 'identify')
}

/** The producer's choice of sound clean-up for one video: 'standard' (built-in), 'studio' (Audo), or null = follow the worker's default. */
export async function setAudioCleanup(eventId: string, id: string, mode: unknown) {
  await videoOf(id, eventId)
  const m = mode === 'standard' || mode === 'studio' ? mode : null
  await supabaseAdmin.from('session_videos').update({ audio_cleanup: m, updated_at: new Date().toISOString() }).eq('id', id)
}

/** Redo only the sound of the first pass (new sound, same picture), after the choice above changed. Needs the first pass to be finished. */
export async function requestAudioRedo(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  if (!(v.enhance_prep as { session_path?: string | null } | null)?.session_path) throw new VideoError('The first pass has not finished yet. Wait for it, then change the audio.', 409)
  const { data: busy } = await supabaseAdmin.from('video_jobs').select('kind').eq('session_video_id', id).in('kind', ['enhance_prep', 'audio_prep']).in('status', ['queued', 'running']).limit(1).maybeSingle()
  if (busy) throw new VideoError(busy.kind === 'audio_prep' ? 'The sound is already being redone.' : 'The first pass is still running; it will use your choice.', 409)
  await enqueueJob(id, 'audio_prep')
}

export async function removeVideo(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  // Never remove under a running job: it would keep writing files (or a YouTube upload) for a video that no longer exists.
  const { data: busy } = await supabaseAdmin.from('video_jobs').select('kind').eq('session_video_id', id).eq('status', 'running').limit(1).maybeSingle()
  if (busy) throw new VideoError(`Wait for the current step (${String(busy.kind).replace(/_/g, ' ')}) to finish, then remove it.`, 409)
  const ys = String(v.youtube_status ?? '')
  if (v.youtube_video_id && ['published', 'scheduled', 'publishing'].includes(ys)) throw new VideoError('This video is live (or scheduled) on YouTube. Take it down in YouTube Studio first if you really want to replace it.', 409)
  await supabaseAdmin.from('video_jobs').delete().eq('session_video_id', id).eq('status', 'queued')
  // The unlisted approval copy on YouTube goes too (otherwise it stays on the channel with nothing pointing at it).
  if (v.youtube_video_id) {
    try {
      const ch = await eventChannel(eventId)
      await deleteVideo(await tokenFor((v.youtube_connection_id as string | null) ?? ch.connectionId), v.youtube_video_id as string)
    } catch (e) { if ((e as { status?: number }).status === 404 || /not ?found/i.test(e instanceof Error ? e.message : '')) { /* already gone */ } else throw new VideoError(`Could not remove the unlisted copy from YouTube (${e instanceof Error ? e.message : String(e)}). Try again, or delete it in YouTube Studio.`, 502) }
  }
  if (v.upload_id && v.original_path) await abortMultipart(v.original_path, v.upload_id)
  // The whole folder: original, proxy, audio, clean-up (prep) files, preview, final render, voice clips — not just the first three (fixed 30 Nov 2026).
  await deletePrefix(videoPrefix(eventId, id))
  for (const k of [v.original_path, v.proxy_path as string | null, v.audio_path as string | null]) if (k && !k.startsWith(videoPrefix(eventId, id))) await deleteObject(k)
  await supabaseAdmin.from('session_videos').delete().eq('id', id)
}

// ── session, voices, text ────────────────────────────────────────────────────

export async function setSession(eventId: string, id: string, sessionId: unknown) {
  const v = await videoOf(id, eventId)
  // Voices, text and lower thirds are made for one session's speakers: once voices are named, moving the video to another session would leave
  // them pointing at the wrong people. Remove the video and upload it on the right session instead.
  if (v.agenda_session_id && v.agenda_session_id !== sessionId) {
    const { data: tr } = await supabaseAdmin.from('session_video_transcripts').select('voices_named_at').eq('session_video_id', id).maybeSingle()
    if (tr?.voices_named_at) throw new VideoError('The voices are already named for this session — remove the video and upload it on the right session instead.', 409)
  }
  if (sessionId !== null && (typeof sessionId !== 'string' || !(await matchSessions(eventId)).some(s => s.id === sessionId))) throw new VideoError('That is not a speaker session of this event.')
  await supabaseAdmin.from('session_videos').update({ agenda_session_id: sessionId, updated_at: new Date().toISOString() }).eq('id', id)
}

export async function saveVoices(eventId: string, id: string, voices: unknown, by: string | null) {
  const v = await videoOf(id, eventId)
  if (!v.agenda_session_id) throw new VideoError('Pick the agenda session first.')
  const { data: t } = await supabaseAdmin.from('session_video_transcripts').select('voices').eq('session_video_id', id).maybeSingle()
  if (!t) throw new VideoError('There is no transcript yet.', 409)
  const speakers = new Set((await sessionSpeakers(eventId, v.agenda_session_id)).map(s => s.id))
  const known = new Set((t.voices as VoiceRow[]).map(x => x.voice_id))
  const next: VoiceRow[] = (Array.isArray(voices) ? voices : []).flatMap((x: Record<string, unknown>) => {
    if (typeof x?.voice_id !== 'string' || !known.has(x.voice_id)) return []
    const rejected = x.rejected === true, sid = typeof x.speaker_id === 'string' && speakers.has(x.speaker_id) ? x.speaker_id : null
    return [{ voice_id: x.voice_id, speaker_id: rejected ? null : sid, rejected }]
  })
  if (next.length !== known.size) throw new VideoError('Every detected voice needs an entry.')
  await supabaseAdmin.from('session_video_transcripts').update({ voices: next, voices_named_at: new Date().toISOString(), voices_named_by: actor(by) }).eq('session_video_id', id)
}

export async function requestTextPack(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  if (!v.agenda_session_id) throw new VideoError('Pick the agenda session first.')
  const { data: t } = await supabaseAdmin.from('session_video_transcripts').select('voices_named_at').eq('session_video_id', id).maybeSingle()
  if (!t?.voices_named_at) throw new VideoError('Name the voices first (choose "Not a speaker" for anyone who is not on the panel).', 409)
  // The description carries the link to the stage's playlist, so the playlist must exist and be chosen BEFORE the text is written (the link is filled in then).
  const pl = await playlistStatus(eventId, v.agenda_session_id)
  if (!pl.ok) throw new VideoError(`Set the YouTube playlist for ${pl.group ?? 'this session'} first (Session Videos → YouTube), then generate the text.`, 409)
  await supabaseAdmin.from('session_videos').update({ status: 'text_pending', error: null, updated_at: new Date().toISOString() }).eq('id', id)
  await enqueueJob(id, 'text_pack')
}

/** Re-checks edited text against the event's rules and the no-event-figures rule, so the findings on screen always describe what is on screen. */
export async function checkText(eventId: string, titles: string[], description: string, chapters: Chapter[], duration: number | null) {
  const rules = await resolveEffectiveRules(eventId, 'long_form').catch(() => [])
  return {
    titles: titles.map(t => validateText(t, rules)), description: validateText(description, rules), event_figures: eventFigureHits([...titles, description].join('\n')),
    chapters: checkChapters(chapters, duration).problems, problems: titleProblems(titles), placeholders: unresolvedPlaceholders(description),
  }
}

export async function saveText(eventId: string, id: string, b: Record<string, unknown>) {
  const v = await videoOf(id, eventId)
  const { data: cur } = await supabaseAdmin.from('session_video_text').select('*').eq('session_video_id', id).maybeSingle()
  if (!cur) throw new VideoError('There is no text yet.', 409)
  const str = (x: unknown, n: number) => (typeof x === 'string' ? x.slice(0, n) : null)
  const titles = Array.isArray(b.titles) ? (b.titles as unknown[]).filter((x): x is string => typeof x === 'string').map(x => x.trim()).filter(Boolean).slice(0, 5) : (cur.titles as string[])
  const description = str(b.description_working, 20000) ?? (cur.description_working as string)
  const chapters = Array.isArray(b.chapters) ? (b.chapters as Chapter[]).filter(c => typeof c?.title === 'string' && typeof c?.start_s === 'number') : (cur.chapters as Chapter[])
  const patch = {
    titles, selected_title: str(b.selected_title, 200) ?? (cur.selected_title as string | null), description_working: description, chapters, tags: b.tags !== undefined ? cleanTags(b.tags) : (cur.tags as string[]),
    findings: { ...(cur.findings as object), ...(await checkText(eventId, titles, description, chapters, v.duration_s)), footer: (cur.findings as { footer?: string })?.footer ?? 'missing' },
    description_approved: null, approved_by: null, approved_at: null, updated_at: new Date().toISOString(),
  }
  await supabaseAdmin.from('session_video_text').update(patch).eq('session_video_id', id)
  if (v.status === 'approved') await supabaseAdmin.from('session_videos').update({ status: 'ready', updated_at: new Date().toISOString() }).eq('id', id)   // an edit reopens it
}

export async function approveText(eventId: string, id: string, by: string | null) {
  const v = await videoOf(id, eventId)
  const { data: t } = await supabaseAdmin.from('session_video_text').select('*').eq('session_video_id', id).maybeSingle()
  if (!t || !t.selected_title || !t.description_working) throw new VideoError('Choose a title first.', 409)
  const f = await checkText(eventId, t.titles as string[], t.description_working as string, t.chapters as Chapter[], v.duration_s)
  const errs = [...f.titles.flat(), ...f.description].filter(x => x.severity === 'error')
  if (errs.length) throw new VideoError(`${errs.length} rule error${errs.length === 1 ? '' : 's'} must be fixed first: ${errs[0].message}`, 409)
  if (f.event_figures.length) throw new VideoError(`Session videos carry no event figures. Remove: ${f.event_figures.join('; ')}`, 409)
  // What YouTube would otherwise cut silently: the chosen title over 100 characters, a description over 5,000 bytes (the footer and chapters at
  // the end were lost). {playlist_link} is filled in at upload; any other {placeholder} must be replaced by the producer.
  const sel = String(t.selected_title).trim()
  if (sel.length > 100) throw new VideoError(`The chosen title is ${sel.length} characters — YouTube allows 100. Shorten it.`, 409)
  const desc = String(t.description_working)
  const bytes = Buffer.byteLength(desc, 'utf8')
  if (bytes > 4800) throw new VideoError(`The description is too long for YouTube (${bytes} of about 4,800 bytes, room is kept for the playlist link and intro chapter). Shorten the summary.`, 409)
  const other = unresolvedPlaceholders(desc + '\n' + sel).filter(p => p !== '{playlist_link}')
  if (other.length) throw new VideoError(`Replace ${other.join(', ')} before approving.`, 409)
  const now = new Date().toISOString()
  await supabaseAdmin.from('session_video_text').update({ description_approved: t.description_working, approved_by: actor(by), approved_at: now, updated_at: now }).eq('session_video_id', id)
  await supabaseAdmin.from('session_videos').update({ status: 'approved', updated_at: now }).eq('id', id)
  if (t.footer_item_id && t.footer_version) await recordUsage({ item_id: t.footer_item_id as string, version: t.footer_version as number, consumer_type: 'session_video', consumer_id: id, mode: 'live' })
}

export async function generateCuesForVideo(eventId: string, id: string, by: string | null): Promise<void> {
  const v = await videoOf(id, eventId)
  if (!v.agenda_session_id) throw new VideoError('Pick the agenda session first.')
  const { data: tr } = await supabaseAdmin.from('session_video_transcripts').select('segments, voices').eq('session_video_id', id).maybeSingle()
  if (!tr) throw new VideoError('No transcript yet.', 409)
  // The worker looks at the picture for each candidate moment (who is on screen) and then picks the cues — see worker/session-video/cue-scan.ts.
  void by
  await supabaseAdmin.from('session_videos').update({ cue_scan_status: 'scanning', cue_scan_error: null, updated_at: new Date().toISOString() }).eq('id', id)
  await enqueueJob(id, 'cue_scan')
}

export async function requestRenderPreview(eventId: string, id: string, _by: string | null): Promise<void> {
  const v = await videoOf(id, eventId)
  if (!['approved', 'ready'].includes(v.status)) throw new VideoError('Text must be approved before rendering.')
  const { data: text } = await supabaseAdmin.from('session_video_text').select('description_approved').eq('session_video_id', id).maybeSingle()
  if (!text?.description_approved) throw new VideoError('Approve the video text first.', 409)
  const cues = await loadCues(id)
  if (!cues.length) throw new VideoError('Generate cues first.', 409)
  if ((v.cues_confirmed_fingerprint as string | null) !== cuesFingerprint(cues)) throw new VideoError('The lower thirds changed — confirm them again (Step 5) before the preview.', 409)
  const kit = await getKit(eventId)
  if (!kit.intro_path) throw new VideoError('Upload the intro/outro clip in the Video kit first.', 409)
  const { data: th } = await supabaseAdmin.from('session_thumbnails').select('status').eq('agenda_session_id', v.agenda_session_id ?? '').maybeSingle()
  if (th?.status !== 'approved') throw new VideoError('Approve the video kit (Step 1) first.', 409)
  await supabaseAdmin.from('session_videos').update({ render_status: 'preview_rendering', render_error: null, updated_at: new Date().toISOString() }).eq('id', id)
  await enqueueJob(id, 'render_preview')
}

export async function requestRender(eventId: string, id: string, _by: string | null): Promise<void> {
  const v = await videoOf(id, eventId)
  const rs = v.render_status as string | null
  // A failed final keeps its preview: retrying the final must not need a new preview (30 Nov 2026).
  const lastRenderKind = rs === 'failed' ? (await supabaseAdmin.from('video_jobs').select('kind').eq('session_video_id', id).in('kind', ['render_preview', 'render']).order('created_at', { ascending: false }).limit(1).maybeSingle()).data?.kind : null
  if (!(rs === 'preview_done' || (rs === 'failed' && lastRenderKind === 'render' && v.preview_path))) throw new VideoError('Preview must be done and approved before the final render.')
  if ((v.cues_confirmed_fingerprint as string | null) !== cuesFingerprint(await loadCues(id))) throw new VideoError('The lower thirds changed since the preview — confirm them and make a new preview first.', 409)
  await supabaseAdmin.from('session_videos').update({ render_status: 'rendering', render_error: null, updated_at: new Date().toISOString() }).eq('id', id)
  await enqueueJob(id, 'render')
}

/** Retry after a failure. Only the jobs that move the video through its stages can fail the whole video (jobs.ts PIPELINE_KINDS); a failed
    preview, final, cue scan or YouTube upload keeps the video where it was and is retried from its own step. */
export async function retryVideo(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  const { data: last } = await supabaseAdmin.from('video_jobs').select('kind').eq('session_video_id', id).eq('status', 'failed').in('kind', [...PIPELINE_KINDS]).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const kind = (last?.kind as JobKind | undefined) ?? (v.status === 'uploaded' ? 'ingest' : null)
  if (!kind) throw new VideoError('Nothing to retry.', 409)
  const nextStatus = kind === 'drive_import' ? 'uploading' : kind === 'ingest' ? 'uploaded' : kind === 'transcribe' ? 'ingested' : 'text_pending'
  await supabaseAdmin.from('session_videos').update({ status: nextStatus, error: null, updated_at: new Date().toISOString() }).eq('id', id)
  await enqueueJob(id, kind)
}

// ── shareable preview link ───────────────────────────────────────────────────
// A private link to the preview for a team member without an EventPilot login. The random token in the URL is the key;
// it lasts SHARE_DAYS, always shows the LATEST preview (regenerating keeps the same link), and "Stop sharing" clears it.

export const SHARE_DAYS = 14

export function previewFileName(title: string | null | undefined, kind: 'preview' | 'final' | 'cleaned' = 'preview') {
  const base = (title ?? 'session').replace(/[^\w\s-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'session'
  return `${base}-${kind}.mp4`
}

export async function sharePreview(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  if (!v.preview_path) throw new VideoError('Generate the preview first.', 409)
  const live = v.preview_share_token && v.preview_share_expires_at && Date.parse(v.preview_share_expires_at as string) > Date.now()
  const token = live ? v.preview_share_token as string : randomBytes(18).toString('base64url')
  const expires = new Date(Date.now() + SHARE_DAYS * 86400_000).toISOString()   // (re)sharing extends the link
  await supabaseAdmin.from('session_videos').update({ preview_share_token: token, preview_share_expires_at: expires, updated_at: new Date().toISOString() }).eq('id', id)
  return { token, expires_at: expires }
}

export async function unsharePreview(eventId: string, id: string) {
  await videoOf(id, eventId)
  await supabaseAdmin.from('session_videos').update({ preview_share_token: null, preview_share_expires_at: null, updated_at: new Date().toISOString() }).eq('id', id)
}

/** Same for the FINAL video: its own token, so the preview link keeps showing the preview. */
export async function shareFinal(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  if (!v.render_path || v.render_status !== 'done') throw new VideoError('Render the final video first.', 409)
  const live = v.final_share_token && v.final_share_expires_at && Date.parse(v.final_share_expires_at as string) > Date.now()
  const token = live ? v.final_share_token as string : randomBytes(18).toString('base64url')
  const expires = new Date(Date.now() + SHARE_DAYS * 86400_000).toISOString()
  await supabaseAdmin.from('session_videos').update({ final_share_token: token, final_share_expires_at: expires, updated_at: new Date().toISOString() }).eq('id', id)
  return { token, expires_at: expires }
}

export async function unshareFinal(eventId: string, id: string) {
  await videoOf(id, eventId)
  await supabaseAdmin.from('session_videos').update({ final_share_token: null, final_share_expires_at: null, updated_at: new Date().toISOString() }).eq('id', id)
}

/** What the public share page shows (preview link or final link). Null when the link is unknown, stopped or expired. */
export async function sharedPreview(token: string) {
  if (!/^[\w-]{16,64}$/.test(token)) return null
  const cols = 'id, event_id, agenda_session_id, preview_path, preview_share_expires_at, render_path, render_status, final_share_expires_at, updated_at'
  const [{ data: pv }, { data: fv }] = await Promise.all([
    supabaseAdmin.from('session_videos').select(cols).eq('preview_share_token', token).maybeSingle(),
    supabaseAdmin.from('session_videos').select(cols).eq('final_share_token', token).maybeSingle(),
  ])
  const kind: 'preview' | 'final' = fv ? 'final' : 'preview'
  const v = fv ?? pv
  const path = (kind === 'final' ? (v?.render_status === 'done' ? v?.render_path : null) : v?.preview_path) as string | null | undefined
  const expiresAt = (kind === 'final' ? v?.final_share_expires_at : v?.preview_share_expires_at) as string | null | undefined
  if (!v || !path || !expiresAt || Date.parse(expiresAt) < Date.now()) return null
  const [{ data: ses }, { data: ev }, { data: job }] = await Promise.all([
    v.agenda_session_id ? supabaseAdmin.from('event_agenda_sessions').select('title').eq('id', v.agenda_session_id).maybeSingle() : Promise.resolve({ data: null }),
    supabaseAdmin.from('events').select('name, public_name').eq('id', v.event_id).maybeSingle(),
    supabaseAdmin.from('video_jobs').select('finished_at').eq('session_video_id', v.id).eq('kind', kind === 'final' ? 'render' : 'render_preview').eq('status', 'done').order('finished_at', { ascending: false }).limit(1).maybeSingle(),
  ])
  const title = (ses?.title as string | undefined) ?? 'Session video'
  return {
    kind, title, event_name: ((ev?.public_name as string | null) || (ev?.name as string | null)) ?? null,
    generated_at: (job?.finished_at as string | undefined) ?? null, expires_at: expiresAt,
    play_url: publicMediaUrl(path, 6 * 3600),
    download_url: publicMediaUrl(path, 6 * 3600, previewFileName(title, kind)),
  }
}

// ── reading ──────────────────────────────────────────────────────────────────

export async function listVideos(eventId: string) {
  const { data } = await supabaseAdmin.from('session_videos').select('id, source_ref, status, error, duration_s, size_bytes, bytes_transferred, drive_file_id, agenda_session_id, render_status, render_error, preview_path, render_path, cues_fingerprint, youtube_status, created_at, updated_at').eq('event_id', eventId).order('created_at', { ascending: false })
  return data ?? []
}

export async function videoDetail(eventId: string, id: string) {
  const v = await videoOf(id, eventId)
  const [{ data: jobs }, { data: tr }, { data: text }, speakers, ses, thumb] = await Promise.all([
    supabaseAdmin.from('video_jobs').select('id, kind, status, attempts, error, started_at, finished_at, created_at, log').eq('session_video_id', id).order('created_at', { ascending: false }).limit(8),
    supabaseAdmin.from('session_video_transcripts').select('segments, voices, voices_named_at, model, voice_clips, voice_suggestions').eq('session_video_id', id).maybeSingle(),
    supabaseAdmin.from('session_video_text').select('*').eq('session_video_id', id).maybeSingle(),
    v.agenda_session_id ? sessionSpeakers(eventId, v.agenda_session_id) : Promise.resolve([]),
    v.agenda_session_id ? supabaseAdmin.from('event_agenda_sessions').select('title, content_type').eq('id', v.agenda_session_id).maybeSingle().then(r => r.data) : Promise.resolve(null),
    v.agenda_session_id ? supabaseAdmin.from('session_thumbnails').select('image_png_path, image_jpg_path, status').eq('agenda_session_id', v.agenda_session_id).maybeSingle().then(r => r.data) : Promise.resolve(null),
  ])
  const segments = (tr?.segments as Segment[] | undefined) ?? []
  const cleanPath = ((v.enhance_prep as { clean_path?: string | null } | null)?.clean_path) ?? null
  // Presign per-voice clip URLs (Phase 2 identify job produces these)
  const rawClips = ((tr as Record<string, unknown>)?.voice_clips ?? {}) as Record<string, string>
  const voiceClipUrls: Record<string, string> = {}
  if (Object.keys(rawClips).length) {
    await Promise.all(Object.entries(rawClips).map(async ([voiceId, key]) => {
      if (key) voiceClipUrls[voiceId] = await presignGet(key, 3600).catch(() => '')
    }))
  }
  return {
    video: { ...v, upload_id: undefined, drive_access_token: undefined }, jobs: jobs ?? [], session: ses, speakers,
    proxy_url: v.proxy_path ? await presignGet(v.proxy_path as string, 3600).catch(() => null) : null,
    preview_url: v.preview_path ? await presignGet(v.preview_path as string, 3600).catch(() => null) : null,
    preview_download_url: v.preview_path ? await presignGet(v.preview_path as string, 3600, previewFileName(ses?.title as string | undefined)).catch(() => null) : null,
    render_url: v.render_path && v.render_status === 'done' ? await presignGet(v.render_path as string, 3600).catch(() => null) : null,
    render_download_url: v.render_path && v.render_status === 'done' ? await presignGet(v.render_path as string, 3600, previewFileName(ses?.title as string | undefined, 'final')).catch(() => null) : null,
    clean_download_url: cleanPath ? await presignGet(cleanPath, 3600, previewFileName(ses?.title as string | undefined, 'cleaned')).catch(() => null) : null,
    preview_share: v.preview_share_token && v.preview_share_expires_at && Date.parse(v.preview_share_expires_at as string) > Date.now()
      ? { token: v.preview_share_token as string, expires_at: v.preview_share_expires_at as string } : null,
    final_share: v.final_share_token && v.final_share_expires_at && Date.parse(v.final_share_expires_at as string) > Date.now()
      ? { token: v.final_share_token as string, expires_at: v.final_share_expires_at as string } : null,
    transcript: tr ? {
      voices: tr.voices as VoiceRow[], summaries: voiceSummaries(segments), named_at: tr.voices_named_at, segments, model: tr.model,
      voice_clip_urls: voiceClipUrls,
      voice_suggestions: (((tr as Record<string, unknown>).voice_suggestions ?? []) as Array<{ voice_id: string; suggested_speaker_id: string | null; confidence: string }>),
    } : null,
    text: text ?? null,
    thumbnail: thumb ? { png_url: thumb.image_png_path as string | null, jpg_url: thumb.image_jpg_path as string | null, approved: thumb.status === 'approved' } : null,
    footer_approved: !!text && (text.findings as { footer?: string } | null)?.footer === 'ok',
    playlist: await playlistStatus(eventId, v.agenda_session_id),
  }
}
