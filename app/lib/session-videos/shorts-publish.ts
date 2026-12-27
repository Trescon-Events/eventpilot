import { applyOutstandingShortsSettings, asShortsUrl } from './shorts-youtube-settings'
import { supabaseAdmin } from '@/app/lib/supabase'
import { importMedia, createPost, cancelPost, readPosts, postAnalytics } from '@/app/lib/hubspot/social/publisher'
import { publishableEventChannels } from '@/app/lib/hubspot/social/event-channels'
import { localToUtc } from '@/app/lib/emails/schedule'
import { presignGet } from './storage'
import { enqueueShortJob } from './short-jobs'
import { shortsApprovalState } from './shorts-approval'
import { YoutubeError, youtubeWatchUrl } from './youtube'
import { ACTIVE, PLATFORM_LABEL, youtubeTitle, type PubStatus } from './shorts-publish-logic'

/* Publishing approved short clips (Dec 2026). Manual: a producer picks channels per clip, edits the text, then posts now or schedules.
   The HD file (9:16 or 16:9, chosen per channel; 9:16 by default) with the current captions. EVERY network (YouTube, Instagram, LinkedIn, X…) goes through HubSpot
   Social, as the person who pressed Publish (HubSpot posts as the signed-in person), so the team sees one calendar and one set of analytics. The event's channels are chosen on its
   Integrations page (event_hubspot_channels). Older rows sent through Postiz / the direct YouTube worker keep their history. A clip can publish only when BOTH approval
   layers are approved or exempt AND the approved version is the current one (shortsApprovalState's `approved` already includes the fingerprint check). */

export class PublishError extends Error { constructor(message: string, public status = 400) { super(message) } }
const now = () => new Date().toISOString()

export type Channel = { key: string; kind: 'postiz' | 'youtube' | 'hubspot'; id: string; platform: string; label: string; name: string }
export type Publication = {
  id: string; short_id: string; channel_kind: 'postiz' | 'youtube' | 'hubspot'; channel_id: string; platform: string; channel_name: string | null; caption: string; title: string | null
  hubspot_guid?: string | null; created_by_staff_id?: string | null; yt_settings_note?: string | null
  format: '9x16' | '16x9'; status: PubStatus; scheduled_for: string | null; url: string | null; error: string | null; published_at: string | null; created_at: string
}
const PUB_COLS = 'id, short_id, channel_kind, channel_id, platform, channel_name, caption, title, hubspot_guid, created_by_staff_id, yt_settings_note, format, status, scheduled_for, url, error, published_at, created_at'

/** The channels this event can publish shorts to for THIS person (their HubSpot rights), plus why not when there are none. */
export async function publishChannels(eventId: string, staffId: string): Promise<{ channels: Channel[]; problems: string[]; hubspot: { code: string; message: string } | null }> {
  const r = await publishableEventChannels(eventId, staffId)
  const order = ['instagram', 'linkedin', 'youtube', 'twitter', 'facebook', 'tiktok']
  const channels: Channel[] = r.channels.map(c => { const platform = c.network.toLowerCase(); return { key: `hubspot:${c.id}`, kind: 'hubspot' as const, id: c.id, platform, label: PLATFORM_LABEL[platform] ?? platform, name: c.name } })
    .sort((a, b) => (order.indexOf(a.platform) + 1 || 99) - (order.indexOf(b.platform) + 1 || 99))
  return { channels, problems: r.problem && !['not_connected', 'needs_reconnect', 'client_not_configured'].includes(r.problem.code) ? [r.problem.message] : [], hubspot: r.problem && ['not_connected', 'needs_reconnect', 'client_not_configured'].includes(r.problem.code) ? r.problem : null }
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
  channels: Array<{ kind: 'postiz' | 'youtube' | 'hubspot'; id: string; caption: string; title?: string; format?: '9x16' | '16x9' }>
  /** "2026-12-08T10:30" in the EVENT's clock, or an ISO time; null/absent = now */
  scheduleAt?: string | null
}

export async function publishShort(eventId: string, videoId: string, shortId: string, input: PublishInput, byName: string | null, staffId: string): Promise<{ created: number }> {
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

  const { channels, hubspot } = await publishChannels(eventId, staffId)
  if (hubspot) throw new PublishError(hubspot.message, 409)
  const byKey = new Map(channels.map(c => [`${c.kind}:${c.id}`, c]))
  const { data: existing } = await supabaseAdmin.from('short_publications').select('channel_kind, channel_id, status').eq('short_id', shortId)
  const rows = input.channels.map(c => {
    const ch = byKey.get(`${c.kind}:${c.id}`)
    if (!ch) throw new PublishError('One of the chosen channels is no longer connected.', 409)
    if ((existing ?? []).some(e => e.channel_kind === c.kind && e.channel_id === c.id && ACTIVE.includes(e.status as PubStatus))) throw new PublishError(`${ch.label} already has this clip (posted, scheduled or on its way).`, 409)
    const caption = (c.caption ?? '').trim()
    if (!caption) throw new PublishError(`${ch.label}: the text is empty.`)
    if (ch.platform === 'twitter' && caption.length > 280) throw new PublishError('X: the text is over 280 characters.')
    return { short_id: shortId, event_id: eventId, channel_kind: c.kind, channel_id: c.id, platform: ch.platform, channel_name: ch.name, format: c.format === '16x9' ? '16x9' : '9x16', caption, title: ch.platform === 'youtube' ? youtubeTitle(c.title || (s.title as string)) : null,
      status: 'preparing', scheduled_for: scheduledFor, captions_rev: s.captions_rev as number, created_by_name: byName, created_by_staff_id: staffId }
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

/** Moves publications along: 'preparing' ones whose HD file is ready are sent through HubSpot (as the person who pressed Publish); HubSpot ones in flight are checked
   (at most every 45 s per video). Older Postiz / direct-YouTube rows are no longer advanced. */
export async function advancePublications(eventId: string, videoId: string): Promise<void> {
  void eventId
  const pubs = await publicationsFor(videoId)
  const all = Object.values(pubs).flat().filter(p => p.status === 'preparing' || p.status === 'queued' || p.status === 'scheduled')
  if (!all.length) { await applyOutstandingShortsSettings(Object.keys(pubs)); return }
  const { data: shorts } = await supabaseAdmin.from('session_video_shorts').select('id, files, captions_rev, title').in('id', [...new Set(all.map(p => p.short_id))])
  const sh = new Map((shorts ?? []).map(s => [s.id as string, s]))

  for (const p of all.filter(x => x.status === 'preparing' && x.channel_kind === 'hubspot')) {
    const s = sh.get(p.short_id); const files = (s?.files ?? {}) as Record<string, string | number>
    const hdKey = files[`hd_${p.format}`]
    if (!s || !(hdKey && files[`hd_rev_${p.format}`] === s.captions_rev)) continue   // still being made
    // claim it, so two page loads do not send it twice
    const { data: claimed } = await supabaseAdmin.from('short_publications').update({ status: 'queued', updated_at: now() }).eq('id', p.id).eq('status', 'preparing').select('id').maybeSingle()
    if (!claimed) continue
    try {
      const staff = p.created_by_staff_id
      if (!staff) throw new Error('Who pressed Publish was not recorded — publish again.')
      const url = await presignGet(hdKey as string, 6 * 3600)
      const slug = String(s.title ?? 'short').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'short'
      const media = await importMedia(staff, url, { fileName: `${slug}-${p.format}.mp4`, folderPath: '/EventPilot/shorts', timeoutMs: 70_000 })
      if (!media.ok) throw new Error(media.message)
      const post = await createPost(staff, { channelId: p.channel_id, content: p.caption, title: p.platform === 'youtube' ? (p.title ?? undefined) : undefined, fileIds: [media.fileId], mode: p.scheduled_for ? 'schedule' : 'now', publishAt: p.scheduled_for ?? undefined })
      if (!post.ok) throw new Error(post.message)
      await supabaseAdmin.from('short_publications').update({ status: p.scheduled_for ? 'scheduled' : 'queued', hubspot_guid: post.guid, error: null, updated_at: now() }).eq('id', p.id)
    } catch (e) {
      await supabaseAdmin.from('short_publications').update({ status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 1500), updated_at: now() }).eq('id', p.id)
    }
  }
  await syncHubspot(videoId)
  await applyOutstandingShortsSettings(Object.keys(pubs))
}

/** Asks HubSpot how this video's posts are doing and mirrors it (status, live link). Each person's posts are read with their own sign-in. */
async function syncHubspot(videoId: string): Promise<void> {
  const pubs = Object.values(await publicationsFor(videoId)).flat().filter(p => p.channel_kind === 'hubspot' && p.hubspot_guid && (p.status === 'queued' || p.status === 'scheduled'))
  if (!pubs.length) return
  const { data: rows } = await supabaseAdmin.from('short_publications').select('id, last_checked_at').in('id', pubs.map(p => p.id))
  if ((rows ?? []).every(r => r.last_checked_at && Date.now() - Date.parse(r.last_checked_at as string) < 45_000)) return
  await supabaseAdmin.from('short_publications').update({ last_checked_at: now() }).in('id', pubs.map(p => p.id))
  const byStaff = new Map<string, typeof pubs>()
  for (const p of pubs) if (p.created_by_staff_id) byStaff.set(p.created_by_staff_id, [...(byStaff.get(p.created_by_staff_id) ?? []), p])
  for (const [staff, list] of byStaff) {
    const r = await readPosts(staff, list.map(p => p.hubspot_guid as string))
    if (!r.ok) continue    // sign-in lapsed etc.: leave as is; the creator sees "Reconnect HubSpot" next time they open the panel
    const info = new Map(r.posts.map(x => [x.guid, x]))
    for (const p of list) {
      const x = info.get(p.hubspot_guid as string)
      if (!x) continue
      if (x.status === 'published') {
        let url: string | null = null
        const an = await postAnalytics(staff, { guids: [x.guid] })
        if (an.ok) url = an.posts[0]?.url ?? null
        await supabaseAdmin.from('short_publications').update({ status: 'published', url: p.platform === 'youtube' ? asShortsUrl(url ?? x.hubspotUrl) : (url ?? x.hubspotUrl), published_at: now(), error: null, updated_at: now() }).eq('id', p.id)
      } else if (x.status === 'failed') {
        await supabaseAdmin.from('short_publications').update({ status: 'failed', error: `HubSpot could not publish this post. Open it in HubSpot to see why${x.hubspotUrl ? `: ${x.hubspotUrl}` : '.'} Most often the channel needs reconnecting in HubSpot.`, updated_at: now() }).eq('id', p.id)
      } else if (x.status === 'canceled' || (x.status === 'draft' && p.status === 'scheduled')) {
        await supabaseAdmin.from('short_publications').update({ status: 'cancelled', error: 'Unscheduled or removed in HubSpot.', updated_at: now() }).eq('id', p.id)
      }
    }
  }
}

/** Cancel a post that has not gone out yet. A scheduled HubSpot post is unscheduled (HubSpot keeps it as a draft — it has no delete). A published one cannot be taken back. */
export async function cancelPublication(eventId: string, publicationId: string, actorStaffId: string): Promise<void> {
  const { data: p } = await supabaseAdmin.from('short_publications').select('*').eq('id', publicationId).eq('event_id', eventId).maybeSingle()
  if (!p) throw new PublishError('Not found.', 404)
  if (!['preparing', 'queued', 'scheduled', 'failed'].includes(p.status as string)) throw new PublishError('It has already been published — remove it on the platform itself.', 409)
  if (p.channel_kind === 'hubspot' && p.hubspot_guid && p.status !== 'failed') {
    const r = await cancelPost((p.created_by_staff_id as string | null) ?? actorStaffId, p.hubspot_guid as string)
    if (!r.ok && p.status === 'scheduled') throw new PublishError(`HubSpot would not unschedule it: ${r.message}`, 409)
    if (!r.ok) throw new PublishError('It is already on its way to the network and cannot be stopped from here.', 409)
  }
  await supabaseAdmin.from('short_jobs').update({ status: 'failed', error: 'Cancelled.', finished_at: now() }).eq('publication_id', publicationId).eq('status', 'queued')
  await supabaseAdmin.from('short_publications').update({ status: 'cancelled', updated_at: now() }).eq('id', publicationId)
}

export { youtubeWatchUrl, YoutubeError }

/** Background pass (GitHub Actions, every 10 minutes): moves every video's in-flight HubSpot publications forward and applies the event's YouTube settings and the short's first comment
 *  to shorts that have gone live, so nothing waits for someone to open the Shorts board. Same code the board runs; safe to run at the same time (sends are claimed). */
export async function advanceAllShortPublications(): Promise<{ videos: number; failed: number }> {
  const recent = new Date(Date.now() - 3 * 24 * 3600_000).toISOString()
  const settingsSince = new Date(Date.now() - 48 * 3600_000).toISOString()
  const base = () => supabaseAdmin.from('short_publications').select('short_id').eq('channel_kind', 'hubspot').limit(500)
  const [inflight, scheduled, settings] = await Promise.all([
    base().in('status', ['preparing', 'queued']).gte('created_at', recent),
    base().eq('status', 'scheduled'),
    base().eq('status', 'published').eq('platform', 'youtube').is('yt_settings_applied_at', null).gte('published_at', settingsSince),
  ])
  const shortIds = [...new Set([...(inflight.data ?? []), ...(scheduled.data ?? []), ...(settings.data ?? [])].map(r => r.short_id as string))]
  if (!shortIds.length) return { videos: 0, failed: 0 }
  const { data: vids } = await supabaseAdmin.from('session_video_shorts').select('session_video_id, session_videos!inner(event_id)').in('id', shortIds)
  const byVideo = new Map<string, string>()
  for (const v of (vids ?? []) as unknown as Array<{ session_video_id: string; session_videos: { event_id: string } | { event_id: string }[] }>) {
    const sv = Array.isArray(v.session_videos) ? v.session_videos[0] : v.session_videos
    if (sv) byVideo.set(v.session_video_id, sv.event_id)
  }
  let failed = 0
  for (const [videoId, eventId] of byVideo) { try { await advancePublications(eventId, videoId) } catch { failed++ } }
  return { videos: byVideo.size, failed }
}
