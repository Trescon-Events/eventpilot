import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { testMailivery } from '@/app/lib/email-senders/mailivery'

/* POST -> read-only test call to Mailivery. Admin-only. */
export async function POST(req: NextRequest) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  return NextResponse.json(await testMailivery())
}
