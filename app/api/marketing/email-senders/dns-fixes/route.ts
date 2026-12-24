import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { listProposals, recentFixes, autofixEnabled } from '@/app/lib/email-senders/dns-apply'
import { godaddyWriteStatus } from '@/app/lib/email-senders/godaddy'
import { cloudflareStatus } from '@/app/lib/email-senders/dns-providers'

/* GET -> every proposed DNS fix from the latest checks, the recent change log, whether automatic fixing is on, and which DNS hosts have a token. Admin only. */
export async function GET(req: NextRequest) {
  { const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g }
  const [proposals, log, auto, gd, cf] = await Promise.all([listProposals(), recentFixes(), autofixEnabled(), godaddyWriteStatus(), cloudflareStatus()])
  return NextResponse.json({ proposals, log, autofix: auto, tokens: { godaddy: gd.configured, cloudflare: cf.configured } })
}
