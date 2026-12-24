import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { syncGodaddy } from '@/app/lib/email-senders/godaddy'
import { syncRegistration } from '@/app/lib/email-senders/registration'

/* POST -> read the GoDaddy account now (and the public registration records) and update expiry / auto-renew in the registry. Read-only against GoDaddy. Admin-only. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin')
  if (g instanceof NextResponse) return g
  const godaddy = await syncGodaddy()
  const registration = await syncRegistration(godaddy.matched ? (godaddy.missing ?? []).map(x => x.toLowerCase()) : undefined).catch(() => ({ checked: 0, updated: 0, failed: ['lookup failed'] }))
  return NextResponse.json({ godaddy, registration })
}
