/**
 * GET /api/cron/shorts-publications
 *
 * Runs every 10 minutes (GitHub Actions). Keeps Shorts published through HubSpot moving without anyone opening the Shorts board: sends clips whose HD file is ready,
 * reads their status from HubSpot, and once a YouTube short is live applies the event's YouTube settings (playlist, tags, category…) and posts its first comment.
 * See app/lib/session-videos/shorts-publish.ts (advanceAllShortPublications).
 *
 * Auth: CRON_SECRET Bearer token (same pattern as every other cron endpoint).
 */
import { NextRequest, NextResponse } from 'next/server'
import { advanceAllShortPublications } from '@/app/lib/session-videos/shorts-publish'

export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  return NextResponse.json({ ok: true, ...(await advanceAllShortPublications()) })
}
