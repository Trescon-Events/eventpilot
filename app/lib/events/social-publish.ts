// Speaker / partner announcement publishing through HubSpot Social (replaces postiz-publish.ts).
// Same job and same data shapes as before so the screens barely change: publish_results is still
//   { [channelId]: { success, postId, state?: 'QUEUE' | 'PUBLISHED' | 'ERROR', url? } }
// but channelId is now a HubSpot channel id and postId is the HubSpot post (broadcast) id.
// HubSpot posts AS the person who signs in, so every call runs with the signed-in staff member's own HubSpot connection,
// and that person is stamped in scheduled_by — the status cron later reads the posts back with THEIR sign-in.
import { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { hasEventPermission } from '@/app/lib/access/event-access'
import { resolveRequiresClientApproval } from '@/app/lib/events/client-approval-gate'
import { fetchAndResolveApprovalRound } from '@/app/lib/events/approval-round'
import { checkPost, createPost, importMedia, listChannels, postAnalytics, readPosts, type Network, type PostInfo } from '@/app/lib/hubspot/social/publisher'
import { getEventChannels } from '@/app/lib/hubspot/social/event-channels'

export type ChannelResult = { success: boolean; postId: string; state?: string; url?: string }

export class PublishValidationError extends Error {
  status: number
  /** 'not_connected' | 'needs_reconnect' | … — lets the screen offer a "Connect HubSpot" button instead of a bare error. */
  code?: string
  constructor(message: string, status = 422, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// The same label/identifier vocabulary the screens already use (they were written against Postiz's platform ids).
export const NETWORK_IDENTIFIER: Record<Network, string> = { TWITTER: 'x', LINKEDIN: 'linkedin-page', INSTAGRAM: 'instagram', FACEBOOK: 'facebook', YOUTUBE: 'youtube', TIKTOK: 'tiktok' }
const NETWORK_LABEL: Record<string, string> = { TWITTER: 'X', LINKEDIN: 'LinkedIn', INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook', YOUTUBE: 'YouTube', TIKTOK: 'TikTok' }

// An announcement can be scheduled/published only once ALL THREE approval
// layers are resolved (approved/exempted) — no exceptions, not even for
// admins or staff with sae.announcements.publish. (Removed the "skip the approval
// chain" shortcut 2026-08-29, per Madhu, after it silently applied to his own
// account while testing.) sae.announcements.publish still gates whether you may
// touch publishing at all — a separate question from whether THIS announcement is ready.
export async function checkCanPublish(req: NextRequest, eventId: string, announcementId: string, currentStatus: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const session = getSession(req)
  const authorized = session?.adm || await hasEventPermission(session?.sid, eventId, 'sae.announcements.publish')
  if (!authorized) return { ok: false, message: 'Not authorized.' }

  const [{ data: bypasses }, externalResolution, clientResolution] = await Promise.all([
    supabaseAdmin.from('stakeholder_announcements')
      .select('internal_approval_bypassed_at, external_approval_bypassed_at, client_approval_bypassed_at')
      .eq('id', announcementId).single(),
    // First-responder-wins (2026-09-22) — the round's overall resolution (primary OR any CC), not just the main row.
    fetchAndResolveApprovalRound(announcementId, 'external'),
    fetchAndResolveApprovalRound(announcementId, 'client'),
  ])

  const internalOk = currentStatus === 'approved' || currentStatus === 'approved_with_comments' || !!bypasses?.internal_approval_bypassed_at
  if (!internalOk) return { ok: false, message: `Cannot publish — internal approval is still '${currentStatus}'` }

  const layerOk = (status: string, bypassedAt: string | null | undefined) =>
    status === 'none' || status === 'approved' || status === 'approved_with_comments' || !!bypassedAt

  const externalStatus = externalResolution.status
  if (!layerOk(externalStatus, bypasses?.external_approval_bypassed_at)) {
    return { ok: false, message: `Cannot publish — external approval is ${externalStatus === 'changes_requested' ? 'requesting changes' : 'pending'}` }
  }

  const clientStatus = clientResolution.status
  // Where the event's requires_client_approval is on, 'none' stops being acceptable — client sign-off is mandatory before publish.
  if (clientStatus === 'none') {
    const requiresClient = await resolveRequiresClientApproval(eventId)
    if (requiresClient && !bypasses?.client_approval_bypassed_at) {
      return { ok: false, message: 'Cannot publish — this event requires client approval and none has been requested yet.' }
    }
  } else if (!layerOk(clientStatus, bypasses?.client_approval_bypassed_at)) {
    return { ok: false, message: `Cannot publish — client approval is ${clientStatus === 'changes_requested' ? 'requesting changes' : 'pending'}` }
  }

  return { ok: true }
}

const asValidation = (r: { code: string; message: string }) => new PublishValidationError(r.message, ['not_connected', 'needs_reconnect', 'client_not_configured'].includes(r.code) ? 409 : 422, r.code)

// Publishes (or schedules) an announcement to the chosen channels as `staffId`. `scheduledFor: null` = publish now.
// Every channel is validated with HubSpot BEFORE the first post is written, so a problem on one channel (a missing image
// for Instagram, a post that is too long…) stops the whole thing instead of leaving half the channels posted.
export async function publishAnnouncement(announcementId: string, channelIds: string[], scheduledFor: string | null, staffId: string) {
  if (channelIds.length === 0) throw new PublishValidationError('At least one channel must be selected')

  const { data: announcement, error: annErr } = await supabaseAdmin
    .from('stakeholder_announcements').select('*').eq('id', announcementId).single()
  if (annErr || !announcement) throw new PublishValidationError('Announcement not found', 404)

  const eventChannels = await getEventChannels(announcement.event_id)
  const mine = await listChannels(staffId)
  if (!mine.ok) throw asValidation(mine)
  const rights = new Map(mine.channels.map(c => [c.id, c]))
  const channels = channelIds.map(id => {
    const inEvent = eventChannels.find(c => c.id === id)
    if (!inEvent) throw new PublishValidationError(`A selected channel is no longer one of this event's social channels (${id}).`)
    const r = rights.get(id)
    if (!r || !r.active || !r.canPublish) throw new PublishValidationError(`Your HubSpot account cannot publish to ${inEvent.name}. Ask a HubSpot admin for access, or reconnect with the right account.`, 403, 'no_permission')
    return inEvent
  })

  // One public copy of the image in HubSpot, shared by every channel's post.
  let fileIds: number[] | undefined
  if (announcement.creative_url) {
    const media = await importMedia(staffId, announcement.creative_url, { folderPath: '/EventPilot/announcements', timeoutMs: 60_000 })
    if (!media.ok) throw asValidation(media)
    fileIds = [media.fileId]
  }

  const content = (network: Network) => (network === 'TWITTER' ? (announcement.post_copy_x || announcement.post_copy || '') : (announcement.post_copy ?? ''))
  const make = (c: { id: string; network: Network }) => ({ channelId: c.id, content: content(c.network), fileIds, mode: scheduledFor ? 'schedule' as const : 'now' as const, publishAt: scheduledFor ?? undefined })

  for (const c of channels) {
    const chk = await checkPost(staffId, make(c))
    if (!chk.ok) throw new PublishValidationError(`${c.name}: ${chk.message}`, chk.code === 'approval_required' ? 409 : 422, chk.code)
  }

  const results: Record<string, ChannelResult> = {}
  const failures: string[] = []
  for (const c of channels) {
    const r = await createPost(staffId, make(c))
    if (r.ok) results[c.id] = { success: true, postId: r.guid, state: 'QUEUE' }
    else failures.push(`${c.name}: ${r.message}`)
  }
  if (Object.keys(results).length === 0) throw new PublishValidationError(failures[0] ?? 'HubSpot did not accept the post.', 502)

  // HubSpot accepting the request confirms it was queued, not that it is live on every network yet — status stays
  // 'scheduled' (scheduled_for = now for publish-now) so the status check / cron confirms real delivery before anything says 'published'.
  const effectiveScheduledFor = scheduledFor ?? new Date().toISOString()
  const { data, error } = await supabaseAdmin
    .from('stakeholder_announcements')
    .update({
      status: 'scheduled',
      scheduled_for: effectiveScheduledFor,
      postiz_channel_ids: Object.keys(results),   // legacy column name — now holds HubSpot channel ids
      publish_results: results,
      ...(staffId !== 'super-admin' ? { scheduled_by: staffId } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', announcementId)
    .select('id, status, scheduled_for, publish_results')
    .single()
  if (error) throw new PublishValidationError(error.message, 500)
  return { ...data, partial_failures: failures }
}

// Pure resolver shared by the 15-min status cron and the on-demand check: given stored per-channel results and HubSpot's
// current view of those posts, returns the updated results plus whether any channel is still in flight or has failed.
// States are kept in the old vocabulary ('QUEUE' / 'PUBLISHED' / 'ERROR') because the screens render those.
export function resolveChannelResults(
  results: Record<string, ChannelResult>,
  posts: PostInfo[],
  urls: Map<string, string> = new Map(),
): { updatedResults: Record<string, ChannelResult>; anyQueue: boolean; anyError: boolean } {
  const byGuid = new Map(posts.map(p => [p.guid, p]))
  const updatedResults: Record<string, ChannelResult> = { ...results }
  let anyError = false
  let anyQueue = false
  for (const channelId of Object.keys(results)) {
    const post = byGuid.get(results[channelId].postId)
    if (!post) { anyQueue = true; continue }
    const state = post.status === 'published' ? 'PUBLISHED' : post.status === 'failed' || post.status === 'canceled' || post.status === 'draft' ? 'ERROR' : 'QUEUE'
    updatedResults[channelId] = { ...results[channelId], state, url: urls.get(post.guid) ?? post.hubspotUrl ?? results[channelId].url }
    if (state === 'ERROR') anyError = true
    else if (state === 'QUEUE') anyQueue = true
  }
  return { updatedResults, anyQueue, anyError }
}

/** Reads this announcement's posts back from HubSpot (as `staffId`) and resolves them; null when HubSpot can't be reached (sign-in lapsed…) so callers leave things as they are. */
export async function refreshResults(staffId: string, results: Record<string, ChannelResult>) {
  const guids = Object.values(results).map(r => r.postId).filter(Boolean)
  const r = await readPosts(staffId, guids)
  if (!r.ok) return { error: r }
  const published = r.posts.filter(p => p.status === 'published').map(p => p.guid)
  const urls = new Map<string, string>()
  if (published.length) {
    const an = await postAnalytics(staffId, { guids: published })
    if (an.ok) for (const p of an.posts) if (p.guid && p.url) urls.set(p.guid, p.url)
  }
  return { ...resolveChannelResults(results, r.posts, urls) }
}

// On-demand version of the status cron's per-row check, scoped to ONE announcement — used by the live "Post Now" progress modal
// to poll for a real confirmation/link within seconds rather than waiting up to 15 minutes. Reads with the SCHEDULER's HubSpot sign-in.
export async function checkAnnouncementPublishStatus(announcementId: string, actorStaffId?: string) {
  const { data: row, error } = await supabaseAdmin
    .from('stakeholder_announcements')
    .select('id, status, scheduled_for, scheduled_by, publish_results')
    .eq('id', announcementId)
    .single()
  if (error || !row) throw new PublishValidationError('Announcement not found', 404)
  if (row.status !== 'scheduled' || !row.publish_results) return { id: row.id, status: row.status, publish_results: row.publish_results }
  const results = row.publish_results as Record<string, ChannelResult>
  if (Object.keys(results).length === 0) return { id: row.id, status: row.status, publish_results: row.publish_results }

  const staff = (row.scheduled_by as string | null) ?? actorStaffId
  if (!staff) return { id: row.id, status: row.status, publish_results: row.publish_results }
  const res = await refreshResults(staff, results)
  if ('error' in res && res.error) return { id: row.id, status: row.status, publish_results: row.publish_results }   // can't reach HubSpot right now — keep waiting
  const { updatedResults, anyQueue, anyError } = res as { updatedResults: Record<string, ChannelResult>; anyQueue: boolean; anyError: boolean }

  const patch = anyQueue
    ? { publish_results: updatedResults, updated_at: new Date().toISOString() }
    : anyError
      ? { status: 'failed', publish_results: updatedResults, updated_at: new Date().toISOString() }
      : { status: 'published', published_at: new Date().toISOString(), publish_results: updatedResults, updated_at: new Date().toISOString() }

  const { data: updated, error: updateErr } = await supabaseAdmin
    .from('stakeholder_announcements').update(patch).eq('id', announcementId)
    .select('id, status, published_at, publish_results').single()
  if (updateErr || !updated) throw new PublishValidationError(updateErr?.message ?? 'Could not update status', 500)
  return updated
}

// Renders publish_results into the {{platform_links}} <ul> the notify templates use. Channel names come from the event's own
// channel list (no HubSpot call needed). Channels with no confirmed link yet are omitted.
export async function buildPlatformLinksHtml(publishResults: Record<string, ChannelResult> | null, eventId: string): Promise<string> {
  if (!publishResults) return ''
  const entries = Object.entries(publishResults).filter((e): e is [string, ChannelResult & { url: string }] => !!e[1].url)
  if (entries.length === 0) return ''
  const byId = new Map((await getEventChannels(eventId)).map(c => [c.id, c]))
  const items = entries.map(([channelId, r]) => {
    const ch = byId.get(channelId)
    const label = (ch && NETWORK_LABEL[ch.network]) || ch?.name || 'Post'
    return `<li><a href="${r.url}">${label}</a></li>`
  })
  return `<ul>${items.join('')}</ul>`
}
