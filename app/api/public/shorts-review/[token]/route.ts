import { NextRequest, NextResponse } from 'next/server'
import { shortsReviewView, submitShortsReview } from '@/app/lib/session-videos/shorts-approval'

/* A reviewer's side of a short-clips approval (1 Dec 2026) — public (middleware's /api/public prefix), reachable only with their private token.
   GET   the clips to review (low-res preview + live captions, cover, title, teaser) and the round's state
   POST  { answers: [{ short_id, decision: 'approved'|'approved_with_comments'|'changes_requested'|'rejected', comment? }] } — one submit for all clips */

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const v = await shortsReviewView(token).catch(() => ({ error: 'Could not load this review.', status: 500 as const }))
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: v.status })
  return NextResponse.json(v, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const b = await req.json().catch(() => null) as { answers?: Array<{ short_id: string; decision: string; comment?: string | null }> } | null
  if (!Array.isArray(b?.answers)) return NextResponse.json({ error: 'answers required' }, { status: 400 })
  const r = await submitShortsReview(token, b.answers).catch(() => ({ error: 'Could not save your answers.', status: 500 }))
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ ok: true })
}
