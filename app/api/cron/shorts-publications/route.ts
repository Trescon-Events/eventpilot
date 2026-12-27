/**
 * GET /api/cron/shorts-publications
 *
 * Runs every 10 minutes (GitHub Actions). Keeps Shorts published through HubSpot moving without anyone opening the Shorts board: sends clips whose HD file is ready,
 * reads their status from HubSpot, and once a YouTube short is live applies the event's YouTube settings (playlist, tags, category…) and posts its first comment.
 * Then emails anyone whose HubSpot sign-in has lapsed while they still have posts waiting (once a day each). See shorts-publish.ts (advanceAllShortPublications) and app/lib/hubspot/social/reconnect-nudge.ts.
 *
 * Auth: CRON_SECRET Bearer token (same pattern as every other cron endpoint).
 */
import { NextRequest, NextResponse } from 'next/server'
import { advanceAllShortPublications } from '@/app/lib/session-videos/shorts-publish'
import { nudgeLapsedHubspotSignIns } from '@/app/lib/hubspot/social/reconnect-nudge'

export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const advanced = await advanceAllShortPublications()
  const nudge = await nudgeLapsedHubspotSignIns()
  return NextResponse.json({ ok: true, ...advanced, nudge })
}
