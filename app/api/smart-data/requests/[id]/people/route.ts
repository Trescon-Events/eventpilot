import { NextRequest, NextResponse } from 'next/server'
import { bad, mayWork, withRequest } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { ok, parts } from '@/app/lib/smart-data/db'
import { audit, refreshEstimate } from '@/app/lib/smart-data/requests'
import { REASONS } from '@/app/lib/smart-data/requirements'
import { categories } from '@/app/lib/smart-data/tools'
import { hubspotCall } from '@/app/lib/hubspot/crm-client'
import { companyChoices, hubspotCompany } from '@/app/lib/smart-data/company-choice'
import { domainOf, emailOf, isEncodedLinkedin, linkedinKey } from '@/app/lib/smart-data/normalize'

type Ctx = { params: Promise<{ id: string }> }
const COLS = 'id, status, reasons, notes, input, l2, plan, choice, sent_at, send_error, hubspot_id, contact:ld_contacts(first_name, last_name, job_title, country, linkedin_url, company:ld_companies(id, name, domain, l2, extra), emails:ld_emails(email, status, former), phones:ld_phones(phone, kind, do_not_call))'
type C = { first_name: string; last_name: string; job_title: string; country: string; linkedin_url: string; company: { id: string; name: string; domain: string | null; l2: string[]; extra: { l2Guess?: string[]; l2Why?: string } } | null; emails: { email: string; status: string; former: boolean }[]; phones: { phone: string; kind: string; do_not_call: boolean }[] }

/** Our company of a person who waits for DRT to say which HubSpot company it is. */
async function heldAt(requestId: string, personId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(personId)) return null
  const x = ok(await supabaseAdmin.from('ld_request_people').select('contact:ld_contacts(company:ld_companies(id, name, domain, extra))').eq('request_id', requestId).eq('id', personId).eq('status', 'needs_completion').contains('reasons', ['company_match']).maybeSingle()) as unknown as { contact: { company: { id: string; name: string; domain: string | null; extra: Record<string, unknown> } | null } | null } | null
  return x?.contact?.company ?? null
}

/* DRT sees everyone, a page at a time. The requester sees a sample of 10 without addresses or numbers: the data itself arrives in HubSpot. */
export const GET = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (who, r) => {
  const companyOf = req.nextUrl.searchParams.get('companyOf')
  if (companyOf) {   // the HubSpot companies DRT can choose from
    if (!mayWork(who, r)) return bad('Only the DRT member on this request, or the DRT lead, can do this.', 403)
    const x = await heldAt(r.id, companyOf)
    return x ? NextResponse.json({ choices: await companyChoices(hubspotCall, x, req.nextUrl.searchParams.get('q') ?? '') }) : bad('This person is not waiting for a company.', 409)
  }
  const p = req.nextUrl.searchParams, status = p.get('status'), size = who.can.drt ? 50 : 10, page = who.can.drt ? Math.max(0, Number(p.get('page')) || 0) : 0
  let q = supabaseAdmin.from('ld_request_people').select(COLS).eq('request_id', r.id).order('seq').range(page * size, page * size + size)
  if (status === 'failed') q = q.not('send_error', 'is', null); else if (status) q = q.eq('status', status)
  const rows = ok(await q) as unknown as { reasons: string[]; contact: C | null; [k: string]: unknown }[], rank: Record<string, number> = { good: 3, risky: 2, unknown: 1 }
  const people = rows.slice(0, size).map(({ contact: c, ...x }) => {
    const typed = (x.input as { fix?: { email?: string } }).fix?.email?.toLowerCase(), e = c?.emails.filter(m => m.status !== 'invalid' && (!typed || m.email === typed)).sort((a, b) => Number(a.former) - Number(b.former) || rank[b.status] - rank[a.status])[0]
    return {
      ...x, why: x.reasons.map(k => REASONS[k] ?? k), hubspot_id: undefined, name: c ? `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() : '', jobTitle: c?.job_title, country: c?.country, linkedinUrl: c?.linkedin_url, company: c?.company && { id: c.company.id, name: c.company.name, domain: c.company.domain, l2: c.company.l2, guess: c.company.extra?.l2Guess, guessWhy: c.company.extra?.l2Why },
      email: e && (who.can.drt ? { address: e.email, status: e.status } : { status: e.status }), phones: who.can.drt ? c?.phones ?? [] : undefined, hasPhone: !!c?.phones.length,
      ...(who.can.drt ? {} : { send_error: x.send_error ? 'Not sent to HubSpot. The Data Research Team can see why.' : null, input: { ...(x.input as object), email: undefined, fix: undefined }, notes: [], plan: undefined }),
    }
  })
  return NextResponse.json({ people, more: who.can.drt && rows.length > size })
})

const FIX = ['firstName', 'lastName', 'jobTitle', 'company', 'website', 'country', 'linkedinUrl', 'email'] as const

export const POST = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (who, r) => {
  if (!mayWork(who, r)) return bad('Only the DRT member on this request, or the DRT lead, can do this.', 403)
  if (r.side === 'cancelled' || r.side === 'on_hold') return bad('The request is on hold or cancelled.', 409)
  const b = await req.json().catch(() => ({})) as { op?: string; ids?: unknown; fix?: Record<string, unknown>; l2?: unknown; all?: boolean }, people = () => supabaseAdmin.from('ld_request_people')
  const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 1000)
  const list = ['submitted', 'assigned', 'building'].includes(r.stage), review = ['drt_review', 'delivered'].includes(r.stage)
  const queue = async (which: string[] | null, from: string[]) => ok(await supabaseAdmin.rpc('ld_queue_people', { p_request: r.id, p_ids: which, p_from: from, p_staff: who.staffId })) as number
  if (!ids.length && !(b.op === 'retry' && b.all)) return bad('Choose at least one person.')

  if (b.op === 'drop' || b.op === 'restore') {
    if (!list && !review) return bad('The list cannot be changed at this stage.', 409)
    if (b.op === 'restore' && r.stage === 'delivered') return bad('This person was not in the list the requester approved. Raise a new request for them.', 409)
    let n = 0
    for (const part of parts(ids, 100)) {
      const q = people().update(b.op === 'drop' ? { status: 'dropped' } : { status: list ? 'listed' : 'needs_completion', reasons: list ? [] : ['error'] }).eq('request_id', r.id).in('id', part).is('sent_at', null)
      n += (ok(await (b.op === 'drop' ? q.in('status', ['listed', 'ready', 'needs_completion', 'excluded']) : q.in('status', ['dropped', 'excluded'])).select('id')) ?? []).length
    }
    if (list) await refreshEstimate(r)
    await audit(r.id, who.staffId, b.op, { people: n }, r.event_id)
    return NextResponse.json({ ok: true, n })
  }
  if (!review || r.approvals.review && r.stage === 'drt_review') return bad('People can be corrected during DRT review.', 409)
  if (b.op === 'retry') { const n = await queue(b.all ? null : ids, ['needs_completion']); await audit(r.id, who.staffId, 'retry', { people: n }, r.event_id); return NextResponse.json({ ok: true, n }) }
  if (b.op === 'keep_email') { ok(await people().update({ choice: 'keep_hubspot_email', status: 'ready', reasons: [], notes: [] }).eq('request_id', r.id).in('id', ids).contains('reasons', ['job_change'])); await audit(r.id, who.staffId, 'keep_email', { people: ids.length }, r.event_id); return NextResponse.json({ ok: true }) }
  if (b.op === 'company') {
    const c = await heldAt(r.id, ids[0]), pick = String((b as { hubspotId?: unknown }).hubspotId ?? '')
    if (!c) return bad('This person is not waiting for a company.', 409)
    const chosen = pick === 'new' ? null : await hubspotCompany(hubspotCall, pick)
    if (pick !== 'new' && !chosen) return bad('That company was not found in HubSpot.')
    ok(await supabaseAdmin.from('ld_companies').update({ hubspot_id: chosen?.id ?? null, extra: { ...c.extra, hubspotNew: chosen ? undefined : true }, updated_at: new Date().toISOString() }).eq('id', c.id))
    // Everyone in this request at the same company was waiting for the same answer. HubSpot is checked again before the final approval.
    const same = ok(await people().select('id, contact:ld_contacts!inner(company_id)').eq('request_id', r.id).eq('status', 'needs_completion').eq('contact.company_id', c.id).contains('reasons', ['company_match']).limit(1000)) as { id: string }[]
    for (const part of parts(same.map(x => x.id), 100)) ok(await people().update({ status: 'ready', reasons: [], notes: [] }).in('id', part))
    await audit(r.id, who.staffId, 'company', { people: same.length, company: c.name, chosen: chosen ? `${chosen.name} (${chosen.id})` : 'a new company' }, r.event_id)
    return NextResponse.json({ ok: true, n: same.length })
  }
  if (b.op === 'fix') {
    const row = ok(await people().select('id, input, status, sent_at, contact:ld_contacts(company:ld_companies(id, extra))').eq('request_id', r.id).eq('id', ids[0]).maybeSingle()) as unknown as { id: string; input: { fix?: Record<string, string> }; status: string; sent_at: string | null; contact: { company: { id: string; extra: Record<string, unknown> } | null } | null } | null
    if (!row || row.sent_at || !['ready', 'needs_completion'].includes(row.status)) return bad('This person cannot be corrected now.', 409)
    const fix: Record<string, string> = { ...row.input.fix }
    let fixL2: string[] | undefined
    for (const k of FIX) if (typeof b.fix?.[k] === 'string' && (b.fix[k] as string).trim()) fix[k] = (b.fix[k] as string).trim().slice(0, 500)
    if (fix.email && !emailOf(fix.email)) return bad('That email address is not valid.')
    if (fix.website && !domainOf(fix.website)) return bad('That website is not valid.')
    if (fix.linkedinUrl && (!linkedinKey(fix.linkedinUrl) || isEncodedLinkedin(fix.linkedinUrl))) return bad('Give the normal LinkedIn profile link (linkedin.com/in/name).')
    if (Array.isArray(b.l2) && b.l2.length) {
      const known = (await categories()).filter(c => c.hubspot_l2).map(c => c.l2), l2 = b.l2.map(String).filter(x => known.includes(x)), company = row.contact?.company
      if (!l2.length) return bad('Choose a category from the list.')
      if (!company) return bad('Give the company first.')
      fixL2 = l2
      // With a new company or website the choice belongs to that one, which is saved when this person is checked again.
      const moved = !!b.fix?.company || !!b.fix?.website
      if (!moved) ok(await supabaseAdmin.from('ld_companies').update({ l2, extra: { ...company.extra, l2From: 'DRT', l2Guess: undefined, l2Why: undefined }, updated_at: new Date().toISOString() }).eq('id', company.id))
      // Everyone else in this request at the same company was waiting for the same answer.
      const same = moved ? [] : ok(await people().select('id, contact:ld_contacts!inner(company_id)').eq('request_id', r.id).eq('status', 'needs_completion').eq('contact.company_id', company.id).overlaps('reasons', ['category', 'category_check']).limit(1000)) as { id: string }[]
      ids.push(...same.map(x => x.id))
    }
    ok(await people().update({ input: { ...row.input, fix, ...(fixL2 ? { fixL2 } : {}) }, choice: null }).eq('id', row.id))
    const n = await queue([...new Set(ids)], ['needs_completion', 'ready'])
    await audit(r.id, who.staffId, 'fix', { person: row.id, fields: [...Object.keys(b.fix ?? {}), ...(b.l2 ? ['category'] : [])] }, r.event_id)
    return NextResponse.json({ ok: true, n })
  }
  return bad('Unknown action.')
})
