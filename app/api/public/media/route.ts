import { NextRequest, NextResponse } from 'next/server'
import { presignGet, verifyMediaLink } from '@/app/lib/session-videos/storage'

/* Streams a session-video file to an outside reviewer from OUR domain (11 Dec 2026). Approval and share pages used raw storage links, which a client's firewall
   can block (the player stayed black and the covers broke). The link is signed and time-limited (see publicMediaUrl), reaches only session-videos/ files,
   and passes Range requests through so the player can seek. Public via middleware's /api/public prefix; the signature is the key. */

export const dynamic = 'force-dynamic'
const PASS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition', 'etag', 'last-modified']

async function serve(req: NextRequest, method: 'GET' | 'HEAD') {
  const sp = req.nextUrl.searchParams
  const key = sp.get('k') ?? '', exp = Number(sp.get('e')), dl = sp.get('d') ?? '', sig = sp.get('s') ?? ''
  if (!verifyMediaLink(key, exp, dl, sig)) return NextResponse.json({ error: 'This link is not valid or has expired. Ask the sender for a new one.' }, { status: 403 })
  const secondsLeft = Math.max(60, Math.floor(exp - Date.now() / 1000))
  const url = await presignGet(key, Math.min(secondsLeft, 3600), dl || undefined)
  const headers: Record<string, string> = {}
  const range = req.headers.get('range'); if (range) headers.Range = range
  const up = await fetch(url, { method, headers }).catch(() => null)
  if (!up || (!up.ok && up.status !== 206)) return NextResponse.json({ error: 'File not available.' }, { status: up?.status === 404 ? 404 : 502 })
  const out = new Headers()
  for (const h of PASS) { const v = up.headers.get(h); if (v) out.set(h, v) }
  out.set('Cache-Control', 'private, no-store')
  return new Response(method === 'HEAD' ? null : up.body, { status: up.status, headers: out })
}

export const GET = (req: NextRequest) => serve(req, 'GET')
export const HEAD = (req: NextRequest) => serve(req, 'HEAD')
