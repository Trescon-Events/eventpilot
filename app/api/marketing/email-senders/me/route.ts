import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { getLevel, getDomainsLevel } from '@/app/lib/email-senders/access'

/* GET -> { level: 'user' | 'admin' | null } for the signed-in person, so screens can hide controls they cannot use. The server still re-checks every action. */
export async function GET(req: NextRequest) {
  const s = getSession(req)
  if (!s) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const domains = req.nextUrl.searchParams.get('m') === 'domains'
  return NextResponse.json({ level: domains ? await getDomainsLevel(s) : await getLevel(s) })
}
