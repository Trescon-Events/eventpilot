import type { NextRequest } from 'next/server'
import { requireScreens } from '@/app/lib/screens/service'
import { requireVideos } from './service'

/** The video kit (thumbnail + title card) is Step 1 of a producer's session-video flow, so sae.videos.manage may see and approve it as well as
    the Stage Screens permissions (30 Nov 2026: a producer holding only the videos permission was stuck at Step 1). */
export async function requireScreensOrVideos(req: NextRequest, eventId: string, level: 'view' | 'edit') {
  const a = await requireScreens(req, eventId, level); if (!('error' in a)) return a
  const v = await requireVideos(req, eventId); return 'error' in v ? a : v
}
