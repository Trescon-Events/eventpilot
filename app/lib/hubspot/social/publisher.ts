import { hubspotMcp, isMcpError, type McpError } from './mcp'

/* HubSpot Social publisher (replaces app/lib/postiz.ts). Every call runs AS a staff member — HubSpot posts as the person
   whose sign-in is used (see auth.ts) — and returns a plain result object: `{ ok: true, … }` or `{ ok: false, code, message }`
   so screens can show "Connect HubSpot" / "Reconnect HubSpot" instead of a stack trace.

   HubSpot's write tools have a built-in preview step (confirmed=false validates and returns the post as it will be written,
   nothing is saved; confirmed=true writes). EventPilot's own Publish / Schedule click is the person's approval, so each write
   here runs the preview first — which surfaces HubSpot's validation errors (missing video, title too long, channel not
   allowed…) before anything is created — then confirms with identical arguments. */

export type Fail = { ok: false; code: McpError['code'] | 'validation' | 'approval_required' | 'no_permission' | 'not_found' | 'failed'; message: string }
export type Ok<T> = { ok: true } & T
export type Result<T> = Ok<T> | Fail

export type Network = 'FACEBOOK' | 'INSTAGRAM' | 'LINKEDIN' | 'TIKTOK' | 'TWITTER' | 'YOUTUBE'
export type Channel = { id: string; network: Network; handle: string; name: string; active: boolean; canDraft: boolean; canPublish: boolean }
export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'canceled' | 'unknown'
export type PostInfo = { guid: string; channelId: string; channelName: string; network: Network; status: PostStatus; publishAt: string | null; hubspotUrl: string | null; content?: string; title?: string }

const STATUS: Record<string, PostStatus> = { DRAFT: 'draft', SCHEDULED: 'scheduled', PENDING: 'publishing', PUBLISHING: 'publishing', PUBLISHED: 'published', FAILED: 'failed', CANCELED: 'canceled', CANCELLED: 'canceled' }
const toStatus = (s: unknown): PostStatus => STATUS[String(s ?? '').toUpperCase()] ?? 'unknown'

/** Maps a thrown HubSpot tool error (plain text) to a code the UI can act on. */
function classify(message: string): Fail {
  const m = message || 'HubSpot rejected the request'
  if (/requires? hubspot approval|needs? hubspot approval/i.test(m)) return { ok: false, code: 'approval_required', message: 'HubSpot requires an approver to approve this post first. It can be saved as a draft instead.' }
  if (/denied this change|do not have .*access to channel|missing.*permission|reauthori[sz]e/i.test(m)) return { ok: false, code: 'no_permission', message: m }
  if (/not found/i.test(m)) return { ok: false, code: 'not_found', message: m }
  if (/can't publish this post|rejected this post|must|invalid|too long|exceed|requires|required/i.test(m)) return { ok: false, code: 'validation', message: m }
  return { ok: false, code: 'failed', message: m }
}

async function session(staffId: string) {
  const m = await hubspotMcp(staffId)
  return isMcpError(m) ? ({ ok: false, code: m.code, message: m.message } as Fail) : m
}

/** Channels the signed-in person can see in HubSpot, with what they may do on each. */
export async function listChannels(staffId: string): Promise<Result<{ channels: Channel[] }>> {
  const s = await session(staffId); if ('ok' in s) return s
  try {
    const r = await s.call('get_social_channels', {}) as { channels?: { channelId: string; network: Network; handle?: string; name: string; active: boolean; capabilities?: string[] }[] }
    return { ok: true, channels: (r.channels ?? []).map(c => ({ id: c.channelId, network: c.network, handle: c.handle ?? '', name: c.name, active: c.active, canDraft: !!c.capabilities?.includes('DRAFT'), canPublish: !!c.capabilities?.includes('PUBLISH') })) }
  } catch (e) { return classify(e instanceof Error ? e.message : String(e)) }
}

/** Gives HubSpot a link to fetch a video/image from, waits for the import, returns the File Manager file id.
    The file becomes PUBLIC in HubSpot (networks fetch it without signing in); pass `expiresAt` for a self-cleaning copy
    (leave it unset when a scheduled post still needs the file later). */
export async function importMedia(staffId: string, sourceUrl: string, opts: { fileName?: string; folderPath?: string; expiresAt?: string; timeoutMs?: number } = {}): Promise<Result<{ fileId: number }>> {
  const s = await session(staffId); if ('ok' in s) return s
  try {
    const start = await s.call('import_file_from_url', {
      sourceUrl, access: 'PUBLIC', confirmationStatus: 'CONFIRMED',
      folderPath: opts.folderPath ?? '/EventPilot',
      ...(opts.fileName ? { fileName: opts.fileName } : {}),
      ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
    }) as { downloadId?: number }
    if (!start.downloadId) return { ok: false, code: 'failed', message: 'HubSpot did not start the file import.' }
    const deadline = Date.now() + (opts.timeoutMs ?? 120_000)
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 3000))
      const st = await s.call('get_file_import_status', { downloadId: start.downloadId }) as { state?: string; fileId?: number; failure?: { message?: string } }
      if (st.state === 'SUCCESS' && st.fileId) return { ok: true, fileId: st.fileId }
      if (st.state === 'FAILED') return { ok: false, code: 'failed', message: st.failure?.message ?? 'HubSpot could not download the file.' }
    }
    return { ok: false, code: 'failed', message: 'HubSpot is still importing the file — try again in a minute.' }
  } catch (e) { return classify(e instanceof Error ? e.message : String(e)) }
}

type WriteResult = { outcome?: string; post?: { broadcastGuid?: string; status?: string; publishAt?: string; hubspotUrl?: string } }

async function write(staffId: string, args: Record<string, unknown>, dry = false): Promise<Result<{ guid: string; status: PostStatus; publishAt: string | null; hubspotUrl: string | null }>> {
  const s = await session(staffId); if ('ok' in s) return s
  try {
    await s.call('manage_social_posts', { ...args, confirmed: false })           // validates; writes nothing
    if (dry) return { ok: true, guid: '', status: 'draft', publishAt: null, hubspotUrl: null }
    const r = await s.call('manage_social_posts', { ...args, confirmed: true }) as WriteResult
    const guid = r.post?.broadcastGuid
    if (!guid) return { ok: false, code: 'failed', message: 'HubSpot did not return the post.' }
    return { ok: true, guid, status: r.outcome === 'PUBLISHING' ? 'publishing' : toStatus(r.post?.status), publishAt: r.post?.publishAt ?? null, hubspotUrl: r.post?.hubspotUrl ?? null }
  } catch (e) { return classify(e instanceof Error ? e.message : String(e)) }
}

export type CreatePostInput = {
  channelId: string
  content: string
  /** YouTube video title (≤100 chars) or LinkedIn document title (≤58). */
  title?: string
  fileIds?: number[]
  /** draft = save only · schedule = at publishAt (or HubSpot's best time if omitted) · now = publish immediately */
  mode: 'draft' | 'schedule' | 'now'
  publishAt?: string
}

function createArgs(p: CreatePostInput) {
  return {
    action: 'CREATE', channelId: p.channelId, content: p.content,
    mode: p.mode === 'now' ? 'PUBLISH_NOW' : p.mode === 'schedule' ? 'SCHEDULE' : 'DRAFT',
    ...(p.title ? { title: p.title } : {}), ...(p.fileIds?.length ? { fileIds: p.fileIds } : {}),
    ...(p.mode === 'schedule' && p.publishAt ? { publishAt: p.publishAt } : {}),
  }
}

/** One post on one channel (a multi-channel announcement is one call per channel). */
export function createPost(staffId: string, p: CreatePostInput) { return write(staffId, createArgs(p)) }

/** Validates a post with HubSpot WITHOUT creating anything — used to check every channel of a multi-channel post before the first one is written. */
export async function checkPost(staffId: string, p: CreatePostInput): Promise<Result<object>> {
  const r = await write(staffId, createArgs(p), true)
  return r.ok ? { ok: true } : r
}

/** Posts on the HubSpot calendar in a date range (optionally only some channels), with a text preview. */
export async function listPosts(staffId: string, q: { channelIds: string[]; startDate: string; endDate: string }): Promise<Result<{ posts: PostInfo[] }>> {
  const s = await session(staffId); if ('ok' in s) return s
  try {
    const r = await s.call('read_social_posts', { channelIds: q.channelIds, startDate: q.startDate, endDate: q.endDate, include: ['CONTENT'] }) as { posts?: { broadcastGuid: string; channelId: string; channelName: string; network: Network; status: string; publishAt?: string; hubspotUrl?: string; content?: string; title?: string }[] }
    return { ok: true, posts: (r.posts ?? []).map(p => ({ guid: p.broadcastGuid, channelId: p.channelId, channelName: p.channelName, network: p.network, status: toStatus(p.status), publishAt: p.publishAt ?? null, hubspotUrl: p.hubspotUrl ?? null, content: p.content, title: p.title })) }
  } catch (e) { return classify(e instanceof Error ? e.message : String(e)) }
}

/** Move an existing draft/scheduled post to a new time (or schedule a draft). */
export function reschedulePost(staffId: string, guid: string, publishAt: string) {
  return write(staffId, { action: 'UPDATE', broadcastGuid: guid, mode: 'SCHEDULE', publishAt })
}
export function publishDraftNow(staffId: string, guid: string) {
  return write(staffId, { action: 'UPDATE', broadcastGuid: guid, mode: 'PUBLISH_NOW' })
}
export function editPost(staffId: string, guid: string, patch: { content?: string; title?: string; fileIds?: number[] }) {
  return write(staffId, { action: 'UPDATE', broadcastGuid: guid, ...patch })
}
/** Unschedules (back to a draft). HubSpot has no delete, and a published post cannot be taken back through any API. */
export function cancelPost(staffId: string, guid: string) {
  return write(staffId, { action: 'CANCEL', broadcastGuid: guid })
}

/** Current state of posts by id — used to sync status back into EventPilot. */
export async function readPosts(staffId: string, guids: string[], withContent = false): Promise<Result<{ posts: PostInfo[] }>> {
  if (!guids.length) return { ok: true, posts: [] }
  const s = await session(staffId); if ('ok' in s) return s
  try {
    const out: PostInfo[] = []
    for (let i = 0; i < guids.length; i += 50) {
      const r = await s.call('read_social_posts', { broadcastGuids: guids.slice(i, i + 50), ...(withContent ? { include: ['CONTENT'] } : {}) }) as { posts?: { broadcastGuid: string; channelId: string; channelName: string; network: Network; status: string; publishAt?: string; hubspotUrl?: string; content?: string; title?: string }[] }
      for (const p of r.posts ?? []) out.push({ guid: p.broadcastGuid, channelId: p.channelId, channelName: p.channelName, network: p.network, status: toStatus(p.status), publishAt: p.publishAt ?? null, hubspotUrl: p.hubspotUrl ?? null, content: p.content, title: p.title })
    }
    return { ok: true, posts: out }
  } catch (e) { return classify(e instanceof Error ? e.message : String(e)) }
}

export type PostStats = { guid: string | null; postKey: string; network: Network; channelName: string; publishAt: string | null; url: string | null; likes?: number; comments?: number; shares?: number; clicks?: number; impressions?: number }

/** Published posts with engagement (includes posts published directly on the network, source EXTERNAL). */
export async function postAnalytics(staffId: string, q: { guids?: string[]; channelIds?: string[]; startDate?: string; endDate?: string } = {}): Promise<Result<{ posts: PostStats[] }>> {
  const s = await session(staffId); if ('ok' in s) return s
  try {
    const r = await s.call('get_social_post_analytics', {
      ...(q.guids?.length ? { broadcastGuids: q.guids } : {}), ...(q.channelIds?.length ? { channelIds: q.channelIds } : {}),
      ...(q.startDate ? { startDate: q.startDate } : {}), ...(q.endDate ? { endDate: q.endDate } : {}),
    }) as { posts?: { broadcastGuid?: string; postKey: string; network: Network; channelName: string; publishAt?: string; url?: string; stats?: Record<string, number> }[] }
    return { ok: true, posts: (r.posts ?? []).map(p => ({ guid: p.broadcastGuid ?? null, postKey: p.postKey, network: p.network, channelName: p.channelName, publishAt: p.publishAt ?? null, url: p.url ?? null, ...p.stats })) }
  } catch (e) { return classify(e instanceof Error ? e.message : String(e)) }
}
