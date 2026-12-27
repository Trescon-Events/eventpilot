import { supabaseAdmin } from '@/app/lib/supabase'
import { postAnalytics } from '@/app/lib/hubspot/social/publisher'
import { eventChannel, tokenFor, getVideo, putVideo, addToPlaylist, postFirstComment, ytTags } from './youtube'

/* Per-event YouTube settings for Shorts. HubSpot publishes the video with its own defaults; the moment it is live EventPilot
   finishes the job directly on YouTube (the HubSpot connector cannot set any of these). Every step is independent: one failing
   (say the comment) never undoes the others, and the outcome is written on the publication so the team can see it.
   "Notify subscribers" is only possible at upload time, so it is not offered. */

export type ShortsYtSettings = {
  playlistId?: string | null; playlistTitle?: string | null
  tags?: string[]; categoryId?: string | null; language?: string | null
  madeForKids?: boolean; license?: 'youtube' | 'creativeCommon'; embeddable?: boolean
  firstComment?: string | null
}

export const DEFAULT_SHORTS_SETTINGS: ShortsYtSettings = { tags: [], madeForKids: false, license: 'youtube', embeddable: true }

export async function getShortsSettings(eventId: string): Promise<ShortsYtSettings> {
  const { data } = await supabaseAdmin.from('event_youtube_channel').select('shorts_settings').eq('event_id', eventId).maybeSingle()
  return { ...DEFAULT_SHORTS_SETTINGS, ...((data?.shorts_settings as ShortsYtSettings | null) ?? {}) }
}

export function cleanShortsSettings(x: unknown): ShortsYtSettings {
  const o = (x ?? {}) as Record<string, unknown>
  const str = (v: unknown, max: number) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
  return {
    playlistId: str(o.playlistId, 80), playlistTitle: str(o.playlistTitle, 200),
    tags: Array.isArray(o.tags) ? o.tags.map(t => String(t).replace(/[<>,]/g, '').trim()).filter(Boolean).slice(0, 30) : [],
    categoryId: str(o.categoryId, 4), language: str(o.language, 10),
    madeForKids: o.madeForKids === true, license: o.license === 'creativeCommon' ? 'creativeCommon' : 'youtube', embeddable: o.embeddable !== false,
    firstComment: str(o.firstComment, 10000),
  }
}

/** The YouTube video id inside a watch / shorts / youtu.be link. */
export function videoIdFromUrl(url: string | null): string | null {
  if (!url) return null
  const m = url.match(/[?&]v=([\w-]{11})/) ?? url.match(/\/shorts\/([\w-]{11})/) ?? url.match(/youtu\.be\/([\w-]{11})/)
  return m ? m[1] : null
}

/** A YouTube watch link as the Shorts link (youtube.com/shorts/<id>); anything else is returned as it came. */
export function asShortsUrl(url: string | null): string | null {
  const id = videoIdFromUrl(url)
  return id ? `https://www.youtube.com/shorts/${id}` : url
}

/** Applies the event's Shorts settings to a published short. Returns the note to show the team ('' = everything applied). */
export async function applyShortsSettings(pubId: string): Promise<void> {
  const { data: p } = await supabaseAdmin.from('short_publications').select('id, event_id, short_id, url, yt_video_id, yt_settings_applied_at').eq('id', pubId).maybeSingle()
  if (!p || p.yt_settings_applied_at) return
  const done = (note: string) => supabaseAdmin.from('short_publications').update({ yt_settings_applied_at: new Date().toISOString(), yt_settings_note: note || null }).eq('id', pubId)
  const videoId = (p.yt_video_id as string | null) ?? videoIdFromUrl(p.url as string | null)
  if (!videoId) return   // the YouTube link is not known yet — tried again on the next check
  const settings = await getShortsSettings(p.event_id as string)
  let ch; try { ch = await eventChannel(p.event_id as string) } catch (e) { await done(`Not applied — ${e instanceof Error ? e.message : 'no YouTube channel is connected for this event.'}`); return }
  const problems: string[] = []
  try {
    const token = await tokenFor(ch.connectionId)
    const v = await getVideo(token, videoId)
    if (!v) { await supabaseAdmin.from('short_publications').update({ yt_video_id: videoId }).eq('id', pubId); return }   // not visible yet (or on another channel) — retried
    const tags = ytTags([...new Set([...((v.snippet.tags as string[] | undefined) ?? []), ...(settings.tags ?? [])])])
    const snippet: Record<string, unknown> = { ...v.snippet, categoryId: settings.categoryId || v.snippet.categoryId, tags }
    if (settings.language) { snippet.defaultLanguage = settings.language; snippet.defaultAudioLanguage = settings.language }
    delete snippet.thumbnails; delete snippet.channelId; delete snippet.channelTitle; delete snippet.publishedAt; delete snippet.localized; delete snippet.liveBroadcastContent
    const status: Record<string, unknown> = { privacyStatus: v.status.privacyStatus, embeddable: settings.embeddable !== false, license: settings.license ?? 'youtube', selfDeclaredMadeForKids: settings.madeForKids === true, ...(v.status.publishAt ? { publishAt: v.status.publishAt } : {}) }
    await putVideo(token, videoId, snippet, status)
    if (settings.playlistId) await addToPlaylist(token, settings.playlistId, videoId).catch(e => { problems.push(`playlist: ${e instanceof Error ? e.message : 'failed'}`) })
    const { data: sh } = await supabaseAdmin.from('session_video_shorts').select('first_comment').eq('id', p.short_id as string).maybeSingle()
    const comment = ((sh?.first_comment as string | null) || settings.firstComment || '').trim()
    if (comment) await postFirstComment(token, videoId, comment).catch(e => { problems.push(`first comment: ${e instanceof Error ? e.message : 'failed'}`) })
  } catch (e) { problems.push(e instanceof Error ? e.message : 'failed') }
  await supabaseAdmin.from('short_publications').update({ yt_video_id: videoId }).eq('id', pubId)
  await done(problems.length ? `YouTube settings partly applied — ${problems.join('; ')}` : '')
}

/** Published YouTube shorts from the last two days whose settings are still outstanding (HubSpot can take a moment to expose the link). */
export async function applyOutstandingShortsSettings(shortIds: string[]): Promise<void> {
  if (!shortIds.length) return
  const since = new Date(Date.now() - 48 * 3600_000).toISOString()
  const { data } = await supabaseAdmin.from('short_publications').select('id, url, hubspot_guid, created_by_staff_id').in('short_id', shortIds).eq('platform', 'youtube').eq('channel_kind', 'hubspot').eq('status', 'published').is('yt_settings_applied_at', null).gte('published_at', since)
  for (const r of data ?? []) {
    if (!videoIdFromUrl(r.url as string | null) && r.hubspot_guid && r.created_by_staff_id) {
      const an = await postAnalytics(r.created_by_staff_id as string, { guids: [r.hubspot_guid as string] }).catch(() => null)
      const url = an && an.ok ? an.posts[0]?.url ?? null : null
      if (url) await supabaseAdmin.from('short_publications').update({ url: asShortsUrl(url) }).eq('id', r.id)
    }
    await applyShortsSettings(r.id as string).catch(() => {})
  }
}
