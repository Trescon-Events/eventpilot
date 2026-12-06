import { join } from 'node:path'
import { supabaseAdmin } from '@/app/lib/supabase'
import { downloadToFile } from '@/app/lib/session-videos/storage'
import type { ShortJob } from '@/app/lib/session-videos/short-jobs'
import { logShortJob } from '@/app/lib/session-videos/short-jobs'
import { eventChannel, setPrivacy, tokenFor, uploadVideoFile, videoStatus, youtubeWatchUrl, ytDescription, ytTags, ytTitle } from '@/app/lib/session-videos/youtube'
import { makeScratch } from './ffmpeg-utils'
import { rmSync } from 'node:fs'

/* short_jobs kind 'publish': upload one approved short (HD, 9:16 or 16:9, captions burned in) to the event's YouTube channel as a Short and make it public
   (or schedule it). Nothing else is touched: no playlist is changed, no thumbnail is set (YouTube picks a frame). Once YouTube has a video id the
   row keeps it, so a retry never uploads a second copy. */

const now = () => new Date().toISOString()

export async function runShortPublish(job: ShortJob): Promise<void> {
  if (!job.publication_id) throw new Error('No publication on this job.')
  const { data: p } = await supabaseAdmin.from('short_publications').select('*').eq('id', job.publication_id).single()
  if (!p) throw new Error('Publication not found.')
  if (p.status === 'cancelled') return
  const { data: s } = await supabaseAdmin.from('session_video_shorts').select('id, event_id, files, captions_rev').eq('id', p.short_id).single()
  const key = (s?.files as Record<string, string | number> | null)?.[`hd_${p.format}`] as string | undefined
  if (!s || !key) throw new Error('The HD file is missing.')
  const set = (patch: Record<string, unknown>) => supabaseAdmin.from('short_publications').update({ ...patch, updated_at: now() }).eq('id', p.id)
  const dir = makeScratch()
  try {
    const ch = await eventChannel(s.event_id as string)
    const token = await tokenFor((p.channel_id as string) || ch.connectionId)
    let ytId = p.youtube_video_id as string | null
    if (!ytId) {
      await logShortJob(job.id, 'Downloading the HD clip')
      const file = join(dir, 'short.mp4'); await downloadToFile(key, file)
      await logShortJob(job.id, 'Uploading to YouTube')
      ytId = await uploadVideoFile(token, file, { title: ytTitle((p.title as string) || 'Short'), description: ytDescription(p.caption as string), tags: ytTags([]), categoryId: ch.categoryId, thumbnailUrl: null, renderJobId: null, renderPath: null })
      await set({ youtube_video_id: ytId })
    }
    const publishAt = p.scheduled_for as string | null
    await setPrivacy(token, ytId, { privacy: 'public', publishAt })
    let after = await videoStatus(token, ytId)
    for (let i = 0; i < 5 && !publishAt && after?.privacy !== 'public'; i++) { await new Promise(r => setTimeout(r, 3000)); after = await videoStatus(token, ytId) }
    if (publishAt ? after?.publishAt == null : after?.privacy !== 'public') {
      await set({ status: 'failed', url: youtubeWatchUrl(ytId), error: 'Uploaded, but YouTube kept it private. Open it in YouTube Studio and publish it there.' })
      return
    }
    await set(publishAt ? { status: 'scheduled', url: youtubeWatchUrl(ytId), error: null } : { status: 'published', url: youtubeWatchUrl(ytId), published_at: now(), error: null })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
