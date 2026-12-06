import { supabaseAdmin } from '@/app/lib/supabase'
import { listPostizIntegrations, listPostizPostsInRange, schedulePostizPost, deletePostizPost, type PostizIntegration } from '@/app/lib/postiz'
import { localToUtc } from '@/app/lib/emails/schedule'
import { presignGet } from './storage'
import { enqueueShortJob } from './short-jobs'
import { shortsApprovalState } from './shorts-approval'
import { eventChannel, YoutubeError, youtubeWatchUrl } from './youtube'
import { ACTIVE, PLATFORM_LABEL, youtubeTitle, type PubStatus } from './shorts-publish-logic'

/* Publishing approved short clips (Dec 2026). Manual: a producer picks channels per clip, edits the text, then posts now or schedules.
   The HD file (9:16 or 16:9, chosen per channel; 9:16 by default) with the current captions. Instagram / LinkedIn / X go through the event's Postiz group; YouTube goes straight to the
   event's own channel (a worker job uploads it as a Short). A clip can publish only when BOTH approval layers are approved or exempt AND the
   approved version is the current one (shortsApprovalState's `approved` already includes the fingerprint check). */

export class PublishError extends Error { constructor(message: string, public status = 400) { super(message) } }
const now = () => new Date().toISOString()

export type Channel = { key: string; kind: 'postiz' | 'youtube'; id: string; platform: string; label: string; name: string }
export type Publication = {
  id: string; short_id: string; channel_kind: 'postiz' | 'youtube'; channel_id: string; platform: string; channel_name: string | null; caption: string; title: string | null
  format: '9x16' | '16x9'; status: PubStatus; scheduled_for: string | null; url: string | null; error: string | null; published_at: string | null; created_at: string
}
const PUB_COLS = 'id, short_id, channel_kind, channel_id, platform, channel_name, caption, title, format, status, scheduled_for, url, error, published_at, created_at'

async function eventPostizGroup(eventId: string): Promise<string | undefined> {
  const { data } = await supabaseAdmin.from('events').select('postiz_profile_key').eq('id', eventId).maybeSingle()
  return (data?.postiz_profile_key as string | null) || undefined
}

/** The channels this event can publish shorts to, plus a plain reason for any that are missing. */
export async function publishChannels(eventId: string): Promise<{ channels: Channel[]; problems: string[] }> {
  const channels: Channel[] = [], problems: string[] = []
  try {
    const ints: PostizIntegration[] = await listPostizIntegrations(await eventPostizGroup(eventId))
    for (const i of ints.filter(x => !x.disabled)) channels.push({ key: `postiz:${i.id}`, kind: 'postiz', id: i.id, platform: i.identifier, label: PLATFORM_LABEL[i.identifier] ?? i.identifier, name: i.name })
    if (!ints.length) problems.push('No social channels are connected for this event in Postiz.')
  } catch (e) { problems.push(`Instagram / LinkedIn / X: ${e instanceof Error ? e.message : String(e)}`) }
  try {
    const ch = await eventChannel(eventId)
    channels.push({ key: `youtube:${ch.connectionId}`, kind: 'youtube', id: ch.connectionId, platform: 'youtube', label: 'YouTube', name: ch.channelTitle })
  } catch (e) { problems.push(`YouTube: ${e instanceof Error ? e.message : String(e)}`) }
  const order = ['instagram-standalone', 'instagram', 'linkedin-page', 'linkedin', 'youtube', 'x']
  channels.sort((a, b) => (order.indexOf(a.platform) + 1 || 99) - (order.indexOf(b.platform) + 1 || 99))
  return { channels, problems }
}

export async function publicationsFor(videoId: string): Promise<Record<string, Publication[]>> {
  const { data: shorts } = await supabaseAdmin.from('session_video_shorts').select('id').eq('session_video_id', videoId)
  const ids = (shorts ?? []).map(s => s.id as string)
  if (!ids.length) return {}
  const { data } = await supabaseAdmin.from('short_publications').select(PUB_COLS).in('short_id', ids).order('created_at')
  const out: Record<string, Publication[]> = {}
  for (const p of (data ?? []) as Publication[]) (out[p.short_id] ||= []).push(p)
  return out
}

async function eventTimezone(eventId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('events').select('timezone').eq('id', eventId).maybeSingle()
  return (data?.timezone as string | null) ?? null
}

export type PublishInput = {
  channels: Array<{ kind: 'postiz' | 'youtube'; id: string; caption: string; title?: string; format?: '9x16' | '16x9' }>
  /** "2026-12-08T10:30" in the EVENT's clock, or an ISO time; null/absent = now */
  scheduleAt?: string | null
}

export async function publishShort(eventId: string, videoId: string, shortId: string, input: PublishInput, byName: string | null): Promise<{ created: number }> {
  if (!input.channels?.length) throw new PublishError('Pick at least one channel.')
  const { data: s } = await supabaseAdmin.from('session_video_shorts').select('id, title, status, files, captions_rev, session_video_id, event_id').eq('id', shortId).maybeSingle()
  if (!s || s.session_video_id !== videoId || s.event_id !== eventId) throw new PublishError('Clip not found.', 404)
  if (s.status !== 'ready') throw new PublishError('This clip is not finished rendering.', 409)
  const approval = await shortsApprovalState(eventId, videoId)
  if (!approval.clips[shortId]?.approved) throw new PublishError('This clip is not approved yet (internal and client, or marked Not required) — or it changed after it was approved.', 409)

  let scheduledFor: string | null = null
  if (input.scheduleAt) {
    const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.scheduleAt) ? localToUtc(input.scheduleAt, await eventTimezone(eventId))?.getTime() ?? NaN : Date.parse(input.scheduleAt)
    if (!isFinite(t) || t < Date.now() + 5 * 60_000) throw new PublishError('Pick a time at least 5 minutes from now.')
    scheduledFor = new Date(t).toISOString()
  }

  const { channels } = await publishChannels(eventId)
  const byKey = new Map(channels.map(c => [`${c.kind}:${c.id}`, c]))
  const { data: existing } = await supabaseAdmin.from('short_publications').select('channel_kind, channel_id, status').eq('short_id', shortId)
  const rows = input.channels.map(c => {
    const ch = byKey.get(`${c.kind}:${c.id}`)
    if (!ch) throw new PublishError('One of the chosen channels is no longer connected.', 409)
    if ((existing ?? []).some(e => e.channel_kind === c.kind && e.channel_id === c.id && ACTIVE.includes(e.status as PubStatus))) throw new PublishError(`${ch.label} already has this clip (posted, scheduled or on its way).`, 409)
    const caption = (c.caption ?? '').trim()
    if (!caption) throw new PublishError(`${ch.label}: the text is empty.`)
    if (ch.platform === 'x' && caption.length > 280) throw new PublishError('X: the text is over 280 characters.')
    return { short_id: shortId, event_id: eventId, channel_kind: c.kind, channel_id: c.id, platform: ch.platform, channel_name: ch.name, format: c.format === '16x9' ? '16x9' : '9x16', caption, title: ch.kind === 'youtube' ? youtubeTitle(c.title || (s.title as string)) : null,
      status: 'preparing', scheduled_for: scheduledFor, captions_rev: s.captions_rev as number, created_by_name: byName }
  })
  const { error } = await supabaseAdmin.from('short_publications').insert(rows)
  if (error) throw new PublishError(error.message, 500)
  // The HD file with the CURRENT captions; if it is not made yet a quick caption pass is queued and advancePublications continues when it is done.
  const files = (s.files ?? {}) as Record<string, string | number>
  for (const f of [...new Set(rows.map(r => r.format))] as Array<'9x16' | '16x9'>) {
    if (!(files[`hd_${f}`] && files[`hd_rev_${f}`] === s.captions_rev)) await enqueueShortJob(shortId, 'export', f, s.captions_rev as number)
  }
  await advancePublications(eventId, videoId)
  return { created: rows.length }
}

/** Moves publications along: 'preparing' ones whose HD file is ready are sent; Postiz ones in flight are checked (rate-limited — Postiz allows 30 calls/hour). */
export async function advancePublications(eventId: string, videoId: string): Promise<void> {
  const pubs = await publicationsFor(videoId)
  const all = Object.values(pubs).flat().filter(p => p.status === 'preparing' || p.status === 'queued' || p.status === 'scheduled')
  if (!all.length) return
  const { data: shorts } = await supabaseAdmin.from('session_video_shorts').select('id, files, captions_rev').in('id', [...new Set(all.map(p => p.short_id))])
  const sh = new Map((shorts ?? []).map(s => [s.id as string, s]))

  for (const p of all.filter(x => x.status === 'preparing')) {
    const s = sh.get(p.short_id); const files = (s?.files ?? {}) as Record<string, string | number>
    const hdKey = files[`hd_${p.format}`]
    if (!s || !(hdKey && files[`hd_rev_${p.format}`] === s.captions_rev)) continue   // still being made
    // claim it, so two page loads do not send it twice
    const { data: claimed } = await supabaseAdmin.from('short_publications').update({ status: 'queued', updated_at: now() }).eq('id', p.id).eq('status', 'preparing').select('id').maybeSingle()
    if (!claimed) continue
    try {
      if (p.channel_kind === 'youtube') {
        const { data: job, error } = await supabaseAdmin.from('short_jobs').insert({ short_id: p.short_id, kind: 'publish', format: p.format, publication_id: p.id }).select('id').single()
        if (error || !job) throw new Error(error?.message ?? 'Could not queue the YouTube upload.')
      } else {
        const url = await presignGet(hdKey as string, 6 * 3600)
        const group = await eventPostizGroup(eventId)
        const res = await schedulePostizPost({ groupId: group, content: p.caption, channels: [{ id: p.channel_id, identifier: p.platform }], mediaUrl: url, scheduledFor: p.scheduled_for })
        const r = res[p.channel_id]
        await supabaseAdmin.from('short_publications').update({ status: p.scheduled_for ? 'scheduled' : 'queued', postiz_post_id: r?.postId ?? null, error: null, updated_at: now() }).eq('id', p.id)
      }
    } catch (e) {
      await supabaseAdmin.from('short_publications').update({ status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 1500), updated_at: now() }).eq('id', p.id)
    }
  }
  await syncPostiz(eventId, videoId)
}

/** Asks Postiz how its posts for this video are doing (at most once every 45 s per video). */
async function syncPostiz(eventId: string, videoId: string): Promise<void> {
  const pubs = Object.values(await publicationsFor(videoId)).flat().filter(p => p.channel_kind === 'postiz' && (p.status === 'queued' || p.status === 'scheduled'))
  if (!pubs.length) return
  const { data: rows } = await supabaseAdmin.from('short_publications').select('id, postiz_post_id, last_checked_at, status, scheduled_for, created_at').in('id', pubs.map(p => p.id))
  const due = (rows ?? []).filter(r => r.postiz_post_id)
  if (!due.length) return
  if (due.every(r => r.last_checked_at && Date.now() - Date.parse(r.last_checked_at as string) < 45_000)) return
  await supabaseAdmin.from('short_publications').update({ last_checked_at: now() }).in('id', due.map(r => r.id as string))
  const start = new Date(Math.min(...due.map(r => Date.parse(r.created_at as string))) - 10 * 60_000).toISOString()
  const end = new Date(Math.max(Date.now(), ...due.map(r => Date.parse((r.scheduled_for as string | null) ?? '') || 0)) + 60 * 60_000).toISOString()
  let posts
  try { posts = await listPostizPostsInRange(start, end, await eventPostizGroup(eventId)) } catch { return }
  const byId = new Map(posts.map(x => [x.id, x]))
  for (const r of due) {
    const post = byId.get(r.postiz_post_id as string); if (!post) continue
    if (post.state === 'PUBLISHED') await supabaseAdmin.from('short_publications').update({ status: 'published', url: post.releaseURL ?? null, published_at: now(), error: null, updated_at: now() }).eq('id', r.id as string)
    else if (post.state === 'ERROR') await supabaseAdmin.from('short_publications').update({ status: 'failed', error: 'The platform rejected the post. Most often the channel needs reconnecting in Postiz (Postiz emails the account owner when that happens); otherwise open the post in Postiz for the reason.', updated_at: now() }).eq('id', r.id as string)
  }
}

/** Cancel a post that has not gone out yet (Postiz can't take back a published one — see postiz.ts). */
export async function cancelPublication(eventId: string, publicationId: string): Promise<void> {
  const { data: p } = await supabaseAdmin.from('short_publications').select('*').eq('id', publicationId).eq('event_id', eventId).maybeSingle()
  if (!p) throw new PublishError('Not found.', 404)
  if (!['preparing', 'queued', 'scheduled', 'failed'].includes(p.status as string)) throw new PublishError('It has already been published — remove it on the platform itself.', 409)
  if (p.channel_kind === 'postiz' && p.postiz_post_id && p.status !== 'failed') await deletePostizPost(p.postiz_post_id as string).catch(() => undefined)
  await supabaseAdmin.from('short_jobs').update({ status: 'failed', error: 'Cancelled.', finished_at: now() }).eq('publication_id', publicationId).eq('status', 'queued')
  await supabaseAdmin.from('short_publications').update({ status: 'cancelled', updated_at: now() }).eq('id', publicationId)
}

export { youtubeWatchUrl, YoutubeError }
