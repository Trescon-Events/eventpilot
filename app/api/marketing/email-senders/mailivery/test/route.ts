import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { testMailivery } from '@/app/lib/email-senders/mailivery'

/* POST -> read-only test call to Mailivery. Admin-only. */
export async function POST(req: NextRequest) {
  const g = await gateApi(req, 'admin')
  if (g instanceof NextResponse) return g
  return NextResponse.json(await testMailivery())
}
