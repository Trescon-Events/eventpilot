import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireVideos, videoOf, VideoError } from '@/app/lib/session-videos/service'
import { enqueueJob } from '@/app/lib/session-videos/jobs'
import { enqueueShortJob } from '@/app/lib/session-videos/short-jobs'
import { presignGet } from '@/app/lib/session-videos/storage'
import { applyCaptionEdits, isTransition, mergeShortsConfig, type CapLine, type ShortPlan } from '@/app/lib/session-videos/shorts-logic'
import { checkShortText, writeShortsText } from '@/app/lib/session-videos/shorts-text'
import { resolveEffectiveRules } from '@/app/lib/content/resolve-validation-rules'
import { senderFor } from '@/app/lib/badges/client-approval'
import { advancePublications, cancelPublication, publicationsFor, publishChannels, publishShort, PublishError, type PublishInput } from '@/app/lib/session-videos/shorts-publish'
import { sendShortsRound, setShortsExempt, shortsApprovalState, ShortsApprovalError, withdrawShortsRound, type Layer } from '@/app/lib/session-videos/shorts-approval'
import { parseChoice, type Draft } from '@/app/lib/session-videos/shorts-teasers'

/* Short clips of one session video. Permission sae.videos.manage. Nothing here publishes anything.
   GET  ?event_id                                  → plan status, the shorts (low-res preview + cover links, captions, HD state)
   POST { event_id, action: 'generate' }           → (re)plan the shorts — replaces the current ones
   POST { event_id, action: 'cancel_generate' }    → stop finding/rendering: the plan job and any renders not finished (a cancel before the
        new clips are saved keeps the current shorts; renders already started stop at their next step and can be retried)
   POST { event_id, action: 'update', short_id, title?, summary?, captions?: [{id,text}], feedback?: 'like'|'dislike'|null }
   POST { event_id, action: 'rewrite_text', short_id } → a fresh post description (style guide + rules), shorts-text.ts
   POST { event_id, action: 'export', short_id, format: '9x16'|'16x9' }
        → the HD file with the current captions: a link when it is already made, otherwise a quick caption pass is queued (poll GET)
   POST { event_id, action: 'cover', short_id, cover_title, cover_keyword } → new cover text; both covers are redrawn on the kept frame
   POST { event_id, action: 'retry', short_id }    → render a failed short again
   POST { event_id, action: 'shortlist', short_id, on }                       → shortlist a clip for approval
   POST { event_id, action: 'send_round' | 'withdraw' | 'exempt', layer, ids?, message?, on? } → approval rounds (shorts-approval.ts)
   POST { event_id, action: 'publish', short_id, channels: [{kind,id,caption,title?,format?:'9x16'|'16x9'}], schedule_at? } → publish an APPROVED clip (HD, 9:16 by default) to the chosen channels (shorts-publish.ts)
   POST { event_id, action: 'cancel_publication', publication_id } → cancel one that has not gone out yet */

const UUID = /^[0-9a-f-]{36}$/i
type Fmt = '9x16' | '16x9'
const FMTS: Fmt[] = ['9x16', '16x9']
const safeName = (t: string) => t.replace(/[^\w\- ]+/g, '').trim().slice(0, 80) || 'short'

async function readiness(v: Record<string, unknown>) {
  const prep = (v.enhance_prep ?? {}) as { clean_path?: string | null; session_path?: string | null; audio_path?: string | null }
  const { data: tr } = await supabaseAdmin.from('session_video_transcripts').select('voices_named_at').eq('session_video_id', v.id as string).maybeSingle()
  if (!v.agenda_session_id) return 'Link the video to its agenda session first.'
  if (!tr) return 'The transcript is not ready yet.'
  if (!tr.voices_named_at) return 'Name the voices first (step "Name voices"), so the shorts know who is speaking.'
  if (!prep.clean_path && !(prep.session_path && prep.audio_path)) return 'The cleaned video is still being prepared — shorts are cut from it.'
  return null
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!UUID.test(eventId) || !UUID.test(id)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const a = await requireVideos(req, eventId); if ('error' in a) return a.error
  try {
    const v = await videoOf(id, eventId)
    const [{ data: rows }, { data: planJob }, { data: st }] = await Promise.all([
      supabaseAdmin.from('session_video_shorts').select('*').eq('session_video_id', id).order('rank'),
      supabaseAdmin.from('video_jobs').select('status, log, error, created_at, started_at').eq('session_video_id', id).eq('kind', 'shorts_plan').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabaseAdmin.from('event_thumbnail_settings').select('shorts_config').eq('event_id', eventId).maybeSingle(),
    ])
    const ids = (rows ?? []).map(r => r.id as string)
    const { data: jobs } = ids.length ? await supabaseAdmin.from('short_jobs').select('short_id, kind, format, status, error, log, created_at').in('short_id', ids).in('status', ['queued', 'running', 'failed']).order('created_at', { ascending: false }) : { data: [] }
    const cfg = mergeShortsConfig(st?.shorts_config)
    const rules = await resolveEffectiveRules(eventId, 'social').catch(() => [])
    const shorts = await Promise.all((rows ?? []).map(async r => {
      const files = (r.files ?? {}) as Record<string, string | number>, plan = r.plan as ShortPlan
      const sign = (k: string, as?: string) => (files[k] ? presignGet(files[k] as string, 3600, as).catch(() => null) : Promise.resolve(null))
      const mine = (jobs ?? []).filter(j => j.short_id === r.id)
      const hd: Record<string, { ready: boolean; exporting: boolean; error: string | null }> = {}
      for (const f of FMTS) {
        const ej = mine.find(j => j.kind === 'export' && j.format === f)
        hd[f] = { ready: !!files[`hd_${f}`] && files[`hd_rev_${f}`] === r.captions_rev, exporting: !!ej && ej.status !== 'failed', error: ej?.status === 'failed' ? (ej.error as string) : null }
      }
      const rj = mine.find(j => j.kind === 'render')
      const cj = mine.find(j => j.kind === 'cover')
      return {
        id: r.id, rank: r.rank, title: r.title, shortlisted: r.shortlisted, summary: r.summary, first_comment: r.first_comment ?? null, why: r.why, score: r.score, start_s: r.start_s, duration_s: r.duration_s,
        status: r.status, error: r.error, edited: r.edited, feedback: r.feedback, captions: r.captions, captions_rev: r.captions_rev,
        progress: rj && rj.status === 'running' ? ((rj.log as Array<{ line: string }> | null)?.slice(-1)[0]?.line ?? 'Rendering') : null,
        plan: { dur: plan.dur, split: plan.split, trans: plan.trans, teaser: { a: plan.teaser.a, b: plan.teaser.b }, ranges: plan.ranges.map(x => ({ a: x.a, b: x.b })) },
        tags: { vert: (plan.tags ?? []).map(x => ({ name: x.name, role: x.role, t: x.t })), wide: (plan.tags_wide ?? plan.tags ?? []).map(x => ({ name: x.name, role: x.role, t: x.t })), off: plan.tags_off ?? [] },
        preview: { '9x16': await sign('preview_9x16'), '16x9': await sign('preview_16x9') },
        cover: { '9x16': await sign('cover_9x16'), '16x9': await sign('cover_16x9') },
        cover_download: { '9x16': await sign('cover_9x16', `${safeName(r.title as string)} cover 9x16.jpg`), '16x9': await sign('cover_16x9', `${safeName(r.title as string)} cover 16x9.jpg`) },
        hd,
        cover_text: { title: (r.cover_title as string | null) ?? plan.hook, keyword: (r.cover_keyword as string | null) ?? plan.keyword },
        text_findings: checkShortText(r.title as string, (r.summary as string | null) ?? null, rules),
        cover_busy: !!cj && cj.status !== 'failed', cover_error: cj?.status === 'failed' ? (cj.error as string) : null,
      }
    }))
    await advancePublications(eventId, id).catch(() => undefined)
    const [approval, pubs, pc] = await Promise.all([shortsApprovalState(eventId, id), publicationsFor(id), publishChannels(eventId, a.session.sid)])
    return NextResponse.json({
      approval, publish: { channels: pc.channels, problems: pc.problems, hubspot: pc.hubspot, publications: pubs },
      status: (v.shorts_status as string | null) ?? null, error: (v.shorts_error as string | null) ?? null, not_ready: await readiness(v),
      draft: v.shorts_status === 'teasers' && v.shorts_draft ? v.shorts_draft : null,
      plan_job: planJob ? { status: planJob.status, error: planJob.error, created_at: planJob.created_at, started_at: planJob.started_at ?? null, log: ((planJob.log as Array<{ at: string; line: string }> | null) ?? []).slice(-40) } : null,
      style: { accent: cfg.accent, panel: cfg.panel }, template_saved: !!st?.shorts_config, shorts,
    })
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: e instanceof VideoError || e instanceof ShortsApprovalError || e instanceof PublishError ? e.status : 500 }) }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const eventId = typeof b.event_id === 'string' ? b.event_id : ''
  if (!UUID.test(eventId) || !UUID.test(id)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const a = await requireVideos(req, eventId); if ('error' in a) return a.error
  try {
    const v = await videoOf(id, eventId)
    if (b.action === 'generate') {
      const why = await readiness(v); if (why) throw new VideoError(why)
      await supabaseAdmin.from('session_videos').update({ shorts_draft: null, shorts_status: 'queued', shorts_error: null, updated_at: new Date().toISOString() }).eq('id', id)
      await enqueueJob(id, 'shorts_plan')
      return NextResponse.json({ ok: true })
    }
    // Teaser choice (11 Dec 2026): the first run proposes 5 teasers per clip and waits; the producer chooses, then approves → the second run builds.
    if (b.action === 'choose_teaser') {
      const d = v.shorts_status === 'teasers' ? (v.shorts_draft as Draft | null) : null
      if (!d || d.approved_at) throw new VideoError('There is no teaser choice waiting.', 409)
      const c = d.clips.find(x => x.id === b.clip_id)
      if (!c) throw new VideoError('Clip not found.', 404)
      try { c.choice = parseChoice(b.choice, c) } catch (e) { throw new VideoError((e as Error).message, 400) }
      await supabaseAdmin.from('session_videos').update({ shorts_draft: d, updated_at: new Date().toISOString() }).eq('id', id).eq('shorts_status', 'teasers')
      return NextResponse.json({ ok: true })
    }
    // Transition effect (12 Dec 2026): one choice for the whole shorts set, kept in the draft until the build.
    if (b.action === 'choose_transition') {
      const d = v.shorts_status === 'teasers' ? (v.shorts_draft as Draft | null) : null
      if (!d || d.approved_at) throw new VideoError('There is no teaser choice waiting.', 409)
      if (!isTransition(b.transition)) throw new VideoError('Unknown effect.', 400)
      d.transition = b.transition
      await supabaseAdmin.from('session_videos').update({ shorts_draft: d, updated_at: new Date().toISOString() }).eq('id', id).eq('shorts_status', 'teasers')
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'approve_teasers') {
      const d = v.shorts_status === 'teasers' ? (v.shorts_draft as Draft | null) : null
      if (!d || d.approved_at) throw new VideoError('There is no teaser choice waiting.', 409)
      const why = await readiness(v); if (why) throw new VideoError(why)
      d.approved_at = new Date().toISOString()
      await supabaseAdmin.from('session_videos').update({ shorts_draft: d, shorts_status: 'queued', shorts_error: null, updated_at: new Date().toISOString() }).eq('id', id).eq('shorts_status', 'teasers')
      await enqueueJob(id, 'shorts_plan')
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'discard_teasers') {
      if (v.shorts_status !== 'teasers') throw new VideoError('There is no teaser choice waiting.', 409)
      const { count } = await supabaseAdmin.from('session_video_shorts').select('id', { count: 'exact', head: true }).eq('session_video_id', id)
      await supabaseAdmin.from('session_videos').update({ shorts_draft: null, shorts_status: count ? 'ready' : null, shorts_error: null, updated_at: new Date().toISOString() }).eq('id', id)
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'cancel_generate') {
      const who = (await senderFor(a.session.sid)).name, now = new Date().toISOString(), msg = `Cancelled by ${who}`
      await supabaseAdmin.from('video_jobs').update({ status: 'failed', error: msg, finished_at: now }).eq('session_video_id', id).eq('kind', 'shorts_plan').in('status', ['queued', 'running'])
      const { data: open } = await supabaseAdmin.from('session_video_shorts').select('id').eq('session_video_id', id).in('status', ['queued', 'rendering'])
      const ids = (open ?? []).map(r => r.id as string)
      if (ids.length) {
        await supabaseAdmin.from('short_jobs').update({ status: 'failed', error: msg, finished_at: now }).in('short_id', ids).eq('kind', 'render').in('status', ['queued', 'running'])
        await supabaseAdmin.from('session_video_shorts').update({ status: 'failed', error: `${msg} — Retry renders it`, updated_at: now }).in('id', ids)
      }
      const { count } = await supabaseAdmin.from('session_video_shorts').select('id', { count: 'exact', head: true }).eq('session_video_id', id)
      await supabaseAdmin.from('session_videos').update({ shorts_status: count ? 'ready' : null, shorts_error: null, updated_at: now }).eq('id', id)
      return NextResponse.json({ ok: true, stopped_renders: ids.length })
    }
    if (b.action === 'cancel_publication') { await cancelPublication(eventId, String(b.publication_id ?? ''), a.session.sid); return NextResponse.json({ ok: true }) }
    const layer: Layer | null = b.layer === 'internal' || b.layer === 'client' ? b.layer : null
    if (b.action === 'send_round') {
      if (!layer) throw new VideoError('layer required')
      return NextResponse.json(await sendShortsRound(eventId, id, layer, { ids: Array.isArray(b.ids) ? (b.ids as unknown[]).filter((x): x is string => typeof x === 'string') : [], message: typeof b.message === 'string' ? b.message : null }, a.session.sid))
    }
    if (b.action === 'withdraw') { if (!layer) throw new VideoError('layer required'); await withdrawShortsRound(eventId, id, layer); return NextResponse.json({ ok: true }) }
    if (b.action === 'exempt') { if (!layer) throw new VideoError('layer required'); await setShortsExempt(eventId, id, layer, b.on !== false, a.session.sid); return NextResponse.json({ ok: true }) }
    const shortId = typeof b.short_id === 'string' && UUID.test(b.short_id) ? b.short_id : ''
    const { data: s } = shortId ? await supabaseAdmin.from('session_video_shorts').select('*').eq('id', shortId).eq('session_video_id', id).maybeSingle() : { data: null }
    if (!s) throw new VideoError('Short not found.', 404)

    if (b.action === 'update') {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if (typeof b.title === 'string' && b.title.trim()) patch.title = b.title.trim().slice(0, 120)
      if (typeof b.summary === 'string') patch.summary = b.summary.trim().slice(0, 1000) || null
      if (typeof b.first_comment === 'string') patch.first_comment = b.first_comment.trim().slice(0, 1000) || null
      if (b.feedback === 'like' || b.feedback === 'dislike' || b.feedback === null) patch.feedback = b.feedback
      if (Array.isArray(b.captions)) {
        const before = s.captions as CapLine[], after = applyCaptionEdits(before, b.captions as Array<{ id: string; text: string }>)
        if (JSON.stringify(after) !== JSON.stringify(before)) { patch.captions = after; patch.captions_rev = (s.captions_rev as number) + 1; patch.edited = true }
      }
      const { data: out, error } = await supabaseAdmin.from('session_video_shorts').update(patch).eq('id', shortId).select('title, summary, first_comment, captions, captions_rev, feedback, edited').single()
      if (error) throw new Error(error.message)
      const rules = await resolveEffectiveRules(eventId, 'social').catch(() => [])
      return NextResponse.json({ ok: true, short: { ...out, text_findings: checkShortText(out.title as string, (out.summary as string | null) ?? null, rules) } })
    }
    if (b.action === 'rewrite_text') {
      await writeShortsText(id, [shortId])
      const { data: out } = await supabaseAdmin.from('session_video_shorts').select('title, summary, first_comment').eq('id', shortId).single()
      const rules = await resolveEffectiveRules(eventId, 'social').catch(() => [])
      return NextResponse.json({ ok: true, short: { ...out, text_findings: checkShortText(String(out?.title ?? ''), (out?.summary as string | null) ?? null, rules) } })
    }
    if (b.action === 'publish') {
      const r = await publishShort(eventId, id, String(b.short_id ?? ''), { channels: b.channels as PublishInput['channels'], scheduleAt: typeof b.schedule_at === 'string' ? b.schedule_at : null }, (await senderFor(a.session.sid)).name ?? null, a.session.sid)
      return NextResponse.json({ ok: true, ...r })
    }
    if (b.action === 'export') {
      const f = b.format === '16x9' ? '16x9' : '9x16'
      const files = (s.files ?? {}) as Record<string, string | number>
      if (s.status !== 'ready' || !files[`master_${f}`]) throw new VideoError('This short is still rendering.')
      if (files[`hd_${f}`] && files[`hd_rev_${f}`] === s.captions_rev) {
        return NextResponse.json({ ready: true, url: await presignGet(files[`hd_${f}`] as string, 3600, `${safeName(s.title as string)} ${f}.mp4`) })
      }
      await enqueueShortJob(shortId, 'export', f, s.captions_rev as number)
      return NextResponse.json({ ready: false, queued: true })
    }
    if (b.action === 'cover') {
      // a new cover text: saved, then the worker redraws both covers on the kept frame (seconds)
      const title = typeof b.cover_title === 'string' ? b.cover_title.trim().slice(0, 90) : ''
      if (!title) throw new VideoError('The cover text cannot be empty.')
      const keyword = typeof b.cover_keyword === 'string' ? b.cover_keyword.trim().slice(0, 60) : ''
      if (s.status !== 'ready') throw new VideoError('This short is still rendering.')
      await supabaseAdmin.from('session_video_shorts').update({ cover_title: title, cover_keyword: keyword, edited: true, updated_at: new Date().toISOString() }).eq('id', shortId)
      await enqueueShortJob(shortId, 'cover')
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'shortlist') {
      await supabaseAdmin.from('session_video_shorts').update({ shortlisted: b.on !== false, updated_at: new Date().toISOString() }).eq('id', shortId)
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'tags') {
      // Switch name tags off/on per person. The tags are burned into the master, so the clip is rendered again (a few minutes).
      if (!Array.isArray(b.off) || b.off.length > 12 || b.off.some(n => typeof n !== 'string')) throw new VideoError('off must be a list of names.')
      if (s.status === 'queued' || s.status === 'rendering') throw new VideoError('This clip is rendering. Try again when it has finished.', 409)
      const plan = { ...(s.plan as ShortPlan), tags_off: [...new Set((b.off as string[]).map(n => n.trim().toLowerCase().slice(0, 120)).filter(Boolean))] }
      await supabaseAdmin.from('session_video_shorts').update({ plan, status: 'queued', error: null, updated_at: new Date().toISOString() }).eq('id', shortId)
      await enqueueShortJob(shortId, 'render')
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'retry') {
      await supabaseAdmin.from('session_video_shorts').update({ status: 'queued', error: null, updated_at: new Date().toISOString() }).eq('id', shortId)
      await enqueueShortJob(shortId, 'render')
      return NextResponse.json({ ok: true })
    }
    throw new VideoError('Unknown action.')
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: e instanceof VideoError || e instanceof ShortsApprovalError || e instanceof PublishError ? e.status : 500 }) }
}

