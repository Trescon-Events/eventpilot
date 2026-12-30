// Speakers the client approved, on their way to the Data Research Team (PRD phase 2A, 5). Server only.
// Emails and phones are read here and shown to the producer. They are never written to the card, which is what the client sees.
import { supabaseAdmin } from '@/app/lib/supabase'
import { ownersOf, recipientSids } from '@/app/lib/proposals/owners'
import { ok, parts } from './db'
import { act, audit, createRequest, leadId, loadRequest, personKey, refreshEstimate, type PersonInput, type RequestRow } from './requests'
import { abilitiesOf, type Abilities } from './roles'
import { tell } from './request-tell'
import { confirmedFor, requestTarget } from './targets'
import type { TargetValue } from './target-rules'
import { speakerPerson, speakerState, type ProposalCard, type SpeakerState } from './speaker-names'

type Candidate = { id: string; input: Record<string, never>; card: ProposalCard }
type Claim = { candidate_id: string; request_id: string | null; person_key: string; created_at: string; request: { id: string; number: number; stage: string; side: string | null; requester_id: string; event_id: string | null } | null }
const CLAIM = 'candidate_id, request_id, person_key, created_at, request:ld_requests(id, number, stage, side, requester_id, event_id)'

async function approved(batchId: string): Promise<Candidate[]> {
  const rows = (ok(await supabaseAdmin.from('speaker_proposal_candidates').select('id, input, card, decision:speaker_proposal_decisions(decision)').eq('batch_id', batchId).neq('review_state', 'excluded').order('position').limit(1000)) ?? []) as unknown as (Candidate & { decision: { decision: string } | { decision: string }[] | null })[]
  return rows.filter(r => (Array.isArray(r.decision) ? r.decision[0] : r.decision)?.decision === 'approved')
}
async function claims(ids: string[]): Promise<Map<string, Claim>> {
  const rows = (await Promise.all(parts(ids, 100).map(async p => ok(await supabaseAdmin.from('ld_proposal_speakers').select(CLAIM).in('candidate_id', p)) as unknown as Claim[]))).flat()
  return new Map(rows.map(c => [c.candidate_id, c]))
}
/** A cancelled request gives its speakers back. So does a press that never finished. */
const stale = (c: Claim) => c.request ? c.request.side === 'cancelled' : Date.parse(c.created_at) < Date.now() - 10 * 60_000

export interface SpeakerRow { id: string; state: SpeakerState; request: { id: string; number: number } | null; email?: string; phones?: string[] }
export interface SpeakerView { unsent: number; unusable: string[]; speakers: SpeakerRow[]; /** more than one: the producer chooses */ targets: TargetValue[] }
/** The state of every approved speaker of a drop. Contact details only for the producer: an owner, or whoever sent them. */
export async function speakerView(batch: { id: string; event_id: string }, staffId: string, all: boolean): Promise<SpeakerView> {
  const list = await approved(batch.id), [have, owners, targets] = await Promise.all([claims(list.map(c => c.id)), ownersOf(batch.id), confirmedFor('event', batch.event_id, 'speaker')])
  const requests = [...new Set([...have.values()].map(c => c.request_id).filter((x): x is string => !!x))], mine = all || recipientSids(owners).includes(staffId)
  type P = { request_id: string; key: string; status: string; contact: { emails: { email: string; status: string; former: boolean }[]; phones: { phone: string; do_not_call: boolean }[] } | null }
  const rows = requests.length ? ok(await supabaseAdmin.from('ld_request_people').select('request_id, key, status, contact:ld_contacts(emails:ld_emails(email, status, former), phones:ld_phones(phone, do_not_call))').in('request_id', requests).limit(1000)) as unknown as P[] : []
  const person = new Map(rows.map(p => [`${p.request_id} ${p.key}`, p])), unusable: string[] = []; let unsent = 0
  const speakers = list.map((c): SpeakerRow => {
    const claim = have.get(c.id), open = claim && !stale(claim) ? claim : null
    if (!open) { if (personKey(speakerPerson(c.card, c.input))) unsent++; else unusable.push(c.card.name ?? 'Unnamed') }
    const p = open?.request_id ? person.get(`${open.request_id} ${open.person_key}`) ?? null : null
    const email = p?.contact?.emails.filter(e => ['good', 'risky'].includes(e.status)).sort((a, b) => Number(a.former) - Number(b.former) || a.status.localeCompare(b.status))[0]
    const state = speakerState(!!open, p && { status: p.status, hasEmail: !!email }, open?.request?.stage === 'delivered')
    const show = state === 'ready' && (mine || open!.request!.requester_id === staffId)
    return { id: c.id, state, request: open?.request ? { id: open.request.id, number: open.request.number } : null, ...(show ? { email: email!.email, phones: p!.contact!.phones.filter(x => !x.do_not_call).map(x => x.phone) } : {}) }
  })
  return { unsent, unusable, speakers, targets }
}

/** One request for the approved speakers not sent yet. Pressing again, or two people at once, sends nobody twice. */
export async function sendSpeakers(batch: { id: string; event_id: string; name: string }, staffId: string, values: unknown): Promise<{ id: string; sent: number; already: number } | { error: string }> {
  const list = await approved(batch.id), have = await claims(list.map(c => c.id)), old = [...have.values()].filter(stale).map(c => c.candidate_id)
  for (const p of parts(old, 100)) ok(await supabaseAdmin.from('ld_proposal_speakers').delete().in('candidate_id', p))
  const fresh = list.filter(c => !have.has(c.id) || old.includes(c.id)).map(c => ({ c, person: speakerPerson(c.card, c.input) })).map(x => ({ ...x, key: personKey(x.person) })).filter((x): x is typeof x & { key: string } => !!x.key)
  if (!fresh.length) return { error: 'There are no approved speakers left to send.' }
  // The same person may be in another drop of this event: they are already with DRT, so this card follows that request.
  const known = new Map<string, string>()
  for (const p of parts([...new Set(fresh.map(x => x.key))], 50)) for (const k of ok(await supabaseAdmin.from('ld_proposal_speakers').select(CLAIM).in('person_key', p)) as unknown as Claim[]) if (k.request && k.request.event_id === batch.event_id && k.request.side !== 'cancelled') known.set(k.person_key, k.request.id)
  const claimed = ok(await supabaseAdmin.from('ld_proposal_speakers').upsert(fresh.map(x => ({ candidate_id: x.c.id, person_key: x.key, sent_by: staffId, request_id: known.get(x.key) ?? null })), { onConflict: 'candidate_id', ignoreDuplicates: true }).select('candidate_id, request_id')) as { candidate_id: string; request_id: string | null }[]
  const mine = claimed.filter(c => !c.request_id).map(c => c.candidate_id), already = claimed.length - mine.length, people: PersonInput[] = fresh.filter(x => mine.includes(x.c.id)).map(x => x.person)
  if (!people.length) return already ? { id: known.values().next().value!, sent: 0, already } : { error: 'Someone else has just sent these speakers.' }
  const release = () => supabaseAdmin.from('ld_proposal_speakers').delete().in('candidate_id', mine).is('request_id', null)
  try {
    const r = await createRequest(staffId, { name: `Approved speakers: ${batch.name}`.slice(0, 120), purpose: 'speaker', eventId: batch.event_id, targetValues: values, askTarget: true, people, brief: { has: ['linkedin'], description: 'Speakers the client has approved. Please complete their contact details.' } }, async id => { ok(await supabaseAdmin.from('ld_proposal_speakers').update({ request_id: id }).in('candidate_id', mine).is('request_id', null)) })
    if ('error' in r) { await release(); return r }
    return { id: r.id, sent: people.length, already }
  } catch (e) { await release(); throw e }
}

/** The speaker requests of this drop that this person sent. Nobody else's, whoever they are. */
async function ownRequests(batchId: string, staffId: string): Promise<RequestRow[]> {
  const mine = [...(await claims((await approved(batchId)).map(c => c.id))).values()].filter(c => c.request?.requester_id === staffId).map(c => c.request_id!)
  return (await Promise.all([...new Set(mine)].map(loadRequest))).filter((r): r is RequestRow => !!r && r.purpose === 'speaker' && r.requester_id === staffId)
}
const waitsFor = (r: RequestRow): 'approve_list' | 'approve_final' | null => r.side === 'on_hold' || r.side === 'cancelled' ? null : r.stage === 'final_approval' ? 'approve_final' : r.stage === 'list_approval' && !r.approvals.list ? 'approve_list' : null
export interface OwnApproval { id: string; number: number; version: string; what: 'list' | 'final'; people: number; estimate: number; plan: { create: number; update: number }; targets: string[] }
/** What the sender of these speakers has to approve now. */
export async function ownApprovals(batchId: string, staffId: string): Promise<OwnApproval[]> {
  return Promise.all((await ownRequests(batchId, staffId)).filter(waitsFor).map(async r => {
    const final = waitsFor(r) === 'approve_final', [rows, target] = await Promise.all([supabaseAdmin.from('ld_request_people').select('plan').eq('request_id', r.id).eq('status', final ? 'ready' : 'listed').limit(1000), requestTarget(r)]), plans = (ok(rows) ?? []) as { plan: { action?: string } | null }[]
    const n = (a: string) => plans.filter(p => p.plan?.action === a).length
    return { id: r.id, number: r.number, version: r.updated_at, what: final ? 'final' as const : 'list' as const, people: plans.length, estimate: r.estimate, plan: { create: n('create'), update: n('update') }, targets: target.values.map(v => v.label) }
  }))
}
/** The sender approves, or sends back, their own speaker request. The rules and the record are the same as on the request itself. */
export async function answerOwn(batch: { id: string }, staffId: string, can: Abilities | null, b: { requestId?: unknown; approve?: unknown; version?: unknown; note?: unknown }): Promise<{ ok: true } | { error: string }> {
  const r = (await ownRequests(batch.id, staffId)).find(x => x.id === b.requestId), what = r && waitsFor(r)
  if (!r) return { error: 'Only the person who sent these speakers can approve them here.' }
  if (!what) return { error: 'This request is not waiting for your approval.' }
  const none = abilitiesOf({ staffId, active: false, internal: false, department: null, superAdmin: false, roles: [], isBackup: false })
  return act(r, b.approve === true ? what : 'send_back', staffId, can ?? none, { version: typeof b.version === 'string' ? b.version : undefined, note: typeof b.note === 'string' ? b.note.slice(0, 1000) : undefined })
}

/** The client changed their mind. Before work on the speaker has started they are taken out; after that DRT is told. Never throws: the client's decision stands whatever happens here. */
export async function speakerRejected(candidateId: string, name: string): Promise<void> {
  try {
    const c = (await claims([candidateId])).get(candidateId)
    if (!c?.request_id || stale(c)) return
    const r = await loadRequest(c.request_id)
    if (!r) return
    const others = ok(await supabaseAdmin.from('ld_proposal_speakers').select('candidate_id, decision:speaker_proposal_candidates(speaker_proposal_decisions(decision))').eq('request_id', r.id).eq('person_key', c.person_key).neq('candidate_id', candidateId)) ?? []
    if (others.length) { ok(await supabaseAdmin.from('ld_proposal_speakers').delete().eq('candidate_id', candidateId)); return }   // still approved in another drop
    const early = ['submitted', 'assigned', 'building', 'list_approval'].includes(r.stage)
    const out = early ? ok(await supabaseAdmin.from('ld_request_people').delete().eq('request_id', r.id).eq('key', c.person_key).eq('status', 'listed').select('id')) ?? [] : []
    if (out.length) {
      ok(await supabaseAdmin.from('ld_proposal_speakers').delete().eq('candidate_id', candidateId))
      await refreshEstimate(r)
    }
    await audit(r.id, null, 'speaker_rejected', { name, removed: out.length > 0 }, r.event_id)
    const left = out.length ? (ok(await supabaseAdmin.from('ld_request_people').select('id').eq('request_id', r.id).limit(1)) ?? []).length : 1
    if (!out.length || !left) await tell([r.assignee_id ?? await leadId()], r, 'The client rejected a speaker', out.length ? `${name} was the last person in this request, so it can be cancelled.` : `${name} is no longer approved. Work on them has already started, so please decide what to do.`)
  } catch (e) { console.error('[smart-data] rejected speaker:', e instanceof Error ? e.message : e) }
}
