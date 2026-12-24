import { NextRequest, NextResponse } from 'next/server'
import { runDnsChecks } from '@/app/lib/email-senders/run-checks'
import { syncMailivery } from '@/app/lib/email-senders/mailivery'
import { syncRegistration } from '@/app/lib/email-senders/registration'
import { syncGodaddy } from '@/app/lib/email-senders/godaddy'
import { runRenewalCycle } from '@/app/lib/email-senders/renewal-review'
import { syncAlerts } from '@/app/lib/email-senders/alerts'
import { syncTenants } from '@/app/lib/email-senders/tenant-detect'
import { refreshOnboardings } from '@/app/lib/email-senders/onboarding'
import { syncPostmaster } from '@/app/lib/email-senders/google'
import { syncTasks } from '@/app/lib/email-senders/tasks'
import { runAutofix, reviewRecentFixes } from '@/app/lib/email-senders/dns-apply'

/* GET /api/cron/email-sender-checks — daily DNS health check for every sending domain (GitHub Actions: email-sender-checks.yml).
   Auth: Authorization: Bearer <CRON_SECRET>. */
export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { { const checked = await runDnsChecks(); const godaddy = await syncGodaddy(); const postmaster = await syncPostmaster().catch(e => ({ error: e instanceof Error ? e.message : 'failed' })); const tenants = await syncTenants().catch(e => ({ error: e instanceof Error ? e.message : 'failed' })); const renewalReview = await runRenewalCycle().catch(e => ({ error: e instanceof Error ? e.message : 'failed' })); const registration = await syncRegistration().catch(e => ({ skipped: e instanceof Error ? e.message : 'failed' })); const mailivery = await syncMailivery().catch(e => ({ skipped: e instanceof Error ? e.message : 'failed' })); const onboardings = await refreshOnboardings().catch(e => ({ error: e instanceof Error ? e.message : 'failed' })); const fixReview = await reviewRecentFixes().catch(e => ({ error: e instanceof Error ? e.message : 'failed' })); const tasks = await syncTasks().catch(e => ({ error: e instanceof Error ? e.message : 'failed' })); const autofix = await runAutofix().catch(e => ({ error: e instanceof Error ? e.message : 'failed' })); return NextResponse.json({ checked, renewalReview, godaddy, postmaster, tenants, registration, mailivery, tasks, onboardings, fixReview, autofix, alerts: await syncAlerts({ digest: true }) }) } }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Check failed' }, { status: 500 }) }
}
