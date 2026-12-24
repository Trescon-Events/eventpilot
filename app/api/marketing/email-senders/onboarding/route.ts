import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { connectStep, ensureOnboarding, loadFacts, openOnboardings, runSetup, setManual, setPurpose, setSkipped } from '@/app/lib/email-senders/onboarding'
import { PURPOSES, type Purpose } from '@/app/lib/email-senders/onboarding-rules'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* GET ?domain_id=… -> the live checklist for one domain. GET -> the open onboardings. POST { action, … }:
     start { domain }            begin (adds the domain to the registry if it is not there)         user
     purpose { domain_id, purpose }   apply a purpose preset                                          user
     skip { domain_id, item, skip }   skip or un-skip the event / mailbox step                        user
     manual { domain_id, item, done } tick a step only a person can do                                user
     run { domain_id }           apply the low-risk DNS fixes and connected steps EventPilot can      ADMIN
     connect { domain_id, step } one connected step: ms_add_domain | pm_enroll                         ADMIN */
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/
export async function GET(req: NextRequest) {
  const g = await gateDomainsApi(req, 'user'); if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('domain_id')
  if (!id) return NextResponse.json({ open: await openOnboardings() })
  const f = await loadFacts(id)
  return f ? NextResponse.json(f) : NextResponse.json({ error: 'Domain not found.' }, { status: 404 })
}
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const g = await gateDomainsApi(req, b.action === 'run' || b.action === 'connect' ? 'admin' : 'user'); if (g instanceof NextResponse) return g
  const sid = g.session.sid
  if (b.action === 'start') {
    const name = String(b.domain ?? '').trim().toLowerCase()
    if (!DOMAIN_RE.test(name)) return NextResponse.json({ error: 'That does not look like a domain name.' }, { status: 400 })
    let { data: d } = await supabaseAdmin.from('email_domains').select('id').eq('domain', name).maybeSingle()
    if (!d) {
      const { data: ins, error } = await supabaseAdmin.from('email_domains').insert({ domain: name, kind: 'other', tracking: 'portfolio', lifecycle: 'planned', notes: 'Added through Domain onboarding.' }).select('id').single()
      if (error || !ins) return NextResponse.json({ error: 'Could not add the domain.' }, { status: 500 })
      d = ins; await writeAudit(g.session, { action: 'created', entity: 'email_domains', entityId: ins.id, after: { domain: name }, reason: 'Started onboarding for a domain not yet in the registry.' })
    }
    await ensureOnboarding(d.id, name)
    return NextResponse.json({ ok: true, domain_id: d.id })
  }
  const domainId = String(b.domain_id ?? ''); if (!domainId) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  if (b.action === 'purpose') { if (!(String(b.purpose) in PURPOSES)) return NextResponse.json({ error: 'Unknown purpose.' }, { status: 400 }); await setPurpose(domainId, b.purpose as Purpose, sid); return NextResponse.json({ ok: true }) }
  if (b.action === 'skip' && (b.item === 'event' || b.item === 'mailboxes')) { await setSkipped(domainId, b.item, b.skip === true); return NextResponse.json({ ok: true }) }
  if (b.action === 'manual' && ['dkim_signing', 'hubspot', 'provider'].includes(String(b.item))) { await setManual(domainId, String(b.item), b.done === true); await writeAudit(g.session, { action: 'onboarding_step', entity: 'email_domains', entityId: domainId, after: { item: b.item, done: b.done === true } }); return NextResponse.json({ ok: true }) }
  if (b.action === 'connect') { const r = await connectStep(domainId, String(b.step ?? ''), sid); return NextResponse.json(r, { status: r.ok ? 200 : 422 }) }
  if (b.action === 'run') { const r = await runSetup(domainId, sid); return NextResponse.json({ ok: true, ...r }) }
  return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
}
